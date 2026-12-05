"""Thin Claude helper shared by the LLM agents (outbreak scout, accept advisor).

- Model: ANTHROPIC_MODEL env (the deployment's choice, e.g. claude-sonnet-5-5), default claude-opus-5-5.
- Server-side refusal fallback on (`fallbacks: "default"`), so a policy decline is retried on a
  fallback model inside the same call instead of just stopping.
- Handles `pause_turn` (long server-tool turns, e.g. web search) by sending the turn back.
- `enabled()` is False without ANTHROPIC_API_KEY: callers fall back to rule-based output.
"""

import json
import logging
import os
import re

import anthropic

log = logging.getLogger("llm")

MODEL = os.environ.get("ANTHROPIC_MODEL") or "claude-opus-5-5"
_FALLBACK_BETA = "server-side-fallback-2026-07-01"
_client: anthropic.AsyncAnthropic | None = None


def enabled() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY"))


def client() -> anthropic.AsyncAnthropic:
    global _client
    if _client is None:
        _client = anthropic.AsyncAnthropic()
    return _client


class LLMRefused(RuntimeError):
    pass


async def ask(
    *, system: str, prompt: str, max_tokens: int = 16000, effort: str = "low",
    tools: list[dict] | None = None, max_resumes: int = 4,
):
    """One request (plus pause_turn resumes). Returns the final message."""
    messages = [{"role": "user", "content": prompt}]
    kwargs = dict(
        model=MODEL, max_tokens=max_tokens, system=system,
        output_config={"effort": effort},
        betas=[_FALLBACK_BETA], fallbacks="default",
    )
    if tools:
        kwargs["tools"] = tools
    for _ in range(max_resumes + 1):
        resp = await client().beta.messages.create(messages=messages, **kwargs)
        if resp.stop_reason == "pause_turn":
            # Server tool still working: send the partial turn back so it continues.
            messages = [*messages, {"role": "assistant", "content": resp.content}]
            continue
        if resp.stop_reason == "refusal":
            raise LLMRefused(str(getattr(resp, "stop_details", None)))
        return resp
    return resp


def final_text(resp) -> str:
    return "".join(b.text for b in resp.content if getattr(b, "type", None) == "text").strip()


def parse_json(text: str):
    """JSON object from a reply, tolerating ```json fences or prose around it."""
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    raw = fenced.group(1) if fenced else text[text.find("{"): text.rfind("}") + 1]
    return json.loads(raw)
