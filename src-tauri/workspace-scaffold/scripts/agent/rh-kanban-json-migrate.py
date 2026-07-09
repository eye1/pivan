#!/usr/bin/env python3
"""Convert Pivan task-version kanban.md files to kanban.json.

The converter emits the camelCase KanbanMetadata JSON shape used by RepoHub GUI.
It reports parse warnings instead of silently dropping recognized-looking data and
can delete markdown files after successful conversion.
"""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


def norm(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip())


def normalize_label(value: str) -> str:
    return norm(value).lower()


def empty_metadata() -> dict[str, Any]:
    return {
        "modeType": None,
        "autonomyLevel": None,
        "ownerSession": None,
        "lastUpdated": None,
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": None,
        "currentLane": None,
        "substate": None,
        "returnCount": None,
        "targetReturnLane": None,
        "repos": [],
        "baseBranch": None,
        "featureBranch": None,
        "pr": None,
        "prNumber": None,
        "prUrl": None,
        "prState": None,
        "prCi": None,
        "prTaskLink": None,
        "deployTarget": None,
        "guardrails": [],
        "handoffNextAction": None,
        "handoffResumePrompt": None,
        "handoffEvidence": None,
        "transitions": [],
        "pushback": None,
        "scheduler": None,
        "warnings": [],
    }


def parse_list(value: str) -> list[str]:
    if normalize_label(value) in {"none", "n/a", "na", "pending"}:
        return []
    parts = re.split(r"[,;]", value)
    return [norm(part) for part in parts if norm(part)]


def parse_bool_selected(value: str) -> bool:
    return normalize_label(value) in {"selected", "true", "yes", "on", "required", "enabled"}


def parse_number(value: str) -> int | None:
    try:
        return int(value)
    except ValueError:
        return None


def parse_float(value: str) -> float | None:
    cleaned = value.replace("$", "").replace(",", "").replace("USD", "").replace("usd", "").strip()
    try:
        parsed = float(cleaned)
    except ValueError:
        return None
    return parsed if parsed >= 0 else None


def parse_field(line: str) -> tuple[str, str] | None:
    match = re.match(r"^\*\*([^*]+):\*\*\s*(.*)$", line)
    if not match:
        return None
    return normalize_label(match.group(1)), norm(match.group(2))


def parse_bullet(line: str) -> str | None:
    match = re.match(r"^-\s+(.*)$", line.strip())
    return norm(match.group(1)) if match else None


def parse_guardrail(line: str) -> dict[str, Any] | None:
    match = re.match(r"^- \[([ xX])\]\s*(.*)$", line.strip())
    if not match:
        return None
    label = norm(match.group(2))
    status = group = evidence = reason = command = None
    # Optional annotations: status=passed; group=ci; evidence=...
    if " — " in label:
        label, annotations = label.split(" — ", 1)
        for part in annotations.split(";"):
            if "=" not in part:
                continue
            key, value = [norm(piece) for piece in part.split("=", 1)]
            key = normalize_label(key)
            if key == "status":
                status = value
            elif key == "group":
                group = value
            elif key == "evidence":
                evidence = value
            elif key == "reason":
                reason = value
            elif key == "command":
                command = value
    return {
        "label": label,
        "checked": match.group(1).lower() == "x",
        "status": status,
        "group": group,
        "evidence": evidence,
        "reason": reason,
        "command": command,
    }


def hitl(metadata: dict[str, Any]) -> dict[str, bool]:
    if not isinstance(metadata.get("hitlGates"), dict):
        metadata["hitlGates"] = {"qaManualSmoke": False, "reviewPr": False}
    return metadata["hitlGates"]


