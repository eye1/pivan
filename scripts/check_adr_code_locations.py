from __future__ import annotations

import argparse
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
ADR_DIR = Path("docs/adr")
INDEX = ADR_DIR / "README.md"
ADR_NAME = re.compile(r"[0-9]{4}-.+\.md")
HEADING = re.compile(r"^#{1,2}\s")
ENTRY = re.compile(r"^\s*[-*+]\s+")
TOKEN = re.compile(r"`([^`]+)`")
LINE_NUMBER = re.compile(r":[0-9]+\b")
INDEX_ROW = re.compile(r"^\s*\|\s*\[[^\]]+\]\(([^)]+)\)\s*\|")
UPDATE_POINTER = "update the pointer to the code's current path/symbol or remove the entry"


def section(text: str, heading: str) -> list[str] | None:
    lines = iter(text.splitlines())
    for line in lines:
        if line.strip() == heading:
            body = []
            for line in lines:
                if HEADING.match(line):
                    break
                body.append(line)
            return body
    return None


def code_location_errors(root: Path, adr: Path) -> list[str]:
    body = section((root / adr).read_text(encoding="utf-8"), "## Code location")
    if body is None:
        return [f"{adr}: missing Code location section — add a ## Code location heading"]

    errors = []
    for line in body:
        tokens = list(TOKEN.finditer(line)) if ENTRY.match(line) else []
        if not tokens:
            continue
        pointer = tokens[0].group(1)
        suffix = LINE_NUMBER.match(line, tokens[0].end())
        if LINE_NUMBER.search(pointer) or suffix:
            numbered = pointer + (suffix.group() if suffix else "")
            errors.append(f"{adr}: Code location `{numbered}` uses a line number — name the path and symbol instead")
            continue
        target = (root / pointer).resolve()
        if Path(pointer).is_absolute() or not target.is_relative_to(root) or not target.exists():
            errors.append(f"{adr}: Code location `{pointer}` does not resolve — {UPDATE_POINTER}")
            continue
        if len(tokens) == 1:
            continue
        text = target.read_text(encoding="utf-8", errors="replace") if target.is_file() else ""
        for token in tokens[1:]:
            symbol = token.group(1)
            if not re.search(rf"(?<!\w){re.escape(symbol)}(?!\w)", text):
                errors.append(f"{adr}: Code location `{pointer}` — `{symbol}` does not resolve — {UPDATE_POINTER}")
    return errors


def index_errors(root: Path, names: list[str]) -> list[str]:
    if not (root / INDEX).is_file():
        return [f"{INDEX}: missing ADR index — restore the README with one row per ADR"]
    body = section((root / INDEX).read_text(encoding="utf-8"), "## Index")
    if body is None:
        return [f"{INDEX}: missing Index section — add a ## Index heading and one row per ADR"]

    seen = set()
    errors = []
    for line in body:
        row = INDEX_ROW.match(line)
        if not row:
            continue
        name = row.group(1)
        if name not in names:
            errors.append(f"{INDEX}: index row `{name}` does not name an ADR file — update or remove the row")
        elif name in seen:
            errors.append(f"{INDEX}: duplicate index row for `{name}` — keep one row per ADR")
        seen.add(name)
    for name in names:
        if name not in seen:
            errors.append(f"{ADR_DIR / name}: missing index row — add a link in {INDEX}")
    return errors


def violations(root: Path) -> list[str]:
    root = root.resolve()
    names = sorted(path.name for path in (root / ADR_DIR).glob("*.md")
                   if ADR_NAME.fullmatch(path.name) and path.is_file())
    errors = index_errors(root, names)
    for name in names:
        errors.extend(code_location_errors(root, ADR_DIR / name))
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check ADR Code location entries and index rows.")
    parser.add_argument("--root", type=Path, default=ROOT, help="repository root")
    args = parser.parse_args(argv)
    errors = violations(args.root)
    for error in errors:
        print(error, file=sys.stderr)
    if errors:
        return 1
    print("ADR Code location entries and index rows resolve.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
