#!/usr/bin/env python3
"""Collect Pivan release-note fragments into categorized Markdown.

This helper is intentionally lightweight: feature branches commit one fragment in
release-notes/unreleased/, and a release-cut task can run this script to preview
or copy those fragments into RELEASE_NOTES.md before deleting the consumed files.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

CATEGORIES = ["Added", "Changed", "Fixed", "Removed", "Security", "Internal"]
REQUIRED_KEYS = {"task", "category", "release_note_required"}
FRONT_MATTER_RE = re.compile(r"\A---\n(.*?)\n---\n(.*)\Z", re.S)


class FragmentError(Exception):
    pass


def parse_bool(value: str) -> bool:
    lowered = value.strip().lower()
    if lowered in {"true", "yes"}:
        return True
    if lowered in {"false", "no"}:
        return False
    raise FragmentError(f"release_note_required must be true/false, got {value!r}")


def parse_fragment(path: Path) -> dict[str, object]:
    text = path.read_text(encoding="utf-8")
    match = FRONT_MATTER_RE.match(text)
    if not match:
        raise FragmentError(f"{path}: missing front matter delimited by ---")

    raw_meta, body = match.groups()
    meta: dict[str, str] = {}
    for line_no, line in enumerate(raw_meta.splitlines(), start=2):
        if not line.strip():
            continue
        if ":" not in line:
            raise FragmentError(f"{path}:{line_no}: expected 'key: value'")
        key, value = line.split(":", 1)
        meta[key.strip()] = value.strip()

    missing = sorted(REQUIRED_KEYS - set(meta))
    if missing:
        raise FragmentError(f"{path}: missing required field(s): {', '.join(missing)}")

    task = meta["task"]
    # Existing fragment labels are historical provenance, not live selectors.
    # New release writers require four digits; retained three-digit labels stay.
    if not re.fullmatch(r"T[0-9]{3,4}", task) or int(task[1:]) == 0:
        raise FragmentError(f"{path}: expected a four-digit task ID or retained historical label, got {task!r}")

    required = parse_bool(meta["release_note_required"])
    category = meta["category"]
    if required and category not in CATEGORIES:
        raise FragmentError(
            f"{path}: category must be one of {', '.join(CATEGORIES)}, got {category!r}"
        )

    stripped_body = body.strip()
    if required and not stripped_body:
        raise FragmentError(f"{path}: required release-note fragment has an empty body")
    if not required and not meta.get("reason"):
        raise FragmentError(f"{path}: no-note fragment must include reason: ...")

    return {
        "path": path,
        "task": task,
        "category": category,
        "required": required,
        "body": stripped_body,
        "reason": meta.get("reason", ""),
    }


def collect(directory: Path) -> list[dict[str, object]]:
    if not directory.exists():
        raise FragmentError(f"fragment directory does not exist: {directory}")
    fragments = []
    for path in sorted(directory.glob("*.md")):
        if path.name.upper() in {"README.MD", "TEMPLATE.MD"}:
            continue
        fragments.append(parse_fragment(path))
    return fragments


def render(fragments: list[dict[str, object]]) -> str:
    lines = ["## Collected release-note fragments", ""]
    required = [fragment for fragment in fragments if fragment["required"]]
    if not required:
        lines.append("No required release-note fragments found.")
        return "\n".join(lines) + "\n"

    by_category: dict[str, list[dict[str, object]]] = {category: [] for category in CATEGORIES}
    for fragment in required:
        by_category[str(fragment["category"])].append(fragment)

    for category in CATEGORIES:
        entries = by_category[category]
        if not entries:
            continue
        lines.extend([f"### {category}", ""])
        for fragment in entries:
            lines.append(str(fragment["body"]))
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "directory",
        nargs="?",
        default="release-notes/unreleased",
        help="fragment directory (default: release-notes/unreleased)",
    )
    parser.add_argument("--check", action="store_true", help="validate fragments without printing Markdown")
    args = parser.parse_args()

    try:
        fragments = collect(Path(args.directory))
        if args.check:
            print(f"✅ {len(fragments)} release-note fragment(s) valid")
        else:
            sys.stdout.write(render(fragments))
    except FragmentError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
