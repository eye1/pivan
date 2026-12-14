from __future__ import annotations

import re

from checklist_goal import goal_word_count


CHECKBOX_RE = re.compile(r"^\s*[-*]\s+\[[ xX]\]\s+(.+?)\s*$")
PLAN_LIST_RE = re.compile(r"^\s*(?:\d+[.)]|[-*])\s+(.+?)\s*$")
PHASE_PREFIX_RE = re.compile(r"^phase\s+\S+\s+(?:[-–—:]\s*)?", re.IGNORECASE)
GOAL_WORD_LIMIT = 50


def normalize_item(text: str) -> str:
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = text.strip().lower()
    text = PHASE_PREFIX_RE.sub("", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def normalized_items(text: str, pattern: re.Pattern):
    in_code = False
    for lineno, line in enumerate(text.splitlines(), start=1):
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        match = pattern.match(line) if not in_code else None
        if match:
            raw = match.group(1).strip()
            normalized = normalize_item(raw)
            if len(normalized.split()) >= 4:
                yield lineno, raw, normalized


def checklist_items(checklist_text: str) -> dict[str, str]:
    items: dict[str, str] = {}
    for _, raw, normalized in normalized_items(checklist_text, CHECKBOX_RE):
        items.setdefault(normalized, raw)
    return items


def lint(plan_text: str, checklist_norms: dict[str, str]) -> list[str]:
    return [
        f"RPL1: plan line {lineno} duplicates checklist action item: '{raw}' (checklist: '{checklist_norms[normalized]}')"
        for lineno, raw, normalized in normalized_items(plan_text, PLAN_LIST_RE)
        if normalized in checklist_norms
    ]


def goal_warnings(checklist_text: str) -> list[str]:
    words = goal_word_count(checklist_text)
    if words is None or words <= GOAL_WORD_LIMIT:
        return []
    return [
        f"warning: checklist Goal has {words} words; keep the brief ≤ {GOAL_WORD_LIMIT} "
        "(documentation → Task packet)"
    ]
