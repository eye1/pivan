#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from epic_creation import EpicPublication, EpicRequest
from epic_creation_io import workspace_root
from epic_creation_rules import validate_request


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pivan-harness create-epic",
        description="Create, validate, commit, and push a canonical Pivan epic to origin/main"
    )
    parser.add_argument("slug", help="New epic slug without E-number prefix; lowercase kebab-case")
    parser.add_argument("--title", required=True, help="Human-readable epic title")
    parser.add_argument(
        "--kind",
        required=True,
        choices=("initiative", "ongoing"),
        help="README section/status contract: initiative=fixed-scope In progress, ongoing=perpetual Active",
    )
    parser.add_argument("--goal-file", required=True, help="UTF-8 Markdown file for the epic Goal section")
    parser.add_argument("--why-file", required=True, help="UTF-8 Markdown file for the epic Why section")
    parser.add_argument("--scope-file", required=True, help="UTF-8 Markdown file for the epic Scope section")
    parser.add_argument("--repo-catalog-file", help="Optional UTF-8 JSON catalog to write as the new epic repos.json")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON result")
    parser.add_argument("--max-retries", type=int, default=3, help="Maximum publish attempts after remote movement")
    args = parser.parse_args(argv)
    return args


def print_result(result: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(result, sort_keys=True))
        return
    print(f"EPIC_ID={result['epic_id']}")
    print(f"EPIC_SLUG={result['epic_slug']}")
    print(f"EPIC_DIR={result['epic_dir']}")
    print(f"INDEX_PATH={result['index_path']}")
    print(f"KIND={result['kind']}")
    print(f"COMMIT={result['commit']}")
    print(f"PUSH_STATUS={result['push_status']}")


def main(argv: list[str] | None = None) -> int:
    try:
        args = parse_args(sys.argv[1:] if argv is None else argv)
        slug, title = validate_request(args.slug, args.title, args.max_retries)
        request = EpicRequest(slug, title, args.kind, args.goal_file, args.why_file, args.scope_file,
                              args.repo_catalog_file, args.max_retries)
        result = EpicPublication(workspace_root()).create_and_publish(request)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print_result(result, args.json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
