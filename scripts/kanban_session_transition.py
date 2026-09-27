#!/usr/bin/env python3
"""Source compatibility entry point for the packaged Kanban transition writer."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/pivan-harness/runtime/agent"))
from kanban_transition import main

if __name__ == "__main__":
    raise SystemExit(main())
