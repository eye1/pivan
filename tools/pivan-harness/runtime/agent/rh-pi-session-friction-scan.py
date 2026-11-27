#!/usr/bin/env python3
"""Bounded Pi-session and task-friction scanner.

This helper is read-only and deterministic. It scans recent Pi JSONL session
logs plus task-local ``friction.md`` files, computes bounded summaries (tool
counts, read hotspots, failure categories, operator-correction snippets,
friction-file categories, candidate routing hints), and prints text/json/markdown
output suitable for task evidence. Snippets are length-bounded and
secret-redacted.

It never creates tasks, reserves task IDs, writes proposal stubs, or mutates
task state. Removed task-creation flags are intentionally unsupported.

Usage:
    pivan-harness pi-session-friction-scan
    pivan-harness pi-session-friction-scan --limit 30 --format markdown
    pivan-harness pi-session-friction-scan --include-thinking-signals
    pivan-harness pi-session-friction-scan --session-dir <path>
    pivan-harness pi-session-friction-scan --session-file "$PI_SESSION_FILE" --no-friction-files --min-tools 0
    pivan-harness pi-session-friction-scan --limit 10 --recent-entries 50 --format markdown
    pivan-harness pi-session-friction-scan --friction-glob 'epics/*/T*/v*/friction.md'
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

SCRIPT_PATH = Path(__file__).resolve()
WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", str(SCRIPT_PATH.parent.parent))).resolve()
DEFAULT_PI_ROOT = Path.home() / ".pi" / "agent" / "sessions"
DEFAULT_LIMIT = 20
DEFAULT_MIN_TOOLS = 5
DEFAULT_SNIPPET_CHARS = 200
DEFAULT_MAX_SNIPPETS = 5
DEFAULT_TOP_READS = 10
DEFAULT_FRICTION_GLOB = "epics/*/T*/friction.md"

# Thinking-summary signal categories. These are explicit opt-in because even
# summaries can contain private task context. Counts are per thinking record per
# category rather than raw regex-hit totals, so a long deliberation cannot
# dominate by repeating one word.
THINKING_SIGNAL_PATTERNS: dict[str, re.Pattern[str]] = {
    "research_planning": re.compile(
        r"\b(read|search|research|inspect|examin(?:e|ing)|scan|grep|rg|find|locat(?:e|ing)|"
        r"look(?:ing)?\s+(?:at|for|into)|docs?|documentation|source|files?)\b",
        re.IGNORECASE,
    ),
    "uncertainty_assumption": re.compile(
        r"\b(unclear|uncertain|not\s+sure|maybe|perhaps|might|probably|assum(?:e|ing|ption)|"
        r"need\s+to\s+(?:confirm|verify|decide)|seems?|appears?)\b",
        re.IGNORECASE,
    ),
    "task_state_workflow": re.compile(
        r"\b(checklist|trace|plan\.md|kanban|lock|checkpoint|task\s+state|workflow|"
        r"run\s+contract|worktree|branch|pr|terminal(?:ization)?|status|progress|phase)\b",
        re.IGNORECASE,
    ),
    "tooling_gap_manual_retry": re.compile(
        r"\b(tool(?:ing)?|command|script|helper|manual(?:ly)?|retry|rerun|workaround|"
        r"failed?|failure|error|missing|unavailable|not\s+available|gap)\b",
        re.IGNORECASE,
    ),
}
THINKING_SIGNAL_CATEGORIES = tuple(THINKING_SIGNAL_PATTERNS.keys())

# Operator-correction signal keywords (bounded; matched on user text only).
# Targeted to directive forms to avoid matching boilerplate nouns like
# "stop condition" / "no matches".
CORRECTION_RE = re.compile(
    r"\b("
    r"no[,!]|no,?\s+(?:stop|don't|do not|wrong|wait|that|not that|halt)"
    r"|stop[,!]|stop,\s|wait[,!]"
    r"|wrong|not that|actually[,!]|again[,!]"
    r"|fix(?:ed)?\s|don't|do\s+not\s+\w|shouldn't|should\s+not"
    r"|retry|retried|revert|undo|halt[,!]|why\s+(?:are|did|is)"
    r")",
    re.IGNORECASE,
)
# User messages that are boilerplate task briefs / templates, not operator
# interjections. Used to suppress false-positive correction matches.
BOILERPLATE_RE = re.compile(
    r"^(You are (a|the) Pivan|Questionnaire answers|You are the single Pivan)",
    re.IGNORECASE,
)
# Real operator corrections are short directives, not long prompts.
CORRECTION_MAX_CHARS = 400

# Failure signals. Used as a *secondary* signal only when the toolResult is not
# already flagged via `isError`, and only against a bounded prefix of the result
# text so full file contents (which often contain words like "failed") don't
# create false positives.
FAILURE_PREFIX_CHARS = 600
BASH_FAIL_RE = re.compile(
    r"(command exited with code [1-9]|exit status [1-9]|fatal:|error:|traceback|"
    r"enoent|no such file|permission denied|not found|unknown option|usage error|"
    r"cannot |could not |failed|timeout|timed out|panic|segfault)",
    re.IGNORECASE,
)
READ_FAIL_RE = re.compile(
    r"(no such file or directory|file does not exist|is a directory|"
    r"permission denied|exceeds|not a file|cannot read|out of range|"
    r"invalid offset|file too large)",
    re.IGNORECASE,
)
EDIT_FAIL_RE = re.compile(
    r"(oldText.*not found|did not match|unique|overlap|no match|"
    r"could not|cannot edit|validation failed)",
    re.IGNORECASE,
)

# Secret patterns to redact from snippets.
SECRET_PATTERNS = [
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{16,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9._\-]{16,}\b", re.IGNORECASE),
    re.compile(r"\b[A-Za-z0-9._%+\-]{1,}@[A-Za-z0-9.\-]{3,}\.[A-Za-z]{2,}\b"),
    re.compile(r"\b[0-9a-fA-F]{40,}\b"),  # long hex blobs (sha/token-like)
    re.compile(r"\b[A-Za-z0-9+/]{40,}={0,2}\b"),  # long base64 blobs
]
REDACT_REPLACEMENT = "[redacted]"

# Immutable transcript diagnostics may retain historical identifiers.
TASK_RE = re.compile(r"\bT[0-9]{3,4}\b", re.IGNORECASE)
# Prefer the "Task: TNNNN <slug>" prompt form, then hyphenated "TNNNN-slug".
TASK_PROMPT_RE = re.compile(r"\bTask:\s*(T[0-9]{3,4})\s+([a-z0-9][a-z0-9-]+)", re.IGNORECASE)
TASK_HYPHEN_RE = re.compile(r"\b(T[0-9]{3,4})-([a-z0-9][a-z0-9-]+)", re.IGNORECASE)
EPIC_RE = re.compile(r"\bE\d{4}\b", re.IGNORECASE)
EPIC_PATH_RE = re.compile(r"epics/(E\d{4})-[a-z0-9-]+", re.IGNORECASE)


# ============================================================================
# Discovery
# ============================================================================

def encode_workspace_root(workspace_root: Path) -> str:
    """Encode a workspace cwd into the Pi session-log directory name.

    Pi encodes `/Users/eyeone/IdeaProjects/pivan-workspace` as
    `--Users-eyeone-IdeaProjects-pivan-workspace--` (slashes -> `-`, wrapped in
    double dashes). Uses `os.path.abspath` (no symlink resolution) so the
    encoded name matches the cwd string Pi was launched with.
    """
    abs_path = os.path.abspath(str(workspace_root))
    return "--" + abs_path.lstrip("/").replace("/", "-") + "--"


def discover_session_dir(workspace_root: Path, pi_root: Path = DEFAULT_PI_ROOT) -> Path | None:
    """Find the Pi session-log dir for a workspace root."""
    if not pi_root.is_dir():
        return None
    encoded = encode_workspace_root(workspace_root)
    direct = pi_root / encoded
    if direct.is_dir():
        return direct
    # Fallback: match any session dir whose decoded form (dashes -> slashes)
    # equals the workspace path. Tolerates minor encoding drift.
    abspath = os.path.abspath(str(workspace_root))
    decoded_target = abspath.lstrip("/")
    for entry in sorted(pi_root.iterdir()):
        if not entry.is_dir() or not entry.name.endswith("--"):
            continue
        inner = entry.name.strip("-")
        if inner == decoded_target.replace("/", "-"):
            return entry
    return None


def iter_session_files(session_dir: Path, limit: int) -> list[Path]:
    """Return the `limit` most-recently-modified *.jsonl files (deterministic)."""
    files = [p for p in session_dir.glob("*.jsonl") if p.is_file()]
    files.sort(key=lambda p: (p.stat().st_mtime, p.name), reverse=True)
    return files[:limit]


# ============================================================================
# Parsing
# ============================================================================

def load_rows(path: Path) -> list[dict[str, Any]]:
    """Load JSONL rows tolerantly; skip malformed lines and non-objects."""
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict):
                rows.append(obj)
    return rows


def text_of_content(content: Any) -> str:
    """Flatten a message `content` (str or list of parts) to plain text.

    Thinking parts stay excluded from normal text extraction. The opt-in
    thinking-signal path below reads only bounded summary/plaintext fields and
    never feeds thinking into user/tool/correction parsing.
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, dict):
                if part.get("type") == "thinking":
                    continue
                text = part.get("text")
                if isinstance(text, str):
                    parts.append(text)
                elif part.get("type") == "text" and isinstance(part.get("text"), str):
                    parts.append(part["text"])
            elif isinstance(part, str):
                parts.append(part)
        return "\n".join(parts)
    return ""


