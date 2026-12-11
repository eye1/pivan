#!/usr/bin/env python3

from __future__ import annotations

import sys

from harness_validation import validate
from harness_validation_io import selected_checklist_rules, workspace_root


def main() -> None:
    root = workspace_root()
    rules = selected_checklist_rules()
    if any(arg in {"-h", "--help"} for arg in sys.argv[1:]):
        print("""Usage: rh-validate-harness.py (internal core stage of pivan-harness validate-harness)

Validate core harness Markdown and task consistency across the full workspace.

Options:
  -h, --help  Show this help without validation or writes.

Help takes precedence over all other arguments. Core validation has no scope
or repair options; use validate-harness for scoped audits and generated repair.""")
        return
    violations = validate(root, rules)
    if violations:
        print("Harness validation failed:", file=sys.stderr)
        for violation in violations:
            print(f"- {violation}", file=sys.stderr)
        sys.exit(1)
    print("✅ harness valid")


if __name__ == "__main__":
    main()
