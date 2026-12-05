import asyncio
import logging
from decimal import Decimal
import os

from langchain_anthropic import ChatAnthropic
from langchain_community.tools.tavily_search import TavilySearchResults
from langgraph.prebuilt import create_react_agent

from .common.config import SIGNAL_POLL_INTERVAL_SECONDS, load_par_levels
from .common.db import get_pool
from .common.llm_json import parse_llm_json

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("signal_agent")

SYSTEM_PROMPT = """You monitor public health news for outbreaks or seasonal surges
(flu, chickenpox, malaria, RSV, etc.) that would spike hospital demand for specific
supply categories. Given a list of known supply categories, search for recent relevant
news, then respond with ONLY a JSON array of objects, no prose, no markdown fences:
[{{"category": "<one of the known categories>", "region": "<region or 'national'>",
"demand_multiplier": <float greater than 1.0>, "source": "<short citation>"}}]
If nothing noteworthy is found, respond with exactly: []

Known categories: {categories}"""


def _build_agent():
    model = ChatAnthropic(model=os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5-5"))
    search_tool = TavilySearchResults(max_results=5)
    return create_react_agent(model, tools=[search_tool])


async def _run_once(agent, categories: list[str]) -> list[dict]:
    prompt = SYSTEM_PROMPT.format(categories=categories)
    result = await agent.ainvoke(
        {
            "messages": [
                ("system", prompt),
                ("user", "Check for current outbreak/seasonal signals."),
            ]
        }
    )
    final_message = result["messages"][-1].content
    try:
        signals = parse_llm_json(final_message)
    except (json.JSONDecodeError, TypeError):
        logger.warning("Could not parse signal agent output: %r", final_message)
        return []
    return signals if isinstance(signals, list) else []


async def main_loop() -> None:
    agent = _build_agent()
    categories = list(load_par_levels().keys())
    pool = await get_pool()

    while True:
        try:
            signals = await _run_once(agent, categories)
            recorded = 0
            async with pool.acquire() as conn:
                for s in signals:
                    if not isinstance(s, dict) or s.get("category") not in categories:
                        logger.info("Skipping signal with unknown category: %r", s)
                        continue
                    try:
                        multiplier = float(s.get("demand_multiplier", 1.0))
                    except (TypeError, ValueError):
                        continue
                    if multiplier <= 1.0:
                        continue
                    region = s.get("region") or "national"
                    # Don't re-record an outbreak that's already active, or every cycle adds a duplicate.
                    exists = await conn.fetchval(
                        """SELECT 1 FROM demand_signals
                           WHERE active AND category = $1 AND region = $2""",
                        s["category"], region,
                    )
                    if exists:
                        continue
                    await conn.execute(
                        """INSERT INTO demand_signals (category, region, demand_multiplier, source)
                           VALUES ($1, $2, $3, $4)""",
                        s["category"],
                        region,
                        Decimal(str(round(multiplier, 2))),  # float -> NUMERIC keeps binary noise
                        s.get("source"),
                    )
                    recorded += 1
            logger.info(
                "Signal agent cycle complete: %d returned, %d new recorded", len(signals), recorded
            )
        except Exception:
            logger.exception("Signal agent cycle failed, will retry next interval")

        await asyncio.sleep(SIGNAL_POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    asyncio.run(main_loop())