def _signature_dict(value: Any) -> dict[str, Any]:
    """Parse a thinkingSignature object/string tolerantly.

    Encrypted payloads are intentionally ignored by callers; this helper only
    exposes the structured metadata so summary strings can be read when present.
    """
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        if isinstance(parsed, dict):
            return parsed
    return {}


def extract_thinking_texts(part: Any) -> list[str]:
    """Return bounded-source thinking text fields from a single thinking part.

    Supported sources are direct plaintext `thinking`/`text`/`summary` fields and
    structured `thinkingSignature.summary`. The scanner never decrypts or emits
    `encrypted_content`.
    """
    if not isinstance(part, dict) or part.get("type") != "thinking":
        return []
    texts: list[str] = []
    for key in ("thinking", "text", "summary"):
        value = part.get(key)
        if isinstance(value, str) and value.strip():
            texts.append(value)
    signature = _signature_dict(part.get("thinkingSignature"))
    value = signature.get("summary")
    if isinstance(value, str) and value.strip():
        texts.append(value)
    # Keep output deterministic and avoid double-counting identical fields.
    unique: list[str] = []
    seen: set[str] = set()
    for text in texts:
        if text not in seen:
            unique.append(text)
            seen.add(text)
    return unique


def thinking_categories(text: str) -> list[str]:
    """Return stable signal categories found in one thinking-summary text."""
    return [name for name, pattern in THINKING_SIGNAL_PATTERNS.items() if pattern.search(text)]


def summarize_thinking_parts(parts: list[Any], max_snippets: int = DEFAULT_MAX_SNIPPETS,
                             snippet_chars: int = DEFAULT_SNIPPET_CHARS) -> dict[str, Any]:
    """Summarize thinking parts into bounded counters/snippets."""
    signals: Counter = Counter({name: 0 for name in THINKING_SIGNAL_CATEGORIES})
    snippets: list[dict[str, str]] = []
    record_count = 0
    text_chars = 0
    for part in parts:
        if not isinstance(part, dict) or part.get("type") != "thinking":
            continue
        record_count += 1
        texts = extract_thinking_texts(part)
        combined = "\n".join(texts)
        text_chars += len(combined)
        if not combined.strip():
            continue
        categories = thinking_categories(combined)
        for category in categories:
            signals[category] += 1
            if len(snippets) < max_snippets:
                snippets.append({"category": category, "snippet": redact(combined, snippet_chars)})
    return {
        "record_count": record_count,
        "text_chars": text_chars,
        "signals_by_category": dict(signals),
        "snippets": snippets,
    }


def redact(text: str, max_chars: int = DEFAULT_SNIPPET_CHARS) -> str:
    """Bound length and mask secret-like substrings."""
    if not text:
        return ""
    snippet = text[:max_chars]
    for pattern in SECRET_PATTERNS:
        snippet = pattern.sub(REDACT_REPLACEMENT, snippet)
    # Collapse whitespace for compactness.
    snippet = re.sub(r"\s+", " ", snippet).strip()
    return snippet


