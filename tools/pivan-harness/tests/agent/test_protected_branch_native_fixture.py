import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import pytest

FIXTURE = Path(__file__).parents[1] / "fixtures/protected_branch_native.py"
spec = importlib.util.spec_from_file_location("native_fixture_contract", FIXTURE)
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


@pytest.mark.parametrize("options,count", [
    ({}, 1), ({"task_scoped": True}, 5), ({"correction": True}, 275),
    ({"current_report": True}, 279), ({"incremental_monitor": True}, 2340),
    ({"semantic_monitor": True}, 11), ({"cursor_monitor": True}, 769),
])
def test_explicit_mode_population_and_unchanged_defaults(tmp_path, monkeypatch, options, count):
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(tmp_path))
    task = fixture.setup(tmp_path, **options)
    assert len(list(task.parent.glob("T*"))) == count
    if any(options.get(mode) for mode in ("semantic_monitor", "incremental_monitor", "cursor_monitor")):
        state = json.loads((tmp_path / ".git/pivan-branch-health/state.json").read_text())
        assert len(state["tasks"]) == 6
        assert {(item["repository"], item["base"], item["kind"]) for item in state["tasks"].values()} == {
            (fixture.REPOSITORY, "main", "requested-revision"),
        }
        assert len(state["repositories"][fixture.REPOSITORY]["contexts"]) == 196
        assert (task.parent / "T1000-undated/checklist.md").read_text().count("**Status:** 🔵 Proposed") == 1
        assert (task.parent / "T1001-undated/checklist.md").read_text().count("## Status:") == 2


@pytest.mark.parametrize("options", [
    {"semantic_monitor": value} for value in (None, 0, 1, "true")
] + [{"semantic_monitor": True, flag: True} for flag in
     ("task_scoped", "correction", "current_report", "incremental_monitor")])
def test_semantic_python_controls_refuse_before_mutation(tmp_path, options):
    with pytest.raises(ValueError, match="boolean exclusive fixture mode"):
        fixture.setup(tmp_path, **options)
    assert not list(tmp_path.iterdir())


def test_semantic_roots_are_independent_and_keep_live_root_refusal(tmp_path, monkeypatch):
    first, second = tmp_path / "first", tmp_path / "second"
    first.mkdir(); second.mkdir()
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(first))
    fixture.setup(first, semantic_monitor=True)
    fixture.setup(second, semantic_monitor=True)
    relative = Path("epics/E0007-fixture/T0280-incident/kanban.json")
    original = (second / relative).read_bytes()
    (first / relative).write_text("independent mutation")
    (first / "provider-main-state").write_text("new-run")
    (first / ".git/pivan-branch-health/state.json").write_text("independent store mutation")
    assert (second / relative).read_bytes() == original
    assert not (second / "provider-main-state").exists()
    state = json.loads((second / ".git/pivan-branch-health/state.json").read_text())
    assert all(item["taskPath"].startswith(str(second)) for item in state["tasks"].values())
    (second / "AGENTS.md").write_text("not a disposable fixture")
    with pytest.raises(AssertionError, match="Never adopt a live workspace"):
        fixture.setup(second, semantic_monitor=True)


@pytest.mark.parametrize("flags", [["--unknown"], ["--semantic-monitor", "--incremental-monitor"],
                                    ["--semantic-monitor=0"], ["--semantic-monitor", "--semantic-monitor"],
                                    ["--cursor-monitor", "--incremental-monitor"]])
def test_cli_rejects_invalid_modes_before_creating_root(tmp_path, flags):
    root = tmp_path / "never-created"
    result = subprocess.run([sys.executable, str(FIXTURE), "setup", str(root), *flags], capture_output=True, text=True)
    assert result.returncode != 0
    assert not root.exists()
