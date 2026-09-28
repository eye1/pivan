#!/usr/bin/env python3
"""Run a captured required check through native execution, not an assistant pass claim."""
import importlib.util
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location("task_recover", Path(__file__).with_name("rh-task-recover.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

if __name__ == "__main__":
    sys.exit(module.main(check=True))
