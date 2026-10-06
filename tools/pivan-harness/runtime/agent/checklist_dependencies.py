"""Pure dependency presentation shared by INDEX generation, audit and repair."""

from __future__ import annotations

import re


BLOCKED_BY_LINE_RE = re.compile(r"^Blocked by:\s+(E\d{4})/(T(?!0000)[0-9]{4})\s+[—–-]\s+.+$")


def blocker_refs(lines: list[str]) -> list[str]:
    """Return canonical Blocked by refs in file order with duplicates removed."""
    refs: list[str] = []
    seen: set[str] = set()
    for line in lines:
        match = BLOCKED_BY_LINE_RE.match(line)
        if not match:
            continue
        ref = f"{match.group(1)}/{match.group(2)}"
        if ref not in seen:
            seen.add(ref)
            refs.append(ref)
    return refs


def status_with_blockers(status: str, refs: list[str]) -> str:
    """Decorate display status without changing the canonical lifecycle value."""
    if not refs:
        return status
    return f"{status} — ⛔ {', '.join(refs)}"
