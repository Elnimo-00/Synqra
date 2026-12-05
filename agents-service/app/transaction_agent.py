import asyncio
import json
import logging
import os
import time
from typing import TypedDict

from langchain_anthropic import ChatAnthropic
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.graph import END, StateGraph

from .common.config import POLL_INTERVAL_SECONDS, load_hospitals
from .common.db import get_pool
from .common.llm_json import parse_llm_json
from .common.rag_client import query_assets

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("transaction_agent")

DATABASE_URL = os.environ["CENTRAL_DATABASE_URL"]
# A deficit with no suitable match waits this long before asking Claude again; otherwise every
# unmatched deficit costs one LLM call per poll cycle until the orchestrator donates it.
NO_MATCH_RETRY_SECONDS = int(os.environ.get("NO_MATCH_RETRY_SECONDS", "600"))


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
    # Similarity alone can't tell a true surplus from an item a hospital needs itself, so only
    # rows the Analysis agent classified as surplus are offered, annotated with how much is spare.
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT hospital_id, item_description, category, quantity, par_level
               FROM hospital_asset_status WHERE status = 'surplus'"""
        )
        # Stock already promised to other deficits. Without this, two deficits matched in the same
        # cycle each see the giver's full spare and together over-commit it. Settled counts too:
        # the inventory files aren't decremented when a transfer settles.
        committed_rows = await conn.fetch(
            """SELECT from_hospital, category, COALESCE(SUM(quantity), 0) AS committed
               FROM transactions
               WHERE from_hospital IS NOT NULL
                 -- a *pending* donation proposal doesn't reserve stock (the orchestrator withdraws
                 -- it once a hospital is short); an approved donation does
                 AND ((to_hospital IS NOT NULL AND status IN ('pending_approval', 'approved', 'settled'))
                      OR status = 'donated')
               GROUP BY from_hospital, category"""
        )
    committed = {(r["from_hospital"], r["category"]): float(r["committed"]) for r in committed_rows}
    spare_by_item = {
        (r["hospital_id"], r["item_description"]): float(r["quantity"])
        - float(r["par_level"] or 0)
        - committed.get((r["hospital_id"], r["category"]), 0.0)
        for r in rows
    }
    candidates = []
    for hospital, matches in zip(hospitals, results):
        if isinstance(matches, Exception):
            logger.warning("Query to %s failed: %s", hospital["id"], matches)
            continue
        for m in matches:
            # analysis_agent stores item_description truncated to 200 chars; match on the same key
            spare = spare_by_item.get((hospital["id"], (m.get("content") or "")[:200]))
            if spare and spare > 0:
                candidates.append(
                    {"hospital_id": hospital["id"], "item_description": m["content"][:200],
                     "spare_quantity": spare, "similarity": m.get("score")}
                )
    return {**state, "candidates": candidates}


async def decide(state: MatchState) -> MatchState:
    deficit, candidates = state["deficit"], state["candidates"]
    if not candidates:
        return {**state, "decision": None}

    model = ChatAnthropic(model=os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5-5"))
    prompt = f"""A hospital has a deficit: {json.dumps(deficit)}.
Candidate surplus items from other hospitals: {json.dumps(candidates)}.
Every candidate is a confirmed surplus; spare_quantity is how much that hospital can give
without dropping below its own par level. Pick the single best match: the same kind of item,
able to cover as much of the needed_quantity as possible.
Respond with ONLY JSON, no prose, no markdown fences:
{{"hospital_id": "...", "item_description": "...", "quantity": <number>}}
or {{"hospital_id": null}} if nothing is suitable."""
    response = await model.ainvoke(prompt)
    try:
        decision = parse_llm_json(response.content)
    except (json.JSONDecodeError, TypeError):
        logger.warning("Could not parse transaction agent decision: %r", response.content)
        decision = None
    if decision and not decision.get("hospital_id"):
        decision = None
    if decision:
        chosen = next(
            (c for c in candidates
             if c["hospital_id"] == decision["hospital_id"]
             and c["item_description"] == decision.get("item_description")),
            None,
        )
        if chosen is None:  # model named something that wasn't offered
            logger.warning("Decision does not match any candidate: %r", decision)
            decision = None
        else:
            # Never move more than the receiver needs or the giver can spare.
            decision["quantity"] = min(chosen["spare_quantity"], deficit["needed_quantity"])
    return {**state, "decision": decision}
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
        no_match_until: dict[str, float] = {}

        while True:
            async with pool.acquire() as conn:
                deficits = await conn.fetch(
                    """SELECT hospital_id, item_description, category, quantity, par_level
                       FROM hospital_asset_status
                       WHERE status = 'deficit'
                       AND NOT EXISTS (
                           SELECT 1 FROM transactions t
                           WHERE t.to_hospital = hospital_asset_status.hospital_id
                             AND t.item_description = hospital_asset_status.item_description
                             AND t.status IN ('pending_approval', 'approved', 'settled')
                       )"""
                )

            for d in deficits:
                deficit = {
                    "hospital_id": d["hospital_id"],
                    "item_description": d["item_description"],
                    "category": d["category"],
                    "needed_quantity": float(d["par_level"] or 0) - float(d["quantity"] or 0),
                }
                # thread_id ties this deficit to its checkpoint lineage: if this pod dies
                # mid-graph, the replacement resumes from the last completed node for the
                # same deficit instead of re-running gather_candidates/decide from scratch.
                thread_id = f"{deficit['hospital_id']}::{deficit['item_description']}"
                if no_match_until.get(thread_id, 0) > time.monotonic():
                    continue
                try:
                    result = await app.ainvoke(
                        {"deficit": deficit, "candidates": [], "decision": None},
                        config={"configurable": {"thread_id": thread_id}},
                    )
                    if result.get("decision") is None:
                        no_match_until[thread_id] = time.monotonic() + NO_MATCH_RETRY_SECONDS
                    logger.info(
                        "Processed deficit for %s: %s -> %s",
                        deficit["hospital_id"],
                        deficit["item_description"],
                        result.get("decision") or "no match",
                    )
                except Exception:
                    logger.exception("Transaction agent failed on %s, will retry next cycle", thread_id)

            await asyncio.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    asyncio.run(main_loop())