def categorize_failure(tool_name: str | None, is_error: bool | None, text: str) -> str | None:
    """Classify a toolResult into a failure category, or None if not a failure.

    Uses `isError` as the primary signal. Falls back to bounded-prefix regex
    matching only against short result prefixes to avoid scanning full file
    contents (which overcount).

    For `bash`, a non-zero exit with no strong failure-word signal (e.g. a
    `grep` that simply matched nothing) is separated into `bash_nonzero_exit`
    so it doesn't inflate the real `bash_failure` count.
    """
    is_error_flag = bool(is_error)
    prefix = (text or "")[:FAILURE_PREFIX_CHARS]
    name = (tool_name or "").lower()
    if name == "bash":
        regex_hit = bool(BASH_FAIL_RE.search(prefix))
        if regex_hit:
            return "bash_failure"
        if is_error_flag:
            return "bash_nonzero_exit"
        return None
    if name == "read":
        if is_error_flag or READ_FAIL_RE.search(prefix):
            return "read_failure"
        return None
    if name in ("edit", "write"):
        if is_error_flag or EDIT_FAIL_RE.search(prefix):
            return "edit_failure"
        return None
    if is_error_flag:
        return "tool_failure"
    return None


def detect_task_ref(name: str, first_user: str) -> dict[str, str]:
    """Detect epic / task-id / slug from session name and first user message."""
    blob = f"{name}\n{first_user}"
    task_id = ""
    slug = ""
    match = TASK_PROMPT_RE.search(blob) or TASK_HYPHEN_RE.search(blob)
    if match:
        task_id = match.group(1).upper()
        slug = match.group(2)[:80]
    else:
        match = TASK_RE.search(blob)
        if match:
            task_id = match.group(0).upper()
    epic = ""
    match = EPIC_PATH_RE.search(blob)
    if match:
        epic = match.group(1).upper()
    else:
        match = EPIC_RE.search(blob)
        if match:
            epic = match.group(0).upper()
    return {"task_id": task_id, "slug": slug, "epic": epic}


def is_correction_message(text: str, is_first_user: bool) -> bool:
    """Decide whether a user message is an operator correction.

    Suppresses false positives from boilerplate task briefs (long Kanban
    run-contract prompts, questionnaire templates) and from the initial task
    brief. Real operator corrections are short directives that prominently
    contain a correction keyword.
    """
    if not text or not text.strip():
        return False
    if is_first_user:
        return False
    if len(text) > CORRECTION_MAX_CHARS:
        return False
    if BOILERPLATE_RE.match(text.strip()):
        return False
    return bool(CORRECTION_RE.search(text))


@dataclass
class SessionSummary:
    file: str
    name: str
    cwd: str
    task_id: str
    slug: str
    epic: str
    first_user: str
    tool_count: int
    calls_by_tool: dict[str, int]
    read_count: int
    unique_reads: int
    top_reads: list[tuple[str, int]]
    bash_count: int
    failure_count: int
    failures_by_category: dict[str, int]
    failure_samples: list[dict[str, str]]
    correction_count: int
    correction_samples: list[str]
    thinking_signals: dict[str, Any] | None = None
    skipped: bool = False
    skip_reason: str = ""


@dataclass
class FrictionEntry:
    file: str
    task_id: str
    slug: str
    epic: str
    version: str
    timestamp: str
    label: str
    scope: str
    category: str
    finding: str
    evidence: str
    routed_to: str
    snippet: str
    type: str = ""
    layer: str = ""
    recurs: str = ""


@dataclass
class FrictionFileSummary:
    file: str
    task_id: str
    slug: str
    epic: str
    version: str
    entry_count: int
    categories: dict[str, int]
    scopes: dict[str, int]
    entries: list[dict[str, str]]
    types: dict[str, int] = field(default_factory=dict)
    layers: dict[str, int] = field(default_factory=dict)


FRICTION_HEADING_RE = re.compile(r"^###\s+(.+?)(?:\s+[—-]\s+(.+))?\s*$")
FRICTION_FIELD_RE = re.compile(
    r"^-\s*(Scope|Category|Type|Layer|Finding|Evidence|Recurs|Routed to):\s*(.*)\s*$", re.IGNORECASE
)
FRICTION_PATH_RE = re.compile(
    r"epics/(?P<epic>E\d{4})-[^/]+/(?P<task>T(?!0000)[0-9]{4})-(?P<slug>[^/]+)/friction\.md$",
    re.IGNORECASE,
)


def discover_friction_files(workspace_root: Path, glob_pattern: str = DEFAULT_FRICTION_GLOB) -> list[Path]:
    """Find task-local friction files under the workspace (deterministic)."""
    if not glob_pattern:
        return []
    files = [p for p in workspace_root.glob(glob_pattern) if p.is_file()]
    return sorted(files, key=lambda p: str(p.relative_to(workspace_root)))


def friction_ref_from_path(path: Path, workspace_root: Path) -> dict[str, str]:
    """Extract epic/task/version metadata from a task-local friction.md path."""
    try:
        rel = path.relative_to(workspace_root).as_posix()
    except ValueError:
        rel = path.as_posix()
    match = FRICTION_PATH_RE.search(rel)
    if not match:
        ref = detect_task_ref(path.name, rel)
        return {
            "file": rel,
            "task_id": ref["task_id"],
            "slug": ref["slug"],
            "epic": ref["epic"],
            "version": "",
        }
    return {
        "file": rel,
        "task_id": match.group("task").upper(),
        "slug": match.group("slug"),
        "epic": match.group("epic").upper(),
        "version": "",
    }


def _blank_friction_fields() -> dict[str, str]:
    return {
        "scope": "",
        "category": "",
        "finding": "",
        "evidence": "",
        "routed_to": "",
        "type": "",
        "layer": "",
        "recurs": "",
    }


