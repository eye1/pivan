import json
from pathlib import Path

import pytest
import task_start as start
from harness_kit import build_epic, build_task, build_workspace, task_metadata, write_kanban, write_raw
from kanban_schema_runtime import validate as validate_runtime
from kanban_schema import ValidationError

ROOT = Path(__file__).resolve().parents[4]


def declare(root, members):
    records = []
    for index, task in enumerate(members):
        value = json.loads((task / "kanban.json").read_text())
        expected = members[index + 1].relative_to(root).as_posix() if index + 1 < len(members) else None
        if "successor" in value and value["successor"] != expected:
            raise ValueError("Unexpected existing edge")
        if expected is not None:
            value["successor"] = expected
        validate_runtime(value, profile="active")
        records.append((task, value))
    for task, value in records:
        write_kanban(task, value)


def verify_recipe(root, members):
    if not members or len(set(members)) != len(members):
        raise ValueError("Duplicate or empty intended list")
    for index, task in enumerate(members):
        validate_runtime(json.loads((task / "kanban.json").read_text()), profile="active")
        if index:
            predecessor = members[index - 1]
            reference = f"{predecessor.parent.name.split('-')[0]}/{predecessor.name.split('-')[0]}"
            lines = (task / "checklist.md").read_text().splitlines()
            status = lines.index("## Status: 🟡 Not started")
            blockers = []
            for line in lines[status + 1:]:
                if not line.startswith("Blocked by:"):
                    break
                blockers.append(line)
            if not any(line.startswith(f"Blocked by: {reference} — ") for line in blockers):
                raise ValueError("Canonical predecessor mismatch")
    nodes = start.snapshot(members[0], root)
    if [node["taskPath"] for node in nodes] != [str(task) for task in members]:
        raise ValueError("Exact intended order/count mismatch")
    return nodes


