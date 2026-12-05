import asyncio
import json
import logging
import os
from typing import TypedDict

from langchain_anthropic import ChatAnthropic
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.graph import END, StateGraph

from .common.config import POLL_INTERVAL_SECONDS, load_hospitals
from .common.db import get_pool
from .common.rag_client import query_assets

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("transaction_agent")

DATABASE_URL = os.environ["CENTRAL_DATABASE_URL"]


class MatchState(TypedDict):
    deficit: dict
    candidates: list
    decision: dict | None


async def gather_candidates(state: MatchState) -> MatchState:
    deficit = state["deficit"]
    hospitals = [h for h in load_hospitals() if h["id"] != deficit["hospital_id"]]
    results = await asyncio.gather(
        *[query_assets(h["rag_url"], deficit["item_description"], top_k=3) for h in hospitals],
        return_exceptions=True,
    )
    candidates = []
    for hospital, matches in zip(hospitals, results):
        if isinstance(matches, Exception):
            logger.warning("Query to %s failed: %s", hospital["id"], matches)
            continue
        for m in matches:
            candidates.append({**m, "hospital_id": hospital["id"]})
    return {**state, "candidates": candidates}


async def decide(state: MatchState) -> MatchState:
    deficit, candidates = state["deficit"], state["candidates"]
    if not candidates:
        return {**state, "decision": None}

    model = ChatAnthropic(model=os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5"))
    prompt = f"""A hospital has a deficit: {json.dumps(deficit)}.
Candidate surplus items from other hospitals: {json.dumps(candidates)}.
Pick the single best match that has enough quantity to meaningfully cover the deficit.
Respond with ONLY JSON, no prose, no markdown fences:
{{"hospital_id": "...", "item_description": "...", "quantity": <number>}}
or {{"hospital_id": null}} if nothing is suitable."""
    response = await model.ainvoke(prompt)
    try:
        decision = json.loads(response.content)
    except (json.JSONDecodeError, TypeError):
        logger.warning("Could not parse transaction agent decision: %r", response.content)
        decision = None
    if decision and not decision.get("hospital_id"):
        decision = None
    return {**state, "decision": decision}


async def write_result(state: MatchState) -> MatchState:
    deficit, decision = state["deficit"], state["decision"]
    if decision is None:
        return state

    pool = await get_pool()
    async with pool.acquire() as conn:
        await conn.execute(
            """INSERT INTO transactions
                   (from_hospital, to_hospital, item_description, category, quantity, status)
               VALUES ($1, $2, $3, $4, $5, 'pending_approval')""",
            decision["hospital_id"],
            deficit["hospital_id"],
            deficit["item_description"],
            deficit.get("category"),
            decision.get("quantity"),
        )
    return state


def build_graph() -> StateGraph:
    graph = StateGraph(MatchState)
    graph.add_node("gather_candidates", gather_candidates)
    graph.add_node("decide", decide)
    graph.add_node("write_result", write_result)
    graph.set_entry_point("gather_candidates")
    graph.add_edge("gather_candidates", "decide")
    graph.add_edge("decide", "write_result")
    graph.add_edge("write_result", END)
    return graph


async def main_loop() -> None:
    pool = await get_pool()
    async with AsyncPostgresSaver.from_conn_string(DATABASE_URL) as checkpointer:
        await checkpointer.setup()
        app = build_graph().compile(checkpointer=checkpointer)

        while True:
            async with pool.acquire() as conn:
                deficits = await conn.fetch(
                    """SELECT hospital_id, item_description, category FROM hospital_asset_status
                       WHERE status = 'deficit'
                       AND NOT EXISTS (
                           SELECT 1 FROM transactions t
                           WHERE t.to_hospital = hospital_asset_status.hospital_id
                             AND t.item_description = hospital_asset_status.item_description
                             AND t.status IN ('pending_approval', 'approved', 'settled')
                       )"""
                )

            for d in deficits:
                deficit = dict(d)
                # thread_id ties this deficit to its checkpoint lineage: if this pod dies
                # mid-graph, the replacement resumes from the last completed node for the
                # same deficit instead of re-running gather_candidates/decide from scratch.
                thread_id = f"{deficit['hospital_id']}::{deficit['item_description']}"
                try:
                    await app.ainvoke(
                        {"deficit": deficit, "candidates": [], "decision": None},
                        config={"configurable": {"thread_id": thread_id}},
                    )
                    logger.info(
                        "Processed deficit for %s: %s", deficit["hospital_id"], deficit["item_description"]
                    )
                except Exception:
                    logger.exception("Transaction agent failed on %s, will retry next cycle", thread_id)

            await asyncio.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    asyncio.run(main_loop())
