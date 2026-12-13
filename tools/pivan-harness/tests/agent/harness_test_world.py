import json
from pathlib import Path

import checklist_rules
import kanban_validation
import repo_catalog
from epic_creation_rules import readme_update
from kanban_transition_rules import empty_scheduler
from task_index_rules import (
    TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR, format_task_index_row, insert_task_row, make_progress_bar, replace_task_row,
)
from task_stub_rules import render_stub_files

EPIC = "E9999-test-epic"
KINDS = {"workType": "test", "area": "kanban"}
CREATED = "2026-06-19T12:00:00Z"
WORKSPACE_README = """# Fixture

## Ongoing

| Epic | Tasks |
|---|---|

## Initiatives

| Epic | Progress | Status | Tasks |
|---|---|---|---|
"""


def write_raw(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def workspace_markers(root, *, agents="# Fixture\n", readme=WORKSPACE_README):
    (root / "epics").mkdir(parents=True, exist_ok=True)
    write_raw(root / "AGENTS.md", agents)
    write_raw(root / "README.md", readme)
    return root


def build_epic(root, name=EPIC, *, title=None, kind="initiative", status=None, catalog=None):
    epic = root / "epics" / name
    epic.mkdir(parents=True, exist_ok=True)
    index = epic / "INDEX.md"
    if not index.exists():
        write_raw(index, f"← [README](../../README.md)\n\n# {name} — Task Index\n\n{TASK_TABLE_HEADER}\n{TASK_TABLE_SEPARATOR}\n")
    epic_md = epic / "epic.md"
    if not epic_md.exists():
        status = status or ("🔵 Active — ongoing" if kind == "ongoing" else "🟡 In progress")
        heading = f"Epic — {title}" if title else name
        write_raw(epic_md, f"# {heading}\n\n**Status:** {status}\n")
    readme = root / "README.md"
    if readme.exists() and f"](epics/{name}/INDEX.md)" not in readme.read_text():
        write_raw(readme, readme_update(readme.read_text(), name, kind))
    if catalog is not None or not (epic / "repos.json").exists():
        write_repo_catalog(epic, catalog if catalog is not None else repo_catalog_data())
    return epic


def build_workspace(root, epic_name=EPIC, *, catalog=None, kind="initiative"):
    workspace_markers(root)
    return build_epic(root, epic_name, catalog=catalog, kind=kind)


def repo_catalog_data(*names, ci_expectations=None):
    repos = [{"name": name, "path": "${PIVAN_REPOSITORIES_ROOT}/" + name, "remote": "example/" + name,
              "base": "main", "protected": "unknown"} for name in names]
    result = {"schemaVersion": 1, "repositories": repos}
    if ci_expectations is not None:
        result["ciExpectations"] = {"schemaVersion": 2, "repositories": list(ci_expectations)}
    return result


def saved_ci_record(repository="example/fixture", base="main", checks=None, hosted=True, origin="operator-declared"):
    if checks is None:
        checks = [{"context": "Required CI", "appId": 1}] if hosted else []
    return dict(repository=repository, base=base, hostedCi=hosted, checks=checks, origin=origin)


def write_repo_catalog(epic, catalog):
    path = write_raw(epic / "repos.json", json.dumps(catalog, indent=2) + "\n")
    errors = repo_catalog.verify_file(path)
    if errors:
        raise ValueError("\n".join(errors))
    return path


def repository_record(name, *, base="main", feature=None, deploy=None, pull_requests=()):
    return dict(name=name, baseBranch=base, featureBranch=feature, deployTarget=deploy,
                pullRequests=list(pull_requests))


def pull_request_record(url, *, state="open", ci=None, task=None):
    return dict(number=int(url.rsplit("/", 1)[1]), url=url, state=state, ci=ci,
                taskLink=None if task is None else str(task))


def scheduler_record(**fields):
    return {**empty_scheduler(), **fields}


def _stub(task, title, created_at, creator):
    task_id, slug = task.name.split("-", 1)
    return render_stub_files(task_id, title, slug, creator, created_at, task.parent.name, "../INDEX.md",
                             "checklist.md", task.name, "checklist.md", classification=KINDS.copy())


def task_metadata(**fields):
    return {**json.loads(_stub(Path(EPIC) / "T0999-fixture", "Fixture", CREATED, "tester")["kanban.json"]), **fields}


def write_kanban(task, data, *, indent=2):
    path = write_raw(task / "kanban.json", json.dumps(data, ensure_ascii=False, indent=indent) + "\n")
    kanban_validation.run(path)
    return path


def build_task(task, *, title="Fixture", status="🟡 Not started", metadata=None, items=((" ", "Fixture work complete."),),
               goal="Fixture task.", notes="Fixture notes.", blocked_by=(), created_at=CREATED, creator="tester",
               closed_at=None, closure_id=None, lock_owner=None, progress=None, index_task=True):
    files = _stub(task, title, created_at, creator)
    header = files["checklist.md"].split("\n\n## Goal\n", 1)[0]
    header = header.replace("## Status: 🟡 Not started", f"## Status: {status}", 1)
    header = header.replace("**Task creation state:** creating", "**Task creation state:** finalized", 1)
    for value in blocked_by:
        header += f"\nBlocked by: {value}"
    for label, value in (("Closed at", closed_at), ("Closure ID", closure_id)):
        if value is not None:
            header += f"\n**{label}:** {value}"
    if progress is not None:
        header += f"\n**Progress:** {progress}"
    checkboxes = "".join(f"- [{mark}] {text}\n" for mark, text in items)
    checklist = f"{header}\n\n## Goal\n\n{goal}\n\n## Phases\n\n### Phase 1 — Fixture\n{checkboxes}\n## Notes\n\n{notes}\n"
    errors = checklist_rules.verify(checklist.splitlines(), task / "checklist.md")
    if errors:
        raise ValueError(f"{task}: " + "; ".join(errors))
    lane, substate = {"🟡 In progress": ("Coding", "Running"), "✅ Done": ("Done", "Complete"),
                      "❌ Cancelled": ("Cancelled", "Cancelled"), "🔴 Blocked": ("Coding", "Blocked")}.get(
                          status, ("Intake", "Ready"))
    data = {**json.loads(files["kanban.json"]), "currentLane": lane, "substate": substate, **(metadata or {})}
    write_raw(task / "checklist.md", checklist)
    write_raw(task / "plan.md", files["plan.md"].split("## Stub notice", 1)[0] + f"## Goal\n\n{goal}\n")
    write_raw(task / "trace.md", files["trace.md"])
    if lock_owner is not None:
        write_raw(task / ".lock", json.dumps({"owner": lock_owner, "started": created_at}))
    write_kanban(task, data)
    if index_task:
        index = task.parent / "INDEX.md"
        pct = round(100 * sum(mark.lower() == "x" for mark, _ in items) / len(items)) if items else 0
        task_id = task.name.split("-", 1)[0]
        row = format_task_index_row(task.name, task_id, make_progress_bar(pct), status)
        lines, added = insert_task_row(index.read_text().splitlines(), task_id, row)
        if not added:
            lines, _ = replace_task_row(lines, task_id, row)
        write_raw(index, "\n".join(lines) + "\n")
    return task


def add_metadata_history(task, *, minimum_bytes=22000):
    metadata = json.loads((task / "kanban.json").read_text())
    while len(json.dumps(metadata, ensure_ascii=False).encode("utf-8")) < minimum_bytes:
        index = len(metadata["transitions"])
        metadata["transitions"].append({
            "at": "2026-10-09T12:00:00Z", "phase": "qa", "fromLane": "Coding", "toLane": "QA",
            "reason": f"Synthetic validation observation {index}: retain original failed worker and CI facts; reader admission grants no launch or settlement.",
            "evidence": f"Disposable fixture check {index}; no private capability records.",
            "nextAction": "Inspect current source and preserve original observations.",
        })
    write_kanban(task, metadata, indent=None)
    return metadata


def snapshot(task):
    return {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()}