def parse_friction_entries(path: Path, workspace_root: Path,
                           snippet_chars: int = DEFAULT_SNIPPET_CHARS) -> list[FrictionEntry]:
    """Parse every entry of one task-local friction.md file (redacted, bounded fields)."""
    ref = friction_ref_from_path(path, workspace_root)
    entries: list[FrictionEntry] = []
    timestamp = ""
    label = ""
    fields = _blank_friction_fields()

    def flush() -> None:
        nonlocal fields, timestamp, label
        if not timestamp and not any(fields.values()):
            return
        blob = " ".join(v for v in (fields["finding"], fields["evidence"]) if v)
        entry = FrictionEntry(
            file=ref["file"],
            task_id=ref["task_id"],
            slug=ref["slug"],
            epic=ref["epic"],
            version=ref["version"],
            timestamp=timestamp,
            label=label,
            scope=fields["scope"].lower(),
            category=fields["category"].lower(),
            finding=redact(fields["finding"], snippet_chars),
            evidence=redact(fields["evidence"], snippet_chars),
            routed_to=redact(fields["routed_to"], snippet_chars),
            snippet=redact(blob, snippet_chars),
            type=redact(fields["type"], snippet_chars).lower(),
            layer=redact(fields["layer"], snippet_chars).lower(),
            recurs=redact(fields["recurs"], snippet_chars),
        )
        entries.append(entry)
        fields = _blank_friction_fields()

    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        lines = []
    for line in lines:
        heading = FRICTION_HEADING_RE.match(line.strip())
        if heading:
            flush()
            timestamp = heading.group(1).strip()
            label = (heading.group(2) or "").strip()
            continue
        field_match = FRICTION_FIELD_RE.match(line.strip())
        if field_match:
            key = field_match.group(1).lower().replace(" ", "_")
            fields[key] = field_match.group(2).strip()
    flush()
    return entries


def parse_friction_file(path: Path, workspace_root: Path, max_snippets: int = DEFAULT_MAX_SNIPPETS,
                        snippet_chars: int = DEFAULT_SNIPPET_CHARS) -> FrictionFileSummary:
    """Parse one task-local friction.md file into bounded structured entries."""
    ref = friction_ref_from_path(path, workspace_root)
    entries = parse_friction_entries(path, workspace_root, snippet_chars=snippet_chars)
    categories: Counter = Counter(e.category or "uncategorized" for e in entries)
    scopes: Counter = Counter(e.scope or "unspecified" for e in entries)
    types: Counter = Counter(e.type for e in entries if e.type)
    layers: Counter = Counter(e.layer for e in entries if e.layer)
    return FrictionFileSummary(
        file=ref["file"],
        task_id=ref["task_id"],
        slug=ref["slug"],
        epic=ref["epic"],
        version=ref["version"],
        entry_count=len(entries),
        categories=dict(categories),
        scopes=dict(scopes),
        entries=[asdict(e) for e in entries[:max_snippets]],
        types=dict(types),
        layers=dict(layers),
    )


def recent_friction_entries(paths: list[Path], workspace_root: Path, count: int,
                            snippet_chars: int = DEFAULT_SNIPPET_CHARS) -> list[dict[str, str]]:
    """Return the `count` newest entries across friction files (newest first, deterministic)."""
    if count <= 0:
        return []
    entries: list[FrictionEntry] = []
    for path in paths:
        entries.extend(parse_friction_entries(path, workspace_root, snippet_chars=snippet_chars))
    entries.sort(key=lambda e: (e.timestamp, e.file, e.label), reverse=True)
    return [asdict(e) for e in entries[:count]]


def parse_session(path: Path, rows: list[dict[str, Any]], top_reads: int = DEFAULT_TOP_READS,
                  max_snippets: int = DEFAULT_MAX_SNIPPETS,
                  snippet_chars: int = DEFAULT_SNIPPET_CHARS,
                  include_thinking_signals: bool = False) -> SessionSummary:
    """Parse one session's rows into a bounded summary."""
    name = ""
    cwd = ""
    first_user = ""
    calls: Counter = Counter()
    read_paths: Counter = Counter()
    bash_count = 0
    failures_by_cat: Counter = Counter()
    failure_samples: list[dict[str, str]] = []
    correction_samples: list[str] = []
    correction_count = 0
    thinking_parts: list[Any] = []

    for obj in rows:
        otype = obj.get("type")
        if otype == "session":
            cwd = str(obj.get("cwd", "") or "")
            continue
        if otype == "session_info":
            name = str(obj.get("name", "") or "")
            continue
        if otype != "message":
            continue
        message = obj.get("message", {})
        if not isinstance(message, dict):
            continue
        role = message.get("role")
        content = message.get("content")

        if role == "user":
            text = text_of_content(content)
            is_first = not first_user and text.strip()
            if is_first:
                first_user = text
            if is_correction_message(text, is_first):
                correction_count += 1
                if len(correction_samples) < max_snippets:
                    correction_samples.append(redact(text, snippet_chars))
            continue

        if role == "assistant":
            if isinstance(content, list):
                for part in content:
                    if not isinstance(part, dict):
                        continue
                    if include_thinking_signals and part.get("type") == "thinking":
                        thinking_parts.append(part)
                        continue
                    if part.get("type") != "toolCall":
                        continue
                    tool_name = part.get("name") or ""
                    calls[tool_name] += 1
                    args = part.get("arguments") or {}
                    if tool_name == "read":
                        read_paths[str(args.get("path", "") or "")] += 1
                    if tool_name == "bash":
                        bash_count += 1
            continue

        if role == "toolResult":
            tname = message.get("toolName")
            is_error = message.get("isError")
            rtext = text_of_content(content)
            category = categorize_failure(tname, is_error, rtext)
            if category:
                failures_by_cat[category] += 1
                if len(failure_samples) < max_snippets:
                    failure_samples.append({
                        "tool": str(tname or ""),
                        "category": category,
                        "snippet": redact(rtext, snippet_chars),
                    })
            continue

    ref = detect_task_ref(name, first_user)
    tool_count = int(sum(calls.values()))
    top = read_paths.most_common(top_reads)

    thinking_summary = None
    if include_thinking_signals:
        thinking_summary = summarize_thinking_parts(thinking_parts, max_snippets=max_snippets, snippet_chars=snippet_chars)

    return SessionSummary(
        file=path.name,
        name=name,
        cwd=cwd,
        task_id=ref["task_id"],
        slug=ref["slug"],
        epic=ref["epic"],
        first_user=redact(first_user, 400),
        tool_count=tool_count,
        calls_by_tool=dict(calls),
        read_count=int(sum(read_paths.values())),
        unique_reads=len(read_paths),
        top_reads=[(p, n) for p, n in top],
        bash_count=bash_count,
        failure_count=int(sum(failures_by_cat.values())),
        failures_by_category=dict(failures_by_cat),
        failure_samples=failure_samples,
        correction_count=correction_count,
        correction_samples=correction_samples,
        thinking_signals=thinking_summary,
    )


# ============================================================================
# Aggregation + routing hints
# ============================================================================

