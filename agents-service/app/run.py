import asyncio
import importlib
import os

ROLE_TO_MODULE = {
    "signal": "signal_agent",
    "analysis": "analysis_agent",
    "transaction": "transaction_agent",
    "orchestrator": "orchestrator",
}


def main() -> None:
    role = os.environ.get("AGENT_ROLE")
    if role not in ROLE_TO_MODULE:
        raise SystemExit(f"AGENT_ROLE must be one of {list(ROLE_TO_MODULE)}, got {role!r}")

    module = importlib.import_module(f".{ROLE_TO_MODULE[role]}", package="app")
    asyncio.run(module.main_loop())


if __name__ == "__main__":
    main()
