import json
import subprocess
import sys
from pathlib import Path

import pytest

from task_ids import canonical_evidence_ids, normalize_selector, require_task_id


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace with spaces"
    task = root / "epics/E0001-example/T0001-example"
    task.mkdir(parents=True)
    (root / "AGENTS.md").write_text("# Fixture workspace\n")
    (root / "README.md").write_text("# Fixture workspace\n")
    (task / "checklist.md").write_text("# Task T0001 — Example\n## Status: ✅ Done\n**Progress:** 100%\n")
    (task.parent / "INDEX.md").write_text("| T0001 | [example](T0001-example/checklist.md) | 100% | ✅ Done |\n")
    subprocess.run(["git", "init", str(root)], check=True, capture_output=True)
    return root


def test_canonical_cli_writer_ignores_task_like_workspace_ancestors(workspace, tmp_path):
    nested = tmp_path / "epics/E0002-outside/T002-parent/workspace"
    nested.parent.mkdir(parents=True)
    workspace.rename(nested)
    lock = nested / "epics/E0001-example/T0001-example/.lock"
    cli = Path(__file__).resolve().parents[4] / "tools/pivan-harness/cli.py"
    result = subprocess.run([sys.executable, str(cli), "--workspace", str(nested), "lock", str(lock)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert lock.is_file()


@pytest.mark.parametrize("name", ["T002-old", "T0000-zero", "T10000-overflow", "T０００２-unicode", "t0002-lowercase", "T0002\n-newline"])
def test_installed_entrypoint_refuses_invalid_paths_before_lock_mutation(workspace, name):
    target = workspace / "epics/E0001-example" / name
    cli = Path(__file__).resolve().parents[4] / "tools/pivan-harness/cli.py"
    result = subprocess.run([sys.executable, str(cli), "--workspace", str(workspace), "lock", str(target / ".lock")], capture_output=True, text=True)
    assert result.returncode == 1
    assert not target.exists()


def test_migration_association_resolves_evidence_but_never_task_selectors(workspace):
    old = "epics/E0001-example/T001-example"
    new = "epics/E0001-example/T0001-example"
    association = workspace / ".pivan/task-id-associations.json"
    association.parent.mkdir()
    assert canonical_evidence_ids(workspace, {"T001", "T0002"}) == {"T0002"}
    association.write_text(json.dumps({"schemaVersion": 1, "paths": {old: new}}))
    before = association.read_bytes()
    assert canonical_evidence_ids(workspace, {"T001", "T0002"}) == {"T0001", "T0002"}
    with pytest.raises(ValueError):
        normalize_selector("T001")
    assert association.read_bytes() == before


def test_shared_cross_language_identity_fixture():
    fixture = Path(__file__).resolve().parents[1] / "fixtures/task-id-contract-v1.json"
    values = json.loads(fixture.read_text())
    for value in values["valid"]:
        assert require_task_id(value) == value
    for value in values["invalid"]:
        with pytest.raises(ValueError):
            require_task_id(value)


@pytest.mark.parametrize("value", ["T001", "T0000", "T10000", "T０００１", "T0001junk", "T0001\n"])
def test_explicit_ids_rejected(value):
    with pytest.raises(ValueError):
        require_task_id(value)


@pytest.mark.parametrize("number,canonical", [("1", "T0001"), ("999", "T0999"), ("1000", "T1000"), ("9999", "T9999")])
def test_bare_selector_normalization(number, canonical):
    assert normalize_selector(number) == canonical


def test_operator_wording(workspace):
    cli = Path(__file__).resolve().parents[4] / "tools/pivan-harness/cli.py"
    target = workspace / "epics/E0001-example/T002-old"
    result = subprocess.run([sys.executable, str(cli), "--workspace", str(workspace), "lock", str(target / ".lock")],
                            capture_output=True, text=True)
    assert result.returncode == 1 and "migration required" in result.stderr
