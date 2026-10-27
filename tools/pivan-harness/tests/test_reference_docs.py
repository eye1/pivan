from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

PACKAGE = Path(__file__).resolve().parents[1]
NAMES = ("checklist-schema.md", "kanban-json-schema.md", "kanban.schema.json", "workspace-hygiene.md")


@pytest.fixture
def installed(tmp_path):
    package = tmp_path / "installed layout with spaces" / "harness"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    return package


def run(package, cwd, *args):
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env.update(PATH="", PYTHONDONTWRITEBYTECODE="1", PIVAN_WORKSPACE_ROOT=str(cwd / "nonexistent"))
    return subprocess.run([sys.executable, str(package / "cli.py"), *args], cwd=cwd,
                          env=env, capture_output=True, text=True)


@pytest.mark.parametrize("source", [True, False])
def test_offline_docs_without_workspace_or_external_tools(installed, tmp_path, source):
    package = PACKAGE if source else installed
    before = sorted(path.relative_to(installed).as_posix() for path in installed.rglob("*"))
    listing = run(package, tmp_path, "docs", "list")
    assert listing.returncode == 0, listing.stderr
    assert listing.stdout.splitlines() == list(NAMES)
    assert "docs" in run(package, tmp_path, "--help").stdout
    for name in NAMES:
        result = run(package, tmp_path, "docs", "path", name)
        assert result.returncode == 0, result.stderr
        path = Path(result.stdout.strip())
        assert path.is_absolute() and path.parent == (package / "references").resolve()
        shown = run(package, tmp_path, "docs", "show", name)
        assert shown.returncode == 0, shown.stderr
        assert shown.stdout == path.read_text(encoding="utf-8")
    assert before == sorted(path.relative_to(installed).as_posix() for path in installed.rglob("*"))
    schema = json.loads((package / "references/kanban.schema.json").read_text())
    assert schema["$id"].endswith("tools/pivan-harness/references/kanban.schema.json")
    assert schema["properties"]["schemaVersion"] == {"const": 1}


@pytest.mark.parametrize("name", ["unknown", "../cli.py", "/etc/passwd", "references/checklist-schema.md", "..\\cli.py"])
@pytest.mark.parametrize("command", ["path", "show"])
def test_rejects_unknown_and_path_inputs(installed, tmp_path, command, name):
    result = run(installed, tmp_path, "docs", command, name)
    assert result.returncode != 0
    assert not result.stdout
    assert "unknown reference" in result.stderr


@pytest.mark.parametrize("name", NAMES)
def test_missing_payload_never_falls_back_to_workspace(installed, tmp_path, name):
    (installed / "references" / name).unlink()
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / name).write_text("stale workspace copy")
    for args in (("list",), ("path", name), ("show", name)):
        result = run(installed, tmp_path, "docs", *args)
        assert result.returncode != 0
        assert not result.stdout
        assert "payload missing" in result.stderr


def test_escaped_symlink_and_invalid_utf8_fail(installed, tmp_path):
    path = installed / "references" / NAMES[0]
    path.unlink()
    outside = tmp_path / "outside.md"
    outside.write_text("not package owned")
    path.symlink_to(outside)
    assert "unsafe" in run(installed, tmp_path, "docs", "path", NAMES[0]).stderr
    path.unlink()
    path.write_bytes(b"\xff")
    result = run(installed, tmp_path, "docs", "show", NAMES[0])
    assert result.returncode != 0 and not result.stdout


def test_packaged_v1_schema_keeps_known_contracts_and_allows_opaque_additions():
    schema = json.loads((PACKAGE / "references/kanban.schema.json").read_text())
    assert schema["additionalProperties"] is True
    for name, definition in schema["$defs"].items():
        if definition.get("type") == "object":
            assert definition["additionalProperties"] is True, name
            assert definition["required"], name
    assert schema["$defs"]["scheduler"]["properties"]["stopRequested"]["type"] == ["boolean", "null"]
    assert schema["$defs"]["hitlGates"]["required"] == ["qaManualSmoke", "reviewPr"]
    assert schema["properties"]["schemaVersion"] == {"const": 1}
    assert schema["$defs"]["remoteCiCoverage"]["properties"]["version"] == {"const": 1}
    assert schema["$defs"]["mergeDelegation"]["properties"]["version"] == {"enum": [1, 2]}
    assert schema["$defs"]["mergeSession"]["required"] == [
        "rpcSessionId", "runId", "sessionPath", "taskIdentity", "submissionId", "pendingRefusal"]
    assert schema["$defs"]["remoteCiRequest"]["properties"]["mergeDelegation"]["$ref"] == "#/$defs/mergeDelegation"


def test_argument_errors(installed, tmp_path):
    for args in ((), ("show",), ("list", "extra"), ("delete", NAMES[0])):
        assert run(installed, tmp_path, "docs", *args).returncode != 0


def test_validators_work_without_workspace_reference_copies(installed, tmp_path):
    workspace = tmp_path / "workspace"
    scaffold = PACKAGE.parents[1] / "src-tauri/workspace-scaffold"
    shutil.copytree(scaffold, workspace)
    assert not (workspace / "docs").exists()
    task = workspace / "epics/E0001-harness-improvements/T0001-example-completed"
    checklist = task / "checklist.md"
    valid = run(installed, tmp_path, "--workspace", str(workspace), "checklist", "verify", str(checklist))
    assert valid.returncode == 0, valid.stderr
    schema = json.loads((installed / "references/kanban.schema.json").read_text())
    record = dict.fromkeys(schema["required"])
    record.update(schemaVersion=1, currentLane="Done", substate="Complete",
                  allowedActions=[], forbiddenActions=[], stopConditions=[], repositories=[],
                  guardrails=[], transitions=[], warnings=[], historicalExecutionEvidence=[])
    (task / "kanban.json").write_text(json.dumps(record))
    valid_kanban = run(installed, tmp_path, "--workspace", str(workspace), "kanban-json-validate", str(workspace))
    assert valid_kanban.returncode == 0, valid_kanban.stdout + valid_kanban.stderr
    assert "files: 1" in valid_kanban.stdout
    checklist.write_text("malformed checklist\n")
    assert run(installed, tmp_path, "--workspace", str(workspace), "checklist", "verify", str(checklist)).returncode != 0
    (task / "kanban.json").write_text('{"schemaVersion": 999}')
    assert run(installed, tmp_path, "--workspace", str(workspace), "kanban-json-validate", str(task)).returncode != 0