@pytest.fixture
def chain(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    epics = (build_workspace(root, "E0001-fixture"), build_epic(root, "E0002-fixture"))
    metadata = task_metadata()
    metadata["hitlGates"]["reviewPr"] = True
    members = []
    for index in range(13):
        blockers = []
        if members:
            previous = members[-1]
            reference = f"{previous.parent.name.split('-')[0]}/{previous.name.split('-')[0]}"
            blockers.append(f"{reference} — predecessor required")
        blockers.append("E0003/T0099 — unrelated legitimate blocker")
        task = build_task(epics[index % 2] / f"T{index + 1:04d}-member", metadata=metadata, blocked_by=blockers)
        path = task / "checklist.md"
        block = "".join(f"Blocked by: {value}\n" for value in blockers)
        status = "## Status: 🟡 Not started\n"
        write_raw(path, path.read_text().replace(block, "", 1).replace(status, status + block, 1))
        members.append(task)
    def forbidden(*args, **kwargs):
        pytest.fail("Declaration/validation invoked an authority side effect")
    monkeypatch.setattr(start, "request", forbidden)
    monkeypatch.setattr(start, "complete", forbidden)
    monkeypatch.setattr(start, "context", forbidden)
    return root, members


def tree_bytes(root):
    return {p.relative_to(root): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def test_thirteen_member_missing_declarations_then_metadata_only_repair(chain):
    root, members = chain
    before = tree_bytes(root)
    assert len(start.snapshot(members[0], root)) == 1
    with pytest.raises(ValueError, match="order/count"):
        verify_recipe(root, members)
    declare(root, members)
    declared = tree_bytes(root)
    nodes = verify_recipe(root, members)
    assert len(nodes) == 13 and sum(node["successor"] is not None for node in nodes) == 12
    assert tree_bytes(root) == declared
    assert declared.keys() == before.keys()
    for relative, original in before.items():
        if relative.name == "kanban.json":
            value = json.loads(declared[relative])
            value.pop("successor", None)
            assert value == json.loads(original)
        else:
            assert declared[relative] == original
    assert "successor" not in json.loads((members[-1] / "kanban.json").read_text())
    declare(root, members)
    assert tree_bytes(root) == declared


def test_single_member_omits_successor(chain):
    root, members = chain
    declare(root, members[:1])
    assert len(verify_recipe(root, members[:1])) == 1
    assert "successor" not in json.loads((members[0] / "kanban.json").read_text())


@pytest.mark.parametrize("bad", [None, "/absolute/task", "../escape", "epics/E0001-fixture/../T0002-member", "bad", "epics/E0001-fixture/T0099-missing"])
def test_invalid_target_or_schema_rejected(chain, bad):
    root, members = chain
    declare(root, members)
    value = json.loads((members[0] / "kanban.json").read_text())
    value["successor"] = bad
    (members[0] / "kanban.json").write_text(json.dumps(value))
    with pytest.raises((ValidationError, ValueError, OSError)):
        verify_recipe(root, members)


@pytest.mark.parametrize("case", ["self", "cycle", "missing-edge", "wrong-order", "tail", "partial-record", "missing-predecessor", "wrong-predecessor", "phase-only-predecessor", "blocked-status", "duplicate-member"])
def test_incomplete_or_incorrect_chain_rejected(chain, case):
    root, members = chain
    declare(root, members)
    first = json.loads((members[0] / "kanban.json").read_text())
    intended = members
    if case in {"self", "cycle"}:
        task = members[0] if case == "self" else members[-1]
        value = json.loads((task / "kanban.json").read_text())
        value["successor"] = members[0].relative_to(root).as_posix()
        write_kanban(task, value)
    elif case in {"missing-edge", "wrong-order", "partial-record"}:
        if case == "missing-edge":
            first.pop("successor")
        elif case == "wrong-order":
            first["successor"] = members[2].relative_to(root).as_posix()
        else:
            first = {"successor": first["successor"]}
        (members[0] / "kanban.json").write_text(json.dumps(first))
    elif case == "tail":
        intended = members[:-1]
    elif case == "duplicate-member":
        intended = members + [members[0]]
    else:
        path = members[1] / "checklist.md"
        text = path.read_text()
        if case == "missing-predecessor":
            text = "\n".join(line for line in text.splitlines() if "E0001/T0001" not in line)
        elif case == "wrong-predecessor":
            text = text.replace("E0001/T0001", "E0001/T0003")
        elif case == "blocked-status":
            text = text.replace("## Status: 🟡 Not started", "## Status: 🔴 Blocked", 1)
        else:
            text = text.replace("Blocked by: E0001/T0001", "\n## Phase\nBlocked by: E0001/T0001")
        path.write_text(text)
    with pytest.raises((ValidationError, ValueError, OSError)):
        verify_recipe(root, intended)


def test_symlink_escape_and_unexpected_edge_are_not_repaired(chain):
    root, members = chain
    declare(root, members)
    before = tree_bytes(root)
    with pytest.raises(ValueError, match="Unexpected existing edge"):
        declare(root, list(reversed(members)))
    assert tree_bytes(root) == before
    target = members[1]
    alias = root / "epics/E0001-fixture/T0099-alias"
    alias.symlink_to(target, target_is_directory=True)
    value = json.loads((members[0] / "kanban.json").read_text())
    value["successor"] = alias.relative_to(root).as_posix()
    write_kanban(members[0], value)
    with pytest.raises(ValueError, match="canonical"):
        verify_recipe(root, members)


def test_scaffold_routes_creation_and_verification_to_one_recipe():
    skill = ROOT / "src-tauri/harness-skills/.agents/skills/task"
    for name in ["task-lifecycle.md", "task-state.md"]:
        text = (skill / name).read_text()
        assert "docs/task-successors.md" in text
        assert "Guided creation recipe" in text
    docs = (ROOT / "docs/task-successors.md").read_text()
    assert "## Guided creation recipe" in docs
    assert "snapshot(task, workspace)" in docs
    assert "not a public validation CLI" in docs
    assert "Declaration-only creation never invokes" in docs
