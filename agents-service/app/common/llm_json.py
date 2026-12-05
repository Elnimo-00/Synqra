import json


def parse_llm_json(content):
    """Parse a JSON reply from Claude, tolerating content blocks and ```json fences."""
    if isinstance(content, list):
        content = "".join(b.get("text", "") for b in content if isinstance(b, dict))
    text = (content or "").strip()
    if text.startswith("```"):
        text = text.strip("`").removeprefix("json").strip()
    return json.loads(text)