@dataclass
class AggregateSummary:
    session_dir: str
    workspace_root: str
    scanned: int
    skipped: int
    total_tools: int
    total_reads: int
    total_failures: int
    total_corrections: int
    calls_by_tool: dict[str, int]
    top_reads: list[tuple[str, int]]
    failures_by_category: dict[str, int]
    sessions: list[dict[str, Any]]
    routing_hints: list[dict[str, Any]]
    thinking_signals: dict[str, Any] | None = None
    friction_files_scanned: int = 0
    friction_entries: int = 0
    friction_categories: dict[str, int] = field(default_factory=dict)
    friction_scopes: dict[str, int] = field(default_factory=dict)
    friction_files: list[dict[str, Any]] = field(default_factory=list)
    friction_types: dict[str, int] = field(default_factory=dict)
    friction_layers: dict[str, int] = field(default_factory=dict)
    recent_friction_entries: list[dict[str, str]] = field(default_factory=list)


def _normalize_read_path(path_str: str, workspace_root: Path) -> str:
    """Make a read path relative to the workspace when possible, else basename."""
    if not path_str:
        return "(unknown)"
    try:
        p = Path(path_str)
    except Exception:
        return path_str
    root_str = str(workspace_root)
    if path_str.startswith(root_str + "/"):
        return path_str[len(root_str) + 1:]
    return p.name or path_str


def _session_public_dict(session: SessionSummary) -> dict[str, Any]:
    data = asdict(session)
    if not data.get("thinking_signals"):
        data.pop("thinking_signals", None)
    return data


def summarize(sessions: list[SessionSummary], session_dir: Path, workspace_root: Path,
              top_reads: int = DEFAULT_TOP_READS,
              friction_files: list[FrictionFileSummary] | None = None) -> AggregateSummary:
    calls_total: Counter = Counter()
    reads_total: Counter = Counter()
    failures_total: Counter = Counter()
    total_tools = 0
    total_reads = 0
    total_failures = 0
    total_corrections = 0
    scanned = 0
    skipped = 0
    thinking_records = 0
    thinking_text_chars = 0
    thinking_signals_total: Counter = Counter({name: 0 for name in THINKING_SIGNAL_CATEGORIES})
    thinking_snippets: list[dict[str, str]] = []
    include_thinking = any(s.thinking_signals is not None for s in sessions)
    friction_files = friction_files or []
    friction_categories_total: Counter = Counter()
    friction_scopes_total: Counter = Counter()
    friction_types_total: Counter = Counter()
    friction_layers_total: Counter = Counter()
    friction_entry_total = 0
    for friction_file in friction_files:
        friction_entry_total += friction_file.entry_count
        friction_categories_total.update(friction_file.categories)
        friction_scopes_total.update(friction_file.scopes)
        friction_types_total.update(friction_file.types)
        friction_layers_total.update(friction_file.layers)

    for s in sessions:
        if s.skipped:
            skipped += 1
            continue
        scanned += 1
        calls_total.update(s.calls_by_tool)
        total_tools += s.tool_count
        total_reads += s.read_count
        total_failures += s.failure_count
        total_corrections += s.correction_count
        failures_total.update(s.failures_by_category)
        if s.thinking_signals:
            thinking_records += int(s.thinking_signals.get("record_count") or 0)
            thinking_text_chars += int(s.thinking_signals.get("text_chars") or 0)
            thinking_signals_total.update(s.thinking_signals.get("signals_by_category") or {})
            for snippet in s.thinking_signals.get("snippets") or []:
                if len(thinking_snippets) < DEFAULT_MAX_SNIPPETS:
                    thinking_snippets.append(snippet)
        for path_str, count in s.top_reads:
            reads_total[_normalize_read_path(path_str, workspace_root)] += count

    # Routing hints: group by epic/task; flag harness-scope candidates.
    by_epic: Counter = Counter()
    by_task: Counter = Counter()
    candidates: list[dict[str, Any]] = []
    for s in sessions:
        if s.skipped:
            continue
        if s.epic:
            by_epic[s.epic] += 1
        if s.task_id:
            by_task[s.task_id] += 1
        thinking_signal_total = 0
        thinking_tooling_gap = 0
        if s.thinking_signals:
            by_cat = s.thinking_signals.get("signals_by_category") or {}
            thinking_signal_total = int(sum(int(v) for v in by_cat.values()))
            thinking_tooling_gap = int(by_cat.get("tooling_gap_manual_retry") or 0)
        if s.failure_count >= 3 or s.correction_count >= 2 or thinking_signal_total >= 8 or thinking_tooling_gap >= 2:
            candidates.append({
                "file": s.file,
                "task_id": s.task_id,
                "epic": s.epic,
                "failure_count": s.failure_count,
                "correction_count": s.correction_count,
                "thinking_signal_count": thinking_signal_total,
                "hint": "harness-scope candidate — review for E0001 promotion",
            })

    routing_hints: list[dict[str, Any]] = []
    for epic, count in by_epic.most_common():
        routing_hints.append({"kind": "epic", "epic": epic, "sessions": count})
    for task_id, count in by_task.most_common(20):
        routing_hints.append({"kind": "task", "task_id": task_id, "sessions": count})
    if friction_files:
        by_friction_epic: Counter = Counter()
        by_friction_task: Counter = Counter()
        for friction_file in friction_files:
            if friction_file.epic:
                by_friction_epic[friction_file.epic] += friction_file.entry_count
            if friction_file.task_id:
                by_friction_task[friction_file.task_id] += friction_file.entry_count
        for epic, count in by_friction_epic.most_common():
            routing_hints.append({"kind": "friction_epic", "epic": epic, "entries": count})
        for task_id, count in by_friction_task.most_common(20):
            routing_hints.append({"kind": "friction_task", "task_id": task_id, "entries": count})
    routing_hints.append({"kind": "harness_candidates", "count": len(candidates), "items": candidates[:20]})

    thinking_summary = None
    if include_thinking:
        thinking_summary = {
            "record_count": thinking_records,
            "text_chars": thinking_text_chars,
            "signals_by_category": dict(thinking_signals_total),
            "snippets": thinking_snippets,
        }

    return AggregateSummary(
        session_dir=str(session_dir),
        workspace_root=str(workspace_root),
        scanned=scanned,
        skipped=skipped,
        total_tools=total_tools,
        total_reads=total_reads,
        total_failures=total_failures,
        total_corrections=total_corrections,
        calls_by_tool=dict(calls_total),
        top_reads=reads_total.most_common(top_reads),
        failures_by_category=dict(failures_total),
        sessions=[_session_public_dict(s) for s in sessions if not s.skipped],
        routing_hints=routing_hints,
        thinking_signals=thinking_summary,
        friction_files_scanned=len(friction_files),
        friction_entries=friction_entry_total,
        friction_categories=dict(friction_categories_total),
        friction_scopes=dict(friction_scopes_total),
        friction_files=[asdict(f) for f in friction_files],
        friction_types=dict(friction_types_total),
        friction_layers=dict(friction_layers_total),
    )


