import copy
import json
from pathlib import Path
import subprocess
import sys

import pytest
import repo_catalog
from saved_ci_fixtures import router

AGENT = Path(repo_catalog.__file__).parent
FIXTURES = Path(__file__).parents[1] / "fixtures/repo_catalogs"
CATALOGS = sorted(p for p in FIXTURES.glob("E*.json") if "saved-ci" not in p.name)


@pytest.mark.parametrize("path", CATALOGS, ids=lambda p: p.stem)
def test_ten_lossless_catalogs(path):
    value = repo_catalog.parse(path.read_text())
    saved = json.loads(path.with_name(path.stem + "-saved-ci.json").read_text())
    assert value["ciExpectations"] == saved
    from repo_ci_expectations import parse
    for record in saved["repositories"]:
        assert parse(path.read_text(), record["repository"], record["base"]) == record
    assert repo_catalog.verify_file(path) == []


def test_fixture_inventory_and_router_mapping():
    assert [p.stem for p in CATALOGS] == [f"E{n:04d}" for n in [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]]
    values = {p.stem: json.loads(p.read_text()) for p in CATALOGS}
    assert [name for name, value in values.items() if not value["repositories"]] == ["E0002", "E0003", "E0004"]
    assert values["E0007"]["repositories"][0]["remote"] == "codexa-bh/ai-garmin-trainer public"
    assert values["E0009"]["repositories"][0]["protected"] == "`none`"
    assert values["E0009"]["references"] == values["E0011"]["references"] == ["[Pivan reference](../E0005-pivan/repos.json)"]
    targets = values["E0005"]["ciTargets"]
    assert [t["target"] for t in targets] == ["≤ 6 min", "≤ 30 runner-min/run"]
    assert all(t["setBy"] == "eye1" and t["setOn"] == "2026-11-18" for t in targets)
    assert all("evidence" not in target for value in values.values() for target in value.get("ciTargets", []))


@pytest.mark.parametrize("fault", ["root-array", "bool-version", "version", "unknown", "missing", "wrong-type", "duplicate-repo",
    "bad-name", "implicit-workspace", "path", "base", "remote", "docs", "references", "oversize-string", "array-limit",
    "ci-version", "ci-duplicate", "target-unknown", "target-number", "target-date", "target-long"])
def test_strict_schema(fault):
    value = copy.deepcopy(json.loads((FIXTURES / "E0005.json").read_text()))
    repo = value["repositories"][0]
    target = value["ciTargets"][0]
    if fault == "root-array": value = []
    elif fault == "bool-version": value["schemaVersion"] = True
    elif fault == "version": value["schemaVersion"] = 2
    elif fault == "unknown": value["notes"] = "not supported"
    elif fault == "missing": del repo["base"]
    elif fault == "wrong-type": repo["protected"] = []
    elif fault == "duplicate-repo": value["repositories"] *= 2
    elif fault == "bad-name": repo["name"] = "../escape"
    elif fault == "implicit-workspace": repo["name"] = "pivan-workspace"
    elif fault == "path": repo["path"] = "relative/clone"
    elif fault == "base": repo["base"] = "two branches"
    elif fault == "remote": repo["remote"] = "not a remote"
    elif fault == "docs": repo["docs"] = ["prose"]
    elif fault == "references": value["references"] = [123]
    elif fault == "oversize-string": repo["protected"] = "x" * 201
    elif fault == "array-limit": value["references"] = ["[ref](a)"] * 101
    elif fault == "ci-version": value["ciExpectations"]["schemaVersion"] = 1
    elif fault == "ci-duplicate": value["ciExpectations"]["repositories"] *= 2
    elif fault == "target-unknown": target["extra"] = "no"
    elif fault == "target-number": target["number"] = True
    elif fault == "target-date": target["setOn"] = "2026-02-30"
    elif fault == "target-long": target["measure"] = "x" * 201
    diagnostics = repo_catalog.verify(json.dumps(value), "catalog.json")
    assert len(diagnostics) == 1 and diagnostics[0].startswith("catalog.json:1:")
    assert "not a remote" not in diagnostics[0]


@pytest.mark.parametrize("evidence", [[], ["[private observation](trace.md)"]])
def test_verifier_refuses_removed_target_evidence(tmp_path, evidence):
    value = json.loads((FIXTURES / "E0005.json").read_text())
    value["ciTargets"][0]["evidence"] = evidence
    path = tmp_path / "repos.json"
    path.write_text(json.dumps(value))
    result = subprocess.run(
        [sys.executable, str(AGENT / "rh-repo-catalog.py"), "verify", str(path)],
        capture_output=True, text=True,
    )
    assert result.returncode == 1
    assert result.stderr.strip() == (
        f"{path}:1: invalid repository catalog: target evidence field is no longer supported; remove it"
    )


@pytest.mark.parametrize("raw", ["{", '{"schemaVersion":1,"schemaVersion":1,"repositories":[]}',
    '{"schemaVersion":1,"repositories":[],"ciExpectations":{"schemaVersion":2,"repositories":[],"repositories":[]}}',
    "[" * 2000, " " * (repo_catalog.LIMIT + 1)])
def test_invalid_json_is_bounded(raw):
    diagnostics = repo_catalog.verify(raw, "x")
    assert len(diagnostics) == 1 and len(diagnostics[0]) < 400


def test_links_bound_visible_and_raw_characters():
    value = router("project")
    value["repositories"][0]["docs"] = ["[" + "x" * 200 + "](https://example.test/" + "x" * 1000 + ")"]
    assert not repo_catalog.verify(json.dumps(value), "x")
    value["repositories"][0]["docs"][0] = value["repositories"][0]["docs"][0].replace("[x", "[xx", 1)
    assert repo_catalog.verify(json.dumps(value), "x")


def test_verifier_cli_and_file_failures(tmp_path):
    path = tmp_path / "repos.json"
    command = [sys.executable, str(AGENT / "rh-repo-catalog.py"), "verify", str(path)]
    assert "cannot read" in repo_catalog.verify_file(path)[0]
    path.write_text(json.dumps(router()))
    before = path.read_bytes()
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode == 0 and not result.stdout and path.read_bytes() == before
    path.write_text('{"unknown": "private raw content"}')
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode == 1 and "private raw content" not in result.stderr
    path.write_bytes(b"\xff")
    assert "cannot read" in repo_catalog.verify_file(path)[0]
