"""Read-only Repository Catalog Schema v1 verification. CI semantics stay upstream."""
from __future__ import annotations

from datetime import date
from pathlib import Path
import re

import repo_ci_expectations

CELL_LIMIT = 200
DIAGNOSTIC_LIMIT = 20
SECTIONS = ("Repositories", "References", "Saved repository CI setup", "CI targets")
FIELDS = ("Repo", "Path", "Remote", "Base", "Protected", "Docs")
TARGET_COLUMNS = ("#", "Repository/base", "Profile", "Target", "Measure", "Set by", "Set on", "Evidence")
NAME = r"[A-Za-z0-9][A-Za-z0-9_.-]*"
LINK = re.compile(r"\[[^\]\n]+\]\([^\s()]+(?:\([^\s()]*\)[^\s()]*)*\)")


def visible(text: str) -> str:
    text = LINK.sub(lambda match: match.group().split("](", 1)[0][1:], text)
    text = re.sub(r"(`+)(.*?)\1", r"\2", text)
    return re.sub(r"(?<!\w)(\*\*?|__?)(.+?)\1(?!\w)", r"\2", text)


def links_only(text: str) -> bool:
    return bool(LINK.search(text)) and not LINK.sub("", text).strip(" ,;")


def cells(line: str) -> list[str] | None:
    if not (line.startswith("|") and line.endswith("|")):
        return None
    return [cell.strip().replace(r"\|", "|") for cell in re.split(r"(?<!\\)\|", line[1:-1])]


