from __future__ import annotations

import json
from pathlib import Path

from scripts.guardrail_exceptions import ReportError

ANALYSIS_SCHEMA = 1
STATUSES = ("ok", "watch", "act")
LANGUAGES = ("TypeScript", "Rust", "Python")
TOP_FIELDS = {"schemaVersion", "factsId", "author", "verdict", "takeaways", "notes", "configRelaxations"}


def fact_ids(facts: dict) -> set[str]:
    limits = facts["limitChanges"]
    groups = (limits["raised"], limits["added"], facts["oversizedFiles"]["items"],
              facts["docsOverBudget"]["items"], facts["lint"]["inline"])
    return {item["id"] for group in groups for item in group}


def _text(value: object, where: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ReportError(f"{where}: write a non-empty string")
    if len(value) > limit:
        raise ReportError(f"{where}: shorten to at most {limit} characters")
    return value.strip()


def _object(value: object, where: str, required: set[str], optional: set[str] = frozenset()) -> dict:
    if not isinstance(value, dict):
        raise ReportError(f"{where}: write an object")
    missing, unknown = required - value.keys(), value.keys() - required - optional
    if missing or unknown:
        details = [f"missing {', '.join(sorted(missing))}"] if missing else []
        details += [f"unknown {', '.join(sorted(unknown))}"] if unknown else []
        raise ReportError(f"{where}: {'; '.join(details)}")
    return value


def _status(value: object, where: str) -> str:
    if value not in STATUSES:
        raise ReportError(f"{where}: use one of {', '.join(STATUSES)}")
    return value


def _refs(value: object, where: str, known: set[str] | None) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(ref, str) for ref in value):
        raise ReportError(f"{where}: write a list of fact ids")
    unknown = [ref for ref in value if known is not None and ref not in known]
    if unknown:
        raise ReportError(f"{where}: unknown fact id {unknown[0]!r}; copy ids from the facts file")
    return value


def validate(data: object, facts: dict) -> dict:
    data = _object(data, "analysis", TOP_FIELDS)
    if data["schemaVersion"] != ANALYSIS_SCHEMA:
        raise ReportError(f"analysis: set schemaVersion to {ANALYSIS_SCHEMA}")
    if not isinstance(data["factsId"], str):
        raise ReportError("analysis.factsId: copy factsId from the facts file")
    known = fact_ids(facts) if data["factsId"] == facts["factsId"] else None
    verdict = _object(data["verdict"], "analysis.verdict", {"status", "headline", "summary"})
    takeaways = data["takeaways"]
    if not isinstance(takeaways, list) or not 1 <= len(takeaways) <= 7:
        raise ReportError("analysis.takeaways: write 1 to 7 takeaways")
    notes = data["notes"]
    if not isinstance(notes, dict):
        raise ReportError("analysis.notes: write an object keyed by fact id")
    relaxations = data["configRelaxations"]
    if not isinstance(relaxations, list):
        raise ReportError("analysis.configRelaxations: write a list, empty when nothing is relaxed")
    result = {
        "factsId": data["factsId"],
        "author": _text(data["author"], "analysis.author", 120),
        "verdict": {"status": _status(verdict["status"], "analysis.verdict.status"),
                    "headline": _text(verdict["headline"], "analysis.verdict.headline", 80),
                    "summary": _text(verdict["summary"], "analysis.verdict.summary", 400)},
        "takeaways": [],
        "notes": {},
        "configRelaxations": [],
    }
    for index, item in enumerate(takeaways, 1):
        where = f"analysis.takeaways[{index}]"
        item = _object(item, where, {"action", "detail"}, {"refs"})
        result["takeaways"].append({"action": _text(item["action"], f"{where}.action", 80),
                                    "detail": _text(item["detail"], f"{where}.detail", 300),
                                    "refs": _refs(item.get("refs", []), f"{where}.refs", known)})
    for key, note in notes.items():
        where = f"analysis.notes[{key!r}]"
        _refs([key], where, known)
        note = _object(note, where, {"status", "text"})
        result["notes"][key] = {"status": _status(note["status"], f"{where}.status"),
                                "text": _text(note["text"], f"{where}.text", 240)}
    for index, item in enumerate(relaxations, 1):
        where = f"analysis.configRelaxations[{index}]"
        item = _object(item, where, {"language", "source", "scope", "relaxed", "why"})
        if item["language"] not in LANGUAGES:
            raise ReportError(f"{where}.language: use one of {', '.join(LANGUAGES)}")
        result["configRelaxations"].append({
            "language": item["language"], "source": _text(item["source"], f"{where}.source", 120),
            "scope": _text(item["scope"], f"{where}.scope", 160),
            "relaxed": _text(item["relaxed"], f"{where}.relaxed", 200),
            "why": _text(item["why"], f"{where}.why", 200)})
    return result


def load(path: Path | None, facts: dict) -> tuple[dict | None, str]:
    if path is None:
        return None, "missing"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError as error:
        raise ReportError(f"{path}: cannot read ({error.strerror or error})") from error
    except ValueError as error:
        raise ReportError(f"{path}: malformed JSON ({error})") from error
    analysis = validate(data, facts)
    return analysis, "current" if analysis["factsId"] == facts["factsId"] else "stale"