def pushback(metadata: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(metadata.get("pushback"), dict):
        metadata["pushback"] = {
            "failedCheck": None,
            "observed": None,
            "expected": None,
            "repro": None,
            "evidence": None,
            "returnCriteria": None,
        }
    return metadata["pushback"]


def scheduler(metadata: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(metadata.get("scheduler"), dict):
        metadata["scheduler"] = {
            "runState": None,
            "runId": None,
            "attempt": None,
            "controller": None,
            "taskPath": None,
            "version": None,
            "piSession": None,
            "piSessionName": None,
            "piSessionPath": None,
            "continuationOf": None,
            "executionModel": None,
            "sessionCostUsd": None,
            "started": None,
            "deadline": None,
            "lastHeartbeat": None,
            "pauseRequested": None,
            "stopRequested": None,
            "stopReason": None,
            "lastOutcome": None,
        }
    return metadata["scheduler"]


def assign(metadata: dict[str, Any], section: str, label: str, value: str) -> bool:
    key = (section, label)
    if key == ("mode", "type"):
        metadata["modeType"] = value
    elif key == ("mode", "autonomy level"):
        metadata["autonomyLevel"] = value
    elif key == ("mode", "owner/session"):
        metadata["ownerSession"] = value
    elif key == ("mode", "last updated"):
        metadata["lastUpdated"] = value
    elif key in {("mode", "allowed actions"), ("autonomy", "allowed actions")}:
        metadata["allowedActions"] = parse_list(value)
    elif key in {("mode", "forbidden actions"), ("autonomy", "forbidden actions")}:
        metadata["forbiddenActions"] = parse_list(value)
    elif key in {("mode", "time/budget"), ("mode", "time budget"), ("autonomy", "time/budget"), ("autonomy", "time budget")}:
        metadata["timeBudget"] = value
    elif key in {("mode", "stop conditions"), ("autonomy", "stop conditions")}:
        metadata["stopConditions"] = parse_list(value)
    elif key == ("mode", "mode"):
        metadata["modeType"] = value
    elif key == ("mode", "autonomy"):
        metadata["autonomyLevel"] = value
    elif key == ("lane", "last updated"):
        metadata["lastUpdated"] = value
    elif key in {("mode", "lane persona"), ("mode", "persona"), ("autonomy", "lane persona"), ("autonomy", "persona")}:
        metadata["lanePersona"] = value
    elif key in {("hitl gates", "qa manual smoke"), ("mode", "qa manual smoke")}:
        hitl(metadata)["qaManualSmoke"] = parse_bool_selected(value)
    elif key in {("hitl gates", "review/pr approval"), ("hitl gates", "review/pr"), ("mode", "review/pr approval")}:
        hitl(metadata)["reviewPr"] = parse_bool_selected(value)
    elif key == ("lane", "current lane"):
        metadata["currentLane"] = value
    elif key == ("lane", "substate"):
        metadata["substate"] = value
    elif key == ("lane", "return count"):
        metadata["returnCount"] = parse_number(value)
    elif key == ("lane", "target return lane"):
        metadata["targetReturnLane"] = value
    elif key in {("repo/branch/pr", "repo(s)"), ("repo/branch/pr", "repo")}:
        metadata["repos"] = parse_list(value)
    elif key == ("repo/branch/pr", "base branch"):
        metadata["baseBranch"] = value
    elif key == ("repo/branch/pr", "feature branch"):
        metadata["featureBranch"] = value
    elif key == ("repo/branch/pr", "pr"):
        metadata["pr"] = value
    elif key in {("repo/branch/pr", "pr number"), ("repo/branch/pr", "pr #")}:
        metadata["prNumber"] = value
    elif key in {("repo/branch/pr", "pr url"), ("repo/branch/pr", "pr link")}:
        metadata["prUrl"] = value
    elif key in {("repo/branch/pr", "pr state"), ("repo/branch/pr", "merge state")}:
        metadata["prState"] = value
    elif key in {("repo/branch/pr", "pr ci"), ("repo/branch/pr", "ci state")}:
        metadata["prCi"] = value
    elif key in {("repo/branch/pr", "pr task link"), ("repo/branch/pr", "task link")}:
        metadata["prTaskLink"] = value
    elif key == ("repo/branch/pr", "deploy target"):
        metadata["deployTarget"] = value
    elif key == ("handoff", "next action"):
        metadata["handoffNextAction"] = value
    elif key == ("handoff", "resume prompt"):
        metadata["handoffResumePrompt"] = value
    elif key == ("handoff", "evidence"):
        metadata["handoffEvidence"] = value
    elif section == "pushback" and label in {"failed check", "observed", "expected", "repro", "evidence", "return criteria"}:
        pushback(metadata)[{"failed check": "failedCheck", "return criteria": "returnCriteria"}.get(label, label)] = value
    elif section == "scheduler":
        field_map = {
            "run state": "runState",
            "run id": "runId",
            "attempt": "attempt",
            "controller": "controller",
            "task path": "taskPath",
            "version": "version",
            "pi session": "piSession",
            "pi session name": "piSessionName",
            "pi session path": "piSessionPath",
            "continuation of": "continuationOf",
            "execution model": "executionModel",
            "pi model": "executionModel",
            "session cost (usd)": "sessionCostUsd",
            "session cost": "sessionCostUsd",
            "started": "started",
            "deadline": "deadline",
            "last heartbeat": "lastHeartbeat",
            "pause requested": "pauseRequested",
            "stop requested": "stopRequested",
            "stop reason": "stopReason",
            "last outcome": "lastOutcome",
        }
        target = field_map.get(label)
        if not target:
            return False
        scheduler(metadata)[target] = parse_number(value) if target == "attempt" else parse_float(value) if target == "sessionCostUsd" else value
    else:
        return False
    return True


def finalize(metadata: dict[str, Any]) -> None:
    if isinstance(metadata.get("hitlGates"), dict) and not any(metadata["hitlGates"].values()):
        metadata["hitlGates"] = None
    if isinstance(metadata.get("pushback"), dict) and not any(metadata["pushback"].values()):
        metadata["pushback"] = None
    if isinstance(metadata.get("scheduler"), dict) and not any(value is not None for value in metadata["scheduler"].values()):
        metadata["scheduler"] = None


def convert_content(content: str, source: Path | None = None) -> dict[str, Any]:
    metadata = empty_metadata()
    section = ""
    for raw_line in content.replace("\r\n", "\n").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("# Kanban") or line.startswith("← [checklist](checklist.md)"):
            continue
        if line.startswith("## "):
            section = normalize_label(line[3:])
            continue
        if section == "guardrails":
            guardrail = parse_guardrail(line)
            if guardrail:
                metadata["guardrails"].append(guardrail)
            elif line:
                metadata["warnings"].append(f"Unrecognized guardrail line: {line}")
            continue
        if section == "transitions":
            bullet = parse_bullet(line)
            if bullet:
                metadata["transitions"].append({"raw": bullet})
            elif line:
                metadata["warnings"].append(f"Unrecognized transition line: {line}")
            continue
        field = parse_field(line)
        if field:
            if not assign(metadata, section, field[0], field[1]):
                metadata["warnings"].append(
                    f"Unrecognized field in section {section or '<none>'}: {field[0]} = {field[1]}"
                )
        else:
            metadata["warnings"].append(f"Unrecognized content line: {line}")
    finalize(metadata)
    if not any(v for k, v in metadata.items() if k != "warnings"):
        metadata["warnings"].append("No recognized Kanban metadata fields found.")
    if source and metadata["warnings"]:
        metadata["warnings"] = [f"{source}: {warning}" for warning in metadata["warnings"]]
    return metadata


@dataclass
class MigrationResult:
    source: Path
    target: Path
    warnings: list[str] = field(default_factory=list)


def migrate_file(path: Path, *, write: bool, delete_markdown: bool) -> MigrationResult:
    target = path.with_name("kanban.json")
    metadata = convert_content(path.read_text(), source=path)
    rendered = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
    if write:
        target.write_text(rendered)
        reread = json.loads(target.read_text())
        if reread != metadata:
            raise RuntimeError(f"round-trip mismatch after writing {target}")
        if delete_markdown:
            path.unlink()
    return MigrationResult(path, target, list(metadata.get("warnings") or []))


def find_sources(root: Path) -> list[Path]:
    if root.is_file():
        return [root]
    return sorted(root.glob("epics/**/v*/kanban.md")) if (root / "epics").is_dir() else sorted(root.glob("**/kanban.md"))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Convert task-version kanban.md files to kanban.json")
    parser.add_argument("root", type=Path, help="workspace root, epics root, task/version directory, or kanban.md")
    parser.add_argument("--write", action="store_true", help="write kanban.json files")
    parser.add_argument("--delete-markdown", action="store_true", help="delete kanban.md after successful write")
    parser.add_argument("--fail-on-warning", action="store_true", help="exit nonzero if parse warnings are found")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    sources = find_sources(args.root.resolve())
    results = [migrate_file(path, write=args.write, delete_markdown=args.delete_markdown) for path in sources]
    warnings = [warning for result in results for warning in result.warnings]
    print(f"sources: {len(sources)}")
    print(f"json written: {len(results) if args.write else 0}")
    print(f"markdown deleted: {len(results) if args.write and args.delete_markdown else 0}")
    print(f"warnings: {len(warnings)}")
    for warning in warnings[:200]:
        print(f"WARNING: {warning}")
    if len(warnings) > 200:
        print(f"WARNING: ... {len(warnings) - 200} more")
    return 1 if warnings and args.fail_on_warning else 0


if __name__ == "__main__":
    raise SystemExit(main())
