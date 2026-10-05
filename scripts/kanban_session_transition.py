#!/usr/bin/env python3
"""Compatibility entry point; normal callers use pivan-harness kanban-transition."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/pivan-harness/runtime/agent"))
from kanban_transition import main

if __name__ == "__main__":
    raise SystemExit(main())
