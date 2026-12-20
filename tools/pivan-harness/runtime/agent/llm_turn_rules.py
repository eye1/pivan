from __future__ import annotations

from collections.abc import Iterable
import re
import shlex

IMPLEMENTATION, CHECKS, SMOKE, DELIVERY = "Implementation", "Checks", "Smoke", "CI and delivery"
PHASES = (IMPLEMENTATION, CHECKS, SMOKE, DELIVERY)
PRECEDENCE = (SMOKE, CHECKS, DELIVERY, IMPLEMENTATION)
UNAVAILABLE = "LLM turns: unavailable"

_HEREDOC = re.compile(r"<<-?[ \t]*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n.*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|\Z)", re.DOTALL)
_SEPARATORS = frozenset(";|&\n")
_ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
_WRAPPERS = {"sudo", "env", "time", "command", "nohup", "exec", "builtin"}
_IMAGE = re.compile(r"\.(png|jpe?g|gif|webp|bmp)$", re.IGNORECASE)
_SMOKE_SCRIPT = re.compile(r"(launch_dev_smoke|dev_bridge|smoke[-_][\w-]+)(\.\w+)?$")
_NPM_SMOKE = re.compile(r"(smoke|demo)([:\w-]*)$")
_NPM_CHECK = re.compile(r"(test|lint|format|typecheck|check|build|coverage)([:\w-]*)$")
_CHECK_TOOLS = {"pytest", "ruff", "eslint", "prettier", "tsc", "vitest", "mypy", "shellcheck", "pyright"}
_CHECK_PYTHON_MODULES = {"pytest", "unittest", "ruff", "mypy"}
_CHECK_CARGO = {"test", "clippy", "fmt", "check", "build", "nextest"}
_CHECK_SCRIPT = re.compile(r"(check_[\w-]+|check-[\w-]+|local-full-ci|collect_release_note_fragments)(\.\w+)?$")
_CHECK_HARNESS = {"validate-harness", "plan-checklist-lint", "task-creation-check", "kanban-json-validate"}
_DELIVERY_TOOLS = {"git", "gh"}
_RUNNERS = {"python", "python3", "bash", "sh", "zsh", "node", "/bin/bash", "/bin/sh"}


def _segments(command: str) -> list[str]:
    segments, current, quote, escaped = [], [], "", False
    for char in command:
        if escaped:
            escaped = False
        elif char == "\\" and quote != "'":
            escaped = True
        elif quote:
            quote = "" if char == quote else quote
        elif char in "'\"":
            quote = char
        elif char in _SEPARATORS:
            segments.append("".join(current))
            current = []
            continue
        current.append(char)
    segments.append("".join(current))
    return segments


def _tokens(segment: str) -> list[str]:
    try:
        tokens = shlex.split(segment, posix=True)
    except ValueError:
        tokens = segment.split()
    while tokens and (_ASSIGNMENT.match(tokens[0]) or tokens[0] in _WRAPPERS):
        tokens.pop(0)
    return tokens


def _basename(token: str) -> str:
    return token.rsplit("/", 1)[-1]


def _segment_phase(tokens: list[str]) -> str | None:
    if not tokens:
        return None
    head = _basename(tokens[0])
    rest = tokens[1:]
    if head == "pivan-harness":
        sub = rest[0] if rest else ""
        if sub == "smoke-evidence":
            return SMOKE
        if sub in _CHECK_HARNESS or (sub == "checklist" and rest[1:2] == ["verify"]):
            return CHECKS
        return DELIVERY
    if any(_SMOKE_SCRIPT.match(_basename(token)) for token in tokens[:3]):
        return SMOKE
    if head in {"npm", "pnpm", "yarn", "npx"}:
        args = [token for token in rest if not token.startswith("-")]
        if args[:1] == ["run"] and args[1:2] and _NPM_SMOKE.match(args[1]):
            return SMOKE
        if args[:1] in (["test"], ["t"]) or (args[:1] == ["run"] and args[1:2] and _NPM_CHECK.match(args[1])):
            return CHECKS
        if args[:1] == ["exec"] or head == "npx":
            return CHECKS if any(_basename(arg) in _CHECK_TOOLS for arg in args[:3]) else None
        return None
    if head in _CHECK_TOOLS:
        return CHECKS
    if head == "cargo":
        return CHECKS if any(arg in _CHECK_CARGO for arg in rest[:2]) else None
    if head in _RUNNERS | {"python3.11", "python3.12", "python3.13"} or head.startswith("python"):
        if rest[:1] == ["-m"] and rest[1:2] and rest[1] in _CHECK_PYTHON_MODULES:
            return CHECKS
        script = next((token for token in rest if not token.startswith("-")), "")
        return CHECKS if _CHECK_SCRIPT.match(_basename(script)) else None
    if head in _DELIVERY_TOOLS:
        if head == "git" and "diff" in rest and "--check" in rest:
            return CHECKS
        return DELIVERY
    if _CHECK_SCRIPT.match(head):
        return CHECKS
    return None


def _command_phase(command: str) -> str:
    found = {_segment_phase(_tokens(segment)) for segment in _segments(_HEREDOC.sub("", command))}
    return next((phase for phase in PRECEDENCE if phase in found), IMPLEMENTATION)


def call_phase(name: object, arguments: object) -> str:
    args = arguments if isinstance(arguments, dict) else {}
    if name == "bash":
        command = args.get("command")
        return _command_phase(command) if isinstance(command, str) else IMPLEMENTATION
    path = args.get("path")
    if name == "read" and isinstance(path, str) and _IMAGE.search(path):
        return SMOKE
    return IMPLEMENTATION


def assistant_calls(row: object) -> list[tuple[object, object]] | None:
    if not isinstance(row, dict) or row.get("type") != "message":
        return None
    message = row.get("message")
    if not isinstance(message, dict) or message.get("role") != "assistant":
        return None
    content = message.get("content")
    if not isinstance(content, list):
        return []
    return [(part.get("name"), part.get("arguments")) for part in content
            if isinstance(part, dict) and part.get("type") == "toolCall"]


def turn_phase(calls: list[tuple[object, object]]) -> str | None:
    phases = {call_phase(name, arguments) for name, arguments in calls}
    return next((phase for phase in PRECEDENCE if phase in phases), None)


def summarize(rows: Iterable[object]) -> dict[str, int] | None:
    phases: list[str | None] = []
    for row in rows:
        calls = assistant_calls(row)
        if calls is not None:
            phases.append(turn_phase(calls))
    if not phases:
        return None
    current = next((phase for phase in phases if phase), IMPLEMENTATION)
    counts = dict.fromkeys(PHASES, 0)
    for phase in phases:
        current = phase or current
        counts[current] += 1
    return counts


def render(counts: dict[str, int] | None) -> str:
    if counts is None:
        return UNAVAILABLE
    parts = " · ".join(f"{phase} {counts[phase]}" for phase in PHASES)
    return f"LLM turns: {sum(counts.values())} — {parts}"
