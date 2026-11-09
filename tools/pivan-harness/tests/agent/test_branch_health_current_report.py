"""T1652: actual rotating selection must isolate invalid unrelated history."""
import copy

import pytest
import branch_health as health
from branch_health_references import lifecycle
from branch_health_store import Store, validate
from task_closure import status
from test_branch_health import Github, NOW, REPO, observe, reference, row, workspace

MIXED = "# Task\n## Status: ❌ Cancelled\n## Notes\n### Original proposal metadata\n**Status:** 🔵 Proposed — narrowed\n"


def test_mixed_history_and_first_invalid_read_converge_across_restart(workspace):
    reference(workspace)
    legacy = reference(workspace, number=2, state="❌ Cancelled")
    (legacy / "checklist.md").write_text(MIXED)
    (legacy / "kanban.json").write_text("unnecessary malformed archival metadata")
    invalid = reference(workspace, number=3)
    (invalid / "checklist.md").write_text("## Status: ✅ Done\n## Status: 🟡 In progress\n")
    for number in range(4, 275):
        reference(workspace, number=number, state="✅ Done")
    before = {path: path.read_bytes() for path in workspace.glob("epics/*/*/*")}
    Store(workspace).update(lambda value: health.enroll(value, "obsolete/source"))
    first = observe(workspace, Github())
    assert first["selectionIncomplete"]
    for _ in range(3):
        # Every observe reloads the persisted store; no in-memory test cache.
        result = observe(workspace, Github())
    repos = {repo["repository"]: repo for repo in result["repositories"]}
    assert repos[REPO]["eligibility"]["state"] == "active"
    assert row(result)['state'] == 'passed'
    assert repos["obsolete/source"]["eligibility"] == {
        "state": "inactive", "checkedAt": NOW, "references": []}
    saved = Store(workspace).load()
    assert saved["taskReferences"][str(legacy.relative_to(workspace))]["status"] == "❌ Cancelled"
    assert str(invalid.relative_to(workspace)) not in saved["taskReferences"]
    assert str(invalid.relative_to(workspace)) in saved["taskReferenceErrors"]
    assert result["selectionIncomplete"]  # Unknown coverage is not green.
    assert before == {path: path.read_bytes() for path in workspace.glob("epics/*/*/*")}
    # A real repair is fairly revisited and removes only the derived error.
    (invalid / "checklist.md").write_text("## Status: ❌ Cancelled\n")
    for _ in range(2):
        result = observe(workspace, Github())
    assert not result["selectionIncomplete"]
    assert not Store(workspace).load()["taskReferenceErrors"]


def test_actual_app_fixture_large_history_and_protected_failure_contrast(tmp_path, monkeypatch):
    import importlib.util
    import json
    from pathlib import Path
    from branch_health_provider import Provider
    path = Path(__file__).parents[1] / "fixtures/protected_branch_native.py"
    spec = importlib.util.spec_from_file_location("current_report_fixture", path)
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    root = tmp_path / "fixture"
    root.mkdir()
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    fixture.setup(root, current_report=True)
    original = copy.deepcopy(Store(root).load()["repositories"][fixture.REPOSITORY]["contexts"])
    assert len(original) == 196
    assert sum(bool(row["failures"]) for row in original.values()) == 7
    packets = {path: path.read_bytes() for path in root.glob("epics/*/*/*")}
    for _ in range(4):
        result = health.observe(root, provider=Provider(fixture.Github("healthy", True, True, True)), now=NOW)
    assert result["summary"]["attention"] == 0
    assert result["summary"]["activeRepositories"] == 5
    source = next(repo for repo in result["repositories"] if repo["repository"] == fixture.REPOSITORY)
    assert sum(row['context']['ref'] == 'main' for row in source['contexts'].values()) == 4
    assert result["selectionIncomplete"]  # One genuinely ambiguous task, not false enrollment.
    archived = next(repo for repo in result["repositories"] if repo["repository"] == "example/archival")
    assert archived["eligibility"]["state"] == "inactive"
    for scenario in ("failure", "coverage"):
        for _ in range(3):
            result = health.observe(root, provider=Provider(fixture.Github(scenario, True, True, True)), now=NOW)
        assert result["summary"]["attention"] == 1
        if scenario == "coverage":
            assert result["summary"]["unavailable"] > 1
    saved = Store(root).load()["repositories"][fixture.REPOSITORY]["contexts"]
    assert {key: saved[key] for key in original} == original
    assert packets == {path: path.read_bytes() for path in root.glob("epics/*/*/*")}
    calls = [json.loads(line) for line in (root / "provider-reads.jsonl").read_text().splitlines()]
    assert not any("branch=feature" in call or "/pulls/" in call for call in calls)
    assert not any(f"/actions/runs/{number}/" in call for number in range(700, 896) for call in calls)


