"""Checklist Goal: the task brief and its word count.

Pure text rules with no effects. The brief is the checklist `## Goal` reduced to
plain prose, shared by `task-pr` and the plan/checklist lint.
"""

from __future__ import annotations

import re


GOAL_HEADING_RE = re.compile(r"^##\s+Goal\s*$")
CREATION_STATE_RE = re.compile(r"^\*\*Task creation state:\*\*[ \t]*(.*?)\s*$", re.MULTILINE)
MARKDOWN_LINK_RE = re.compile(r"\[([^\]]*)\]\([^)]*\)")
STUB_GOAL_PREFIX = "Task stub for `"


def goal_text(checklist_text: str) -> str:
    lines: list[str] = []
    in_goal = False
    for line in checklist_text.splitlines():
        if GOAL_HEADING_RE.match(line):
            in_goal = True
        elif in_goal and line.startswith("#"):
            break
        elif in_goal:
            lines.append(line)
    return "\n".join(lines)


def goal_word_count(checklist_text: str) -> int | None:
    goal = MARKDOWN_LINK_RE.sub(r"\1", goal_text(checklist_text))
    return len(goal.split()) or None


def task_brief(checklist_text: str) -> str | None:
    """Plain-prose Goal for a finalized, non-stub task; None when no brief applies."""
    creation = CREATION_STATE_RE.search(checklist_text)
    if creation and creation.group(1) not in ("", "finalized"):
        return None
    goal = goal_text(checklist_text)
    if goal.lstrip().startswith(STUB_GOAL_PREFIX):
        return None
    brief = " ".join(MARKDOWN_LINK_RE.sub(r"\1", goal).split())
    return brief or None
