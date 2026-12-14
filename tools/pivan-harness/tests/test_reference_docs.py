from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from agent.harness_kit import load_module

PACKAGE = Path(__file__).resolve().parents[1]
ROOT = PACKAGE.parents[1]
RH_TASK = ROOT / "src-tauri/harness-skills/.agents/skills/task"
SCHEMA = RH_TASK / "kanban.schema.json"


@pytest.fixture
def installed(tmp_path):
    package = tmp_path / "installed layout with spaces" / "harness"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    return package


def run(package, cwd, *args, **extra_env):
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env.update(PATH="", PYTHONDONTWRITEBYTECODE="1", PIVAN_WORKSPACE_ROOT=str(cwd / "nonexistent"), **extra_env)
    return subprocess.run([sys.executable, str(package / "cli.py"), *args], cwd=cwd,
                          env=env, capture_output=True, text=True)


@pytest.mark.parametrize("args", [(), ("list",), ("show", "checklist-schema.md"), ("path", "kanban.schema.json"), ("--help",)])
def test_retired_docs_refuses_without_effects_and_points_to_skill(installed, tmp_path, args):
    before = sorted(path.relative_to(installed).as_posix() for path in installed.rglob("*"))
    result = run(installed, tmp_path, "docs", *args)
    assert result.returncode == 1 and result.stdout == ""
    assert "docs is retired" in result.stderr and "task/SKILL.md" in result.stderr
    skills = tmp_path / "skills root"
    located = run(installed, tmp_path, "docs", *args, PIVAN_BUILTIN_SKILLS_ROOT=str(skills))
    assert str(skills / "task") in located.stderr
    assert not (installed / "reference_docs.py").exists() and not (installed / "references").exists()
    assert before == sorted(path.relative_to(installed).as_posix() for path in installed.rglob("*"))
    assert not list(tmp_path.glob("docs*"))
    catalog = run(installed, tmp_path, "--help").stdout
    assert "\n  docs " not in catalog and "docs list" not in catalog
    explained = run(installed, tmp_path, "help", "docs")
    assert explained.returncode == 0 and "Retired" in explained.stdout


def test_bundled_references_are_registered_and_discoverable_from_skill():
    native = (ROOT / "src-tauri/src/bundled_skills.rs").read_text()
    skill = (RH_TASK / "SKILL.md").read_text()
    for name in ("checklist-schema.md", "kanban-json-schema.md", "kanban.schema.json"):
        assert (RH_TASK / name).is_file()
        assert f'".agents/skills/task/{name}"' in native
        assert name in skill
    assert "pivan-harness docs" not in skill
    assert not (RH_TASK / "workspace-hygiene.md").exists()


def test_bundled_guidance_names_only_live_harness_commands(monkeypatch):
    monkeypatch.syspath_prepend(str(PACKAGE))
    cli = load_module(PACKAGE / "cli.py", "pivan_cli_for_guidance")
    commands = cli.COMMANDS.keys() | cli.BUILTIN_HELP.keys() | set(cli.BUILTINS_WITH_HELP)
    reference = re.compile(r"(?<![\w-])pivan-harness[ \t]+([a-z][\w-]*)")
    violations = []
    for directory in (RH_TASK.parent, ROOT / "src-tauri/harness-prompts"):
        files = sorted(path for path in directory.rglob("*") if path.is_file())
        assert files, f"No bundled guidance found in {directory.relative_to(ROOT)}"
        for path in files:
            for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                for name in reference.findall(line):
                    summary = cli.BUILTIN_HELP.get(name, ("", ""))[1]
                    problem = cli.retired_message(name)
                    if not problem and summary.startswith("Retired"):
                        problem = summary
                    if not problem and name not in commands:
                        problem = "unknown command"
                    if problem:
                        violations.append(f"{path.relative_to(ROOT)}:{line_number}: {name}: {problem}")
    assert not violations, "Non-live pivan-harness commands in bundled guidance:\n" + "\n".join(violations)


def test_bundled_v1_schema_keeps_known_contracts_and_allows_opaque_additions():
    schema = json.loads(SCHEMA.read_text())
    assert schema["$id"].endswith("src-tauri/harness-skills/.agents/skills/task/kanban.schema.json")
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


def test_field_guide_matrix_covers_every_schema_root_property():
    schema = json.loads(SCHEMA.read_text())
    guide = (RH_TASK / "kanban-json-schema.md").read_text()
    matrix = guide.split("## Field-use and cardinality matrix", 1)[1].split("\n## ", 1)[0]
    handoff = {"handoffNextAction", "handoffResumePrompt", "handoffEvidence"}
    for name in set(schema["properties"]) - handoff - {"remoteCi"}:
        assert f"`{name}`" in matrix or f"`{name}[]`" in matrix, name
    assert "handoff fields" in matrix and "`remoteCi." in matrix


def test_validators_work_without_workspace_reference_copies(installed, tmp_path):
    workspace = tmp_path / "workspace"
    shutil.copytree(ROOT / "src-tauri/workspace-scaffold", workspace)
    assert not (workspace / "docs").exists()
    task = workspace / "epics/E0001-harness-improvements/T0001-example-completed"
    checklist = task / "checklist.md"
    valid = run(installed, tmp_path, "--workspace", str(workspace), "checklist", "verify", str(checklist))
    assert valid.returncode == 0, valid.stderr
    schema = json.loads(SCHEMA.read_text())
    record = dict.fromkeys(schema["required"])
    record.update(schemaVersion=1, classification={"workType": "test", "area": "kanban"},
                  currentLane="Done", substate="Complete",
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
