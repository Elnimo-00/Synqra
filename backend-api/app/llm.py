"""Thin OpenAI helper shared by the LLM agents (Paranoid Pete the outbreak scout, Analytical Amy the
accept advisor).

- Uses the OpenAI Responses API (`client.responses.create`), which also hosts the web search tool.
- Model: OPENAI_MODEL env (the deployment's choice), default gpt-5.
- `enabled()` is False without OPENAI_API_KEY: callers fall back to rule-based output.
"""

import json
import logging
import os
import re

from openai import AsyncOpenAI

log = logging.getLogger("llm")

MODEL = os.environ.get("OPENAI_MODEL") or "gpt-5"
_client: AsyncOpenAI | None = None


def enabled() -> bool:
    return bool(os.environ.get("OPENAI_API_KEY"))


def client() -> AsyncOpenAI:
    global _client
    if _client is None:
        _client = AsyncOpenAI()
    return _client


class LLMRefused(RuntimeError):
    pass


async def ask(
    *, system: str, prompt: str, max_tokens: int = 16000, effort: str = "low",
    tools: list[dict] | None = None,
):
    """One Responses API call. Returns the response object."""
    kwargs = dict(
        model=MODEL, instructions=system, input=prompt,
        max_output_tokens=max_tokens, reasoning={"effort": effort},
    )
    if tools:
        kwargs["tools"] = tools
    resp = await client().responses.create(**kwargs)
    for item in getattr(resp, "output", None) or []:
        for part in getattr(item, "content", None) or []:
            if getattr(part, "type", None) == "refusal":
                raise LLMRefused(getattr(part, "refusal", "refused"))
    return resp


def final_text(resp) -> str:
    return (getattr(resp, "output_text", "") or "").strip()


def parse_json(text: str):
    """JSON object from a reply, tolerating ```json fences or prose around it."""
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    raw = fenced.group(1) if fenced else text[text.find("{"): text.rfind("}") + 1]
    return json.loads(raw)