# ============================================================================
# Rendering
# ============================================================================

def _summary_public_dict(summary: AggregateSummary) -> dict[str, Any]:
    data = asdict(summary)
    for optional in ("thinking_signals", "friction_types", "friction_layers", "recent_friction_entries"):
        if not data.get(optional):
            data.pop(optional, None)
    # Keep legacy-format output byte-compatible: omit empty optional keys inside nested friction data too.
    for friction_file in data.get("friction_files", []):
        for optional in ("types", "layers"):
            if not friction_file.get(optional):
                friction_file.pop(optional, None)
        for entry in friction_file.get("entries", []):
            for optional in ("type", "layer", "recurs"):
                if not entry.get(optional):
                    entry.pop(optional, None)
    for entry in data.get("recent_friction_entries", []):
        for optional in ("type", "layer", "recurs"):
            if not entry.get(optional):
                entry.pop(optional, None)
    return data


def _recent_entry_label(entry: dict[str, str]) -> str:
    kind = " / ".join(v for v in (entry.get("type") or entry.get("category"), entry.get("layer")) if v)
    return kind or "?"


def render_json(summary: AggregateSummary) -> str:
    return json.dumps(_summary_public_dict(summary), indent=2, sort_keys=True) + "\n"


def _fmt_top_reads(reads: list[tuple[str, int]]) -> str:
    if not reads:
        return "  (none)"
    return "\n".join(f"  {n:>4}  {p}" for p, n in reads)


def render_text(summary: AggregateSummary) -> str:
    lines: list[str] = []
    lines.append(f"Pi session friction scan")
    lines.append(f"session dir: {summary.session_dir}")
    lines.append(f"workspace:    {summary.workspace_root}")
    lines.append(f"sessions scanned: {summary.scanned}  skipped: {summary.skipped}")
    lines.append(f"total tool calls: {summary.total_tools}")
    lines.append(f"total read calls: {summary.total_reads}")
    lines.append(f"total failures:   {summary.total_failures}")
    lines.append(f"total corrections: {summary.total_corrections}")
    lines.append(f"friction files scanned: {summary.friction_files_scanned}")
    lines.append(f"friction file entries: {summary.friction_entries}")
    if summary.thinking_signals:
        lines.append(f"thinking records: {summary.thinking_signals['record_count']}")
        lines.append(f"thinking summary chars: {summary.thinking_signals['text_chars']}")
    lines.append("")
    if summary.thinking_signals:
        lines.append("Thinking signals (opt-in, redacted):")
        for cat, count in sorted(summary.thinking_signals["signals_by_category"].items()):
            lines.append(f"  {count:>5}  {cat}")
        if summary.thinking_signals["snippets"]:
            lines.append("  snippets:")
            for item in summary.thinking_signals["snippets"]:
                lines.append(f"    - [{item['category']}] {item['snippet']}")
        lines.append("")
    if summary.recent_friction_entries:
        lines.append(f"Recent friction entries (newest {len(summary.recent_friction_entries)}):")
        for entry in summary.recent_friction_entries:
            lines.append(
                f"  - {entry['timestamp']} {entry['task_id'] or '?'} [{entry['scope'] or '?'} / "
                f"{_recent_entry_label(entry)}] {entry['label']}: {entry['finding']}"
                + (f" (recurs: {entry['recurs']})" if entry.get("recurs") else "")
                + (f" (routed to: {entry['routed_to']})" if entry.get("routed_to") else "")
            )
            lines.append(f"      file: {entry['file']}")
        lines.append("")
    if summary.friction_entries and not summary.recent_friction_entries:
        lines.append("Friction files:")
        lines.append("  Categories:")
        for cat, count in sorted(summary.friction_categories.items(), key=lambda kv: (-kv[1], kv[0])):
            lines.append(f"    {count:>5}  {cat}")
        lines.append("  Scopes:")
        for scope, count in sorted(summary.friction_scopes.items(), key=lambda kv: (-kv[1], kv[0])):
            lines.append(f"    {count:>5}  {scope}")
        for friction_file in summary.friction_files:
            lines.append(
                f"  - {friction_file['file']}: task={friction_file['task_id'] or '?'} "
                f"epic={friction_file['epic'] or '?'} entries={friction_file['entry_count']}"
            )
            for entry in friction_file.get("entries", [])[:3]:
                lines.append(
                    f"      - [{entry['scope'] or '?'} / {entry['category'] or '?'}] "
                    f"{entry['snippet']} (routed to: {entry['routed_to'] or '?'})"
                )
        lines.append("")
    lines.append("Calls by tool:")
    for tool, count in sorted(summary.calls_by_tool.items(), key=lambda kv: (-kv[1], kv[0])):
        lines.append(f"  {count:>5}  {tool or '(unknown)'}")
    lines.append("")
    lines.append("Top read hotspots:")
    lines.append(_fmt_top_reads(summary.top_reads))
    lines.append("")
    lines.append("Failures by category:")
    if summary.failures_by_category:
        for cat, count in sorted(summary.failures_by_category.items(), key=lambda kv: (-kv[1], kv[0])):
            lines.append(f"  {count:>5}  {cat}")
    else:
        lines.append("  (none)")
    lines.append("")
    lines.append("Routing hints:")
    for hint in summary.routing_hints:
        if hint["kind"] == "epic":
            lines.append(f"  epic {hint['epic']}: {hint['sessions']} sessions")
        elif hint["kind"] == "task":
            lines.append(f"  task {hint['task_id']}: {hint['sessions']} sessions")
        elif hint["kind"] == "friction_epic":
            lines.append(f"  friction epic {hint['epic']}: {hint['entries']} entries")
        elif hint["kind"] == "friction_task":
            lines.append(f"  friction task {hint['task_id']}: {hint['entries']} entries")
        elif hint["kind"] == "harness_candidates":
            lines.append(f"  harness-scope candidates: {hint['count']}")
            for item in hint["items"]:
                thinking = item.get("thinking_signal_count", 0)
                lines.append(
                    f"    - {item['file']} (task={item['task_id'] or '?'} "
                    f"epic={item['epic'] or '?'} failures={item['failure_count']} "
                    f"corrections={item['correction_count']} thinking_signals={thinking})"
                )
    lines.append("")
    lines.append("Per-session detail:")
    for s in summary.sessions:
        lines.append(
            f"  - {s['file']}: task={s['task_id'] or '?'} epic={s['epic'] or '?'} "
            f"tools={s['tool_count']} reads={s['read_count']}/{s['unique_reads']} "
            f"failures={s['failure_count']} corrections={s['correction_count']}"
            + (
                f" thinking_records={s['thinking_signals']['record_count']}"
                if s.get("thinking_signals") else ""
            )
        )
        if s.get("thinking_signals"):
            signals = s["thinking_signals"]["signals_by_category"]
            nonzero = ", ".join(f"{k}={v}" for k, v in sorted(signals.items()) if v)
            lines.append(f"    thinking signals: {nonzero or '(none)'}")
            for item in s["thinking_signals"].get("snippets", [])[:3]:
                lines.append(f"      - [{item['category']}] {item['snippet']}")
        if s["correction_samples"]:
            lines.append("    corrections:")
            for snip in s["correction_samples"][:3]:
                lines.append(f"      - {snip}")
        if s["failure_samples"]:
            lines.append("    failure samples:")
            for fs in s["failure_samples"][:3]:
                lines.append(f"      - [{fs['category']}] {fs['tool']}: {fs['snippet']}")
    return "\n".join(lines) + "\n"