def verify(text: str, path: str) -> list[str]:
    """Return bounded path:line diagnostics (plus a total), never modify input."""
    errors: list[str] = []
    total = 0

    def fail(line: int, reason: str) -> None:
        nonlocal total
        total += 1
        if len(errors) < DIAGNOSTIC_LIMIT:
            errors.append(f"{path}:{line}: {reason}")

    def table(rows: list[tuple[int, str]], columns: tuple[str, ...]) -> list[tuple[int, list[str]]]:
        if len(rows) < 3:
            fail(rows[0][0] if rows else 1, "table requires header, separator and at least one row")
            return []
        if cells(rows[0][1]) != list(columns):
            fail(rows[0][0], "expected table columns: " + " | ".join(columns))
        separator = cells(rows[1][1])
        if separator is None or len(separator) != len(columns) or not all(re.fullmatch(r":?-{3,}:?", c) for c in separator):
            fail(rows[1][0], "invalid table separator")
        result = []
        for number, line in rows[2:]:
            row = cells(line)
            if row is None or len(row) != len(columns):
                fail(number, f"expected {len(columns)} table cells; no prose allowed")
                continue
            for cell in row:
                if not cell or len(visible(cell)) > CELL_LIMIT:
                    fail(number, f"cells must be nonempty and at most {CELL_LIMIT} visible characters")
            result.append((number, row))
        return result

    if len(text.encode("utf-8")) > repo_ci_expectations.LIMIT:
        return [f"{path}:1: catalog exceeds {repo_ci_expectations.LIMIT}-byte bound"]
    lines = [(n, line) for n, line in enumerate(text.splitlines(), 1) if line.strip()]
    if not lines or not re.fullmatch(r"# Repo catalog — E[0-9]{4,} \S.*", lines[0][1]):
        fail(lines[0][0] if lines else 1, "expected # Repo catalog — E000N <epic title>")
    sections: list[tuple[str, int, list[tuple[int, str]]]] = []
    last = -1
    for number, line in lines[1:]:
        if line.startswith("## "):
            title = line[3:]
            if title not in SECTIONS:
                fail(number, "unknown section")
                sections.append((title, number, []))
                continue
            order = SECTIONS.index(title)
            if order <= last:
                fail(number, "duplicate or misordered section")
            last = max(last, order)
            sections.append((title, number, []))
        elif sections:
            sections[-1][2].append((number, line))
        else:
            fail(number, "content outside catalog sections")

    names: set[str] = set()
    for title, heading, rows in sections:
        if not rows:
            fail(heading, "section must not be empty")
        if title == "Repositories":
            repos: list[tuple[str, int, list[tuple[int, str]]]] = []
            for number, line in rows:
                match = re.fullmatch(r"### (" + NAME + r")", line)
                if match:
                    name = match[1]
                    if name in names or name == "pivan-workspace":
                        fail(number, "duplicate repository or explicit implicit workspace repository")
                    names.add(name)
                    repos.append((name, number, []))
                elif repos:
                    repos[-1][2].append((number, line))
                else:
                    fail(number, "expected ### <logical-name> repository subsection")
            for name, number, body in repos:
                entries = table(body, ("Field", "Value"))
                labels = [row[0] for _, row in entries]
                expected = [f"**{field}**" for field in FIELDS]
                if labels not in (expected, expected[:-1]):
                    fail(number, "required ordered fields: Repo, Path, Remote, Base, Protected; optional Docs")
                for line, (label, value) in entries:
                    if label == "**Repo**" and value != f"`{name}`":
                        fail(line, "Repo value must match subsection name in backticks")
                    elif label == "**Path**" and not re.fullmatch(r"`(?:/[^`]+|\$\{PIVAN_REPOSITORIES_ROOT\}/[^`]+)`", value):
                        fail(line, "Path must be a backticked absolute path or ${PIVAN_REPOSITORIES_ROOT}/<name>")
                    elif label == "**Remote**" and not re.fullmatch(
                            r"(?:public |private )?`?(?:[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+|https?://[^\s`]+|git@[^\s`]+)`?(?: public| private)?", value):
                        fail(line, "Remote must be owner/name or URL, optionally public/private")
                    elif label == "**Base**" and not re.fullmatch(r"`[^`\s]+`", value):
                        fail(line, "Base must be a backticked branch")
                    elif label == "**Docs**" and not links_only(value):
                        fail(line, "Docs must contain entry-document links only")
        elif title == "References":
            for number, line in rows:
                if not line.startswith("- ") or not LINK.fullmatch(line[2:]):
                    fail(number, "References requires one link per bullet")
        elif title == "Saved repository CI setup":
            if not rows or rows[0][1] != "```pivan-ci-expectations" or rows[-1][1] != "```":
                fail(heading, "saved CI section must contain exactly one pivan-ci-expectations fence")
                continue
            block = "\n".join(line for _, line in rows)
            try:
                # parse validates every record before selecting a target. An impossible
                # target lets us reuse ALL its validation, including empty documents.
                repo_ci_expectations.parse(block, "", "")
            except RuntimeError as exc:
                missing = "saved CI setup absent for exact repository/base; " + repo_ci_expectations.ACTION
                if str(exc) != missing:
                    fail(rows[0][0], str(exc).split("; " + repo_ci_expectations.ACTION)[0])
            except (ValueError, TypeError, KeyError) as exc:
                fail(rows[0][0], "invalid saved CI setup: " + str(exc))
            # The upstream parser searches fences; also reject outside prose/fences.
            closers = [i for i, (_, line) in enumerate(rows) if line.startswith("```")]
            if closers != [0, len(rows) - 1]:
                fail(heading, "saved CI section allows exactly one fence and no other content")
        elif title == "CI targets":
            for expected_number, (number, row) in enumerate(table(rows, TARGET_COLUMNS), 1):
                if row[0] != str(expected_number):
                    fail(number, "CI target numbers must be consecutive from 1")
                try:
                    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", row[6]):
                        raise ValueError
                    date.fromisoformat(row[6])
                except ValueError:
                    fail(number, "Set on must be a real YYYY-MM-DD date")
                if not links_only(row[7]):
                    fail(number, "Evidence must link the owning task or document")
    if total:
        errors.append(f"{path}:1: {total} catalog violation(s) total (showing at most {DIAGNOSTIC_LIMIT})")
    return errors


def verify_file(path: Path) -> list[str]:
    try:
        if path.stat().st_size > repo_ci_expectations.LIMIT:
            return [f"{path}:1: catalog exceeds {repo_ci_expectations.LIMIT}-byte bound"]
        return verify(path.read_text(encoding="utf-8"), str(path))
    except (OSError, UnicodeError) as exc:
        return [f"{path}:1: cannot read catalog: {exc}"]