def test_actual_app_fixture_same_main_opposite_verdicts(tmp_path, monkeypatch):
    import importlib.util
    from pathlib import Path
    from branch_health_provider import Provider
    path = Path(__file__).parents[1] / "fixtures/protected_branch_native.py"
    spec = importlib.util.spec_from_file_location("verdict_fixture", path)
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    root = tmp_path / "fixture"
    root.mkdir()
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    fixture.setup(root, current_report=True)
    (root / "provider-main-state").write_text("mixed-verdicts")
    packets = {path: path.read_bytes() for path in root.glob("epics/*/*/*")}
    original = copy.deepcopy(Store(root).load()["repositories"][fixture.REPOSITORY]["contexts"])
    for _ in range(4):
        github = fixture.Github("healthy", True, True, True)
        result = health.observe(root, provider=Provider(github, batch_query=github.batch), now=NOW)
    source = next(repo for repo in result["repositories"] if repo["repository"] == fixture.REPOSITORY)
    events = [item for item in source['contexts'].values() if item['context']['ref'] == 'main']
    assert len(events) == 2
    main = next(item for item in events if item['context']['workflowId'] == 2)
    assert main['state'] == 'passed' and main['outcomes']['workflow:2']['name'] == 'CI'
    assert not any(scope.startswith('required:') for scope in main['outcomes'])
    nightly = next(item for item in events if item['context']['workflowId'] == 3)
    assert nightly["state"] == "failed"
    outcome = nightly["failures"]["workflow:3"]
    assert (outcome["name"], outcome["state"], outcome["runId"]) == ("Nightly macOS Validation", "failed", 213)
    assert outcome["revision"] == main["revision"] == fixture.REVISION
    assert outcome["url"] == f"https://github.com/{fixture.REPOSITORY}/actions/runs/213"
    assert packets == {path: path.read_bytes() for path in root.glob("epics/*/*/*")}
    saved = Store(root).load()["repositories"][fixture.REPOSITORY]["contexts"]
    assert {key: saved[key] for key in original} == original


def test_monitor_specific_historical_status_does_not_relax_shared_lifecycle():
    assert lifecycle(MIXED, NOW) == ("❌ Cancelled", None)
    with pytest.raises(ValueError, match="ambiguous"):
        status(MIXED)
    assert lifecycle("**Status:** 🟡 In progress\n", NOW) == ("🟡 In progress", None)


@pytest.mark.parametrize("text", [
    "## Status: ✅ Done\n## Status: ✅ Done\n",
    "## Status: ✅ Done\n## Status: 🟡 In progress\n",
    "## Status: ✅ Done\n**Status:** 🔵 Proposed\n",
    "## Status: ✅ Done\n## Notes\n### Other\n**Status:** 🔵 Proposed\n",
    "## Status: made up\n", "no lifecycle",
    "## Status: ✅ Done\n**Closed at:** 2026-11-01T00:00:00Z\n**Closed at:** 2026-11-01T00:00:00Z\n",
])
def test_ambiguous_or_malformed_lifecycle_still_refuses(text):
    with pytest.raises(ValueError):
        lifecycle(text, NOW)


def test_derived_error_cache_is_bounded_validated_and_authoritatively_removed(workspace):
    invalid = reference(workspace)
    (invalid / "checklist.md").write_text("bad lifecycle")
    observe(workspace, Github())
    saved = Store(workspace).load()
    key = str(invalid.relative_to(workspace))
    assert 0 < len(saved["taskReferenceErrors"][key]) <= 300
    for bad in [[], {key: False}, {key: "x" * 301}, {key: ""}]:
        malformed = copy.deepcopy(saved)
        malformed["taskReferenceErrors"] = bad
        with pytest.raises(ValueError):
            validate(malformed, workspace)
    (invalid / "checklist.md").unlink()
    (invalid / "kanban.json").unlink()
    invalid.rmdir()
    observe(workspace, Github())
    assert Store(workspace).load()["taskReferenceErrors"] == {}