def render_markdown(summary: AggregateSummary) -> str:
    lines: list[str] = []
    lines.append("# Pi Session Friction Scan")
    lines.append("")
    lines.append(f"- Session dir: `{summary.session_dir}`")
    lines.append(f"- Workspace: `{summary.workspace_root}`")
    lines.append(f"- Sessions scanned: **{summary.scanned}** (skipped: {summary.skipped})")
    lines.append(f"- Total tool calls: **{summary.total_tools}**")
    lines.append(f"- Total read calls: **{summary.total_reads}**")
    lines.append(f"- Total failures: **{summary.total_failures}**")
    lines.append(f"- Total operator corrections: **{summary.total_corrections}**")
    lines.append(f"- Friction files scanned: **{summary.friction_files_scanned}**")
    lines.append(f"- Friction file entries: **{summary.friction_entries}**")
    if summary.thinking_signals:
        lines.append(f"- Thinking records: **{summary.thinking_signals['record_count']}**")
        lines.append(f"- Thinking summary chars: **{summary.thinking_signals['text_chars']}**")
    lines.append("")
    if summary.thinking_signals:
        lines.append("## Thinking signals (opt-in, redacted)")
        lines.append("")
        lines.append("| Category | Count |")
        lines.append("|---|---|")
        for cat, count in sorted(summary.thinking_signals["signals_by_category"].items()):
            lines.append(f"| {cat} | {count} |")
        if summary.thinking_signals["snippets"]:
            lines.append("")
            lines.append("### Thinking signal snippets")
            lines.append("")
            for item in summary.thinking_signals["snippets"]:
                lines.append(f"- **{item['category']}** — {item['snippet']}")
        lines.append("")
    if summary.recent_friction_entries:
        lines.append(f"## Recent friction entries (newest {len(summary.recent_friction_entries)})")
        lines.append("")
        lines.append(f"Across {summary.friction_files_scanned} friction files with {summary.friction_entries} entries.")
        lines.append("")
        lines.append("| When | Task | Scope | Type / layer | Label | Finding | Recurs / routed | File |")
        lines.append("|---|---|---|---|---|---|---|---|")
        for entry in summary.recent_friction_entries:
            cells = [
                entry["timestamp"],
                entry["task_id"] or "?",
                entry["scope"] or "?",
                _recent_entry_label(entry),
                entry["label"],
                entry["finding"],
                "; ".join(v for v in (entry.get("recurs"), entry.get("routed_to")) if v) or "—",
                f"`{entry['file']}`",
            ]
            lines.append("| " + " | ".join(c.replace("|", "\\|") for c in cells) + " |")
        lines.append("")
    if summary.friction_entries and not summary.recent_friction_entries:
        lines.append("## Friction files")
        lines.append("")
        lines.append("### Friction categories")
        lines.append("")
        lines.append("| Category | Count |")
        lines.append("|---|---:|")
        for cat, count in sorted(summary.friction_categories.items(), key=lambda kv: (-kv[1], kv[0])):
            lines.append(f"| {cat} | {count} |")
        lines.append("")
        lines.append("### Friction entries")
        lines.append("")
        for friction_file in summary.friction_files:
            lines.append(f"- `{friction_file['file']}` — entries={friction_file['entry_count']}")
            for entry in friction_file.get("entries", [])[:3]:
                lines.append(
                    f"  - **{entry['scope'] or '?'} / {entry['category'] or '?'}** — "
                    f"{entry['snippet']} _(routed to: {entry['routed_to'] or '?'})_"
                )
        lines.append("")
    lines.append("## Calls by tool")
    lines.append("")
    lines.append("| Tool | Count |")
    lines.append("|---|---|")
    for tool, count in sorted(summary.calls_by_tool.items(), key=lambda kv: (-kv[1], kv[0])):
        lines.append(f"| {tool or '(unknown)'} | {count} |")
    lines.append("")
    lines.append("## Top read hotspots")
    lines.append("")
    lines.append("| Path | Reads |")
    lines.append("|---|---|")
    for path_str, count in summary.top_reads:
        lines.append(f"| `{path_str}` | {count} |")
    lines.append("")
    lines.append("## Failures by category")
    lines.append("")
    if summary.failures_by_category:
        lines.append("| Category | Count |")
        lines.append("|---|---|")
        for cat, count in sorted(summary.failures_by_category.items(), key=lambda kv: (-kv[1], kv[0])):
            lines.append(f"| {cat} | {count} |")
    else:
        lines.append("(none)")
    lines.append("")
    lines.append("## Routing hints")
    lines.append("")
    for hint in summary.routing_hints:
        if hint["kind"] == "epic":
            lines.append(f"- **Epic {hint['epic']}**: {hint['sessions']} sessions")
        elif hint["kind"] == "task":
            lines.append(f"- **Task {hint['task_id']}**: {hint['sessions']} sessions")
        elif hint["kind"] == "friction_epic":
            lines.append(f"- **Friction Epic {hint['epic']}**: {hint['entries']} entries")
        elif hint["kind"] == "friction_task":
            lines.append(f"- **Friction Task {hint['task_id']}**: {hint['entries']} entries")
        elif hint["kind"] == "harness_candidates":
            lines.append(f"- **Harness-scope candidates**: {hint['count']}")
            for item in hint["items"]:
                lines.append(
                    f"  - `{item['file']}` — task={item['task_id'] or '?'}, "
                    f"epic={item['epic'] or '?'}, failures={item['failure_count']}, "
                    f"corrections={item['correction_count']}, "
                    f"thinking_signals={item.get('thinking_signal_count', 0)}"
                )
    if summary.thinking_signals:
        lines.append("")
        lines.append("## Per-session thinking signals")
        lines.append("")
        lines.append("| Session | Records | Signals |")
        lines.append("|---|---:|---|")
        for s in summary.sessions:
            ts = s.get("thinking_signals")
            if not ts:
                continue
            signals = ", ".join(
                f"{k}={v}" for k, v in sorted(ts["signals_by_category"].items()) if v
            ) or "(none)"
            lines.append(f"| `{s['file']}` | {ts['record_count']} | {signals} |")
    return "\n".join(lines) + "\n"


