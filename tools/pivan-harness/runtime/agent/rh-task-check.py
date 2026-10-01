#!/usr/bin/env python3
"""Durable v3 checks use scripts; journal1 native sessions retain their adapter."""
import argparse
import importlib.util
import json
from pathlib import Path
import sys


def main():
    if len(sys.argv) > 1 and not sys.argv[1].startswith("-"):
        task = Path(sys.argv[1])
        metadata = json.loads((task / "kanban.json").read_text())
        if metadata.get("schemaVersion") == 3 and metadata.get("localValidation", {}).get("version") == 2:
            from task_evidence import append, execute
            command = []
            arguments = sys.argv[1:]
            if "--" in arguments:
                index = arguments.index("--")
                command, arguments = arguments[index + 1:], arguments[:index]
            parser = argparse.ArgumentParser(description=__doc__)
            parser.add_argument("task", type=Path)
            parser.add_argument("--requirement")  # Legacy caller label, not permanent mandatory evidence.
            parser.add_argument("--repository", required=True)
            parser.add_argument("--kind", choices=("focused", "final-validation", "smoke"), required=True)
            parser.add_argument("--report-file", type=Path)
            args = parser.parse_args(arguments)
            if args.report_file:
                report = json.loads(args.report_file.read_text())
                if set(report) != {"revision", "logPath", "outcome"}:
                    raise ValueError("Legacy report envelope must contain revision, logPath, outcome only")
                observation = append(task, args.repository, args.kind, command, **{
                    "revision": report["revision"], "log": report["logPath"], "outcome": report["outcome"]})
            else:
                observation = execute(task, args.repository, args.kind, command, 3600)
            print(json.dumps({"status": "evidence-recorded", "observation": observation}))
            return 0 if observation["outcome"] == "passed" else 1
    spec = importlib.util.spec_from_file_location("task_recover", Path(__file__).with_name("rh-task-recover.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.main(check=True)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, KeyError) as exc:
        print(f"Task check rejected: {exc}", file=sys.stderr)
        raise SystemExit(2)