RENDERERS = {"text": render_text, "json": render_json, "markdown": render_markdown}


# ============================================================================
# CLI
# ============================================================================

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="pivan-harness pi-session-friction-scan",
        description="Read-only Pi-session and task-friction scanner (no task creation or mutation).",
    )
    parser.add_argument("--workspace-root", default=str(WORKSPACE),
                        help="Workspace root used to discover Pi session logs (default: cwd-up workspace).")
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--session-dir", default=None,
                         help="Explicit Pi session-log directory (overrides discovery).")
    sources.add_argument("--session-file", default=None,
                         help="Scan exactly this one Pi session JSONL file, e.g. \"$PI_SESSION_FILE\" (ignores --limit).")
    parser.add_argument("--pi-root", default=str(DEFAULT_PI_ROOT),
                        help=f"Pi sessions root (default: {DEFAULT_PI_ROOT}).")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT,
                        help=f"Number of most-recent sessions to scan (default: {DEFAULT_LIMIT}).")
    parser.add_argument("--min-tools", type=int, default=DEFAULT_MIN_TOOLS,
                        help=f"Skip sessions with fewer tool calls (default: {DEFAULT_MIN_TOOLS}).")
    parser.add_argument("--format", choices=sorted(RENDERERS), default="text",
                        help="Output format (default: text).")
    parser.add_argument("--snippet-chars", type=int, default=DEFAULT_SNIPPET_CHARS,
                        help=f"Max chars per redacted snippet (default: {DEFAULT_SNIPPET_CHARS}).")
    parser.add_argument("--max-snippets", type=int, default=DEFAULT_MAX_SNIPPETS,
                        help=f"Max snippets per category per session (default: {DEFAULT_MAX_SNIPPETS}).")
    parser.add_argument("--top-reads", type=int, default=DEFAULT_TOP_READS,
                        help=f"Top read hotspots to report (default: {DEFAULT_TOP_READS}).")
    parser.add_argument("--include-skipped", action="store_true",
                        help="Include skipped sessions in per-session detail.")
    parser.add_argument("--include-thinking-signals", action="store_true",
                        help="Explicit opt-in: include bounded, redacted thinking-summary signal metrics/snippets.")
    parser.add_argument("--friction-glob", default=DEFAULT_FRICTION_GLOB,
                        help=f"Workspace-relative glob for task friction files (default: {DEFAULT_FRICTION_GLOB}).")
    parser.add_argument("--no-friction-files", action="store_true",
                        help="Do not scan task-local friction.md files.")
    parser.add_argument("--recent-entries", type=int, default=0,
                        help="List the N newest friction entries across all files (newest first) in place of "
                             "the per-file friction listing; counts are unchanged (default: 0, off).")
    parser.add_argument("--version", action="version", version="rh-pi-session-friction-scan.py 2.0 scan-only")
    return parser


def cmd_scan(args: argparse.Namespace) -> int:
    workspace_root = Path(args.workspace_root).absolute()
    if args.recent_entries < 0:
        print("error: --recent-entries must be 0 or positive", file=sys.stderr)
        return 2
    if args.session_file:
        session_path = Path(args.session_file)
        if not session_path.is_file():
            print(f"error: session file not found: {session_path}", file=sys.stderr)
            return 1
        session_dir = session_path.parent
        files = [session_path]
    elif args.session_dir:
        session_dir = Path(args.session_dir)
        if not session_dir.is_dir():
            print(f"error: session dir not found: {session_dir}", file=sys.stderr)
            return 1
    else:
        session_dir = discover_session_dir(workspace_root, Path(args.pi_root))
        if session_dir is None:
            print(
                f"error: could not discover Pi session dir for workspace {workspace_root} "
                f"under {args.pi_root}; pass --session-dir explicitly.",
                file=sys.stderr,
            )
            return 1
    if not args.session_file:
        files = iter_session_files(session_dir, args.limit)
    sessions: list[SessionSummary] = []
    for path in files:
        rows = load_rows(path)
        summary = parse_session(
            path, rows,
            top_reads=args.top_reads,
            max_snippets=args.max_snippets,
            snippet_chars=args.snippet_chars,
            include_thinking_signals=args.include_thinking_signals,
        )
        if summary.tool_count < args.min_tools:
            summary.skipped = True
            summary.skip_reason = f"tool_count {summary.tool_count} < min_tools {args.min_tools}"
        sessions.append(summary)

    friction_summaries: list[FrictionFileSummary] = []
    friction_paths: list[Path] = []
    if not args.no_friction_files:
        friction_paths = discover_friction_files(workspace_root, args.friction_glob)
        for friction_path in friction_paths:
            friction_summaries.append(
                parse_friction_file(
                    friction_path, workspace_root,
                    max_snippets=args.max_snippets,
                    snippet_chars=args.snippet_chars,
                )
            )

    agg = summarize(sessions, session_dir, workspace_root, top_reads=args.top_reads, friction_files=friction_summaries)
    agg.recent_friction_entries = recent_friction_entries(
        friction_paths, workspace_root, args.recent_entries, snippet_chars=args.snippet_chars
    )
    if args.include_skipped:
        agg.sessions = [_session_public_dict(s) for s in sessions]

    sys.stdout.write(RENDERERS[args.format](agg))
    return 0


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return cmd_scan(args)


if __name__ == "__main__":
    sys.exit(main())
