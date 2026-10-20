"""Public draft contract, refusal preservation, and legacy-reader isolation."""
from copy import deepcopy
from datetime import datetime, timezone
import fcntl
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys

import pytest

import terminal_evidence as evidence

PACKAGE = Path(__file__).resolve().parents[2]


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


@pytest.fixture
def setup(tmp_path):
    workspace = tmp_path / "workspace"
    task = workspace / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (workspace / "AGENTS.md").write_text("# rules\n")
    (workspace / "README.md").write_text("# workspace\n")
    (task / "checklist.md").write_text("# Task T0999 — Fixture\n## Status: 🟡 In progress\n**Epic:** E9999-fixture\n## Goal\nTest.\n")
    (task / "kanban.json").write_text('{"untouched": "GUI/owner/cost/gates"}\n')
    scratch = workspace / "tmp/E9999/T0999"
    scratch.mkdir(parents=True)
    (scratch / "check.log").write_text("Actual command result retained for session interpretation.\n")
    source = tmp_path / "source"
    source.mkdir()
    (source / "fragment.md").write_text("- Added fixture behavior.\n")
    # Payload/receipt decisions accept a snapshot input. Git discovery is an
    # adapter boundary, exercised explicitly by real_source/CLI tests below.
    snapshots = {"repo": {"name": "repo", "root": str(source),
                          "repository": "https://example.invalid/repo.git",
                          "revision": "b" * 40, "dirty": False}}
    now = datetime.now(timezone.utc).isoformat()
    task_relative = str(task.relative_to(workspace))
    receipts = []
    declarations = []
    for kind in ("validation", "smoke", "release-notes"):
        path = source / "fragment.md" if kind == "release-notes" else scratch / "check.log"
        receipts.append({"id": kind, "task": task_relative, "source": "repo", "revision": snapshots["repo"]["revision"],
                         "observedAt": now, "producer": {"kind": "session-report", "id": "session-one"},
                         "reference": {"root": "source" if kind == "release-notes" else "scratch", "path": path.name,
                                       "sha256": evidence.digest(path.read_bytes())},
                         "summary": "Reported result with durable explanation; arbitrary text is not executable.", "localSmoke": None})
        declarations.append({"id": kind, "kind": kind, "source": "repo", "applicability": "required",
                             "requirementRef": "checklist.md#goal", "rationale": "Required by task scope.", "result": "passed",
                             "role": "final", "description": "pytest fixture" if kind == "validation" else "Fixture scenario",
                             "receipts": [kind], "smokeKind": "nonvisual" if kind == "smoke" else None})
    payload = {"schemaVersion": 1, "mode": "draft", "workspace": str(workspace), "task": task_relative,
               "declarationId": "task-evidence", "revision": 1, "sources": [{**snapshots["repo"], "qualification": None}],
               "declarations": declarations, "receipts": receipts}
    return workspace, task, scratch, source, snapshots, payload


@pytest.fixture
def real_source(setup):
    """Upgrade only source-discovery/CLI tests to an independent real checkout."""
    _, _, _, source, snapshots, payload = setup
    git(source, "init", "-q")
    git(source, "config", "user.name", "Fixture")
    git(source, "config", "user.email", "fixture@example.invalid")
    git(source, "remote", "add", "origin", snapshots["repo"]["repository"])
    git(source, "add", "fragment.md")
    git(source, "commit", "-qm", "fixture")
    snapshots.update(evidence.source_snapshots(["repo=" + str(source)]))
    payload["sources"] = [{**snapshots["repo"], "qualification": None}]
    for receipt in payload["receipts"]:
        receipt["revision"] = snapshots["repo"]["revision"]
    return setup


def snapshot(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*") if p.is_file() and not p.is_symlink()}


def record(setup, payload=None, expected="absent"):
    workspace, task, _, _, sources, original = setup
    return evidence.record(workspace, task, original if payload is None else payload, sources, expected)


def test_record_validate_expiration_and_session_replacement(setup):
    workspace, task, scratch, source, sources, payload = setup
    before = snapshot(task)
    data, unresolved = record(setup)
    assert not unresolved
    saved = evidence.parse(data)
    assert saved["mode"] == "draft"
    assert all(item["producer"] == "terminal-evidence/1" for item in saved["observations"].values())
    assert saved["receipts"][0]["producer"]["kind"] == "session-report"
    assert {k: v for k, v in snapshot(task).items() if k != evidence.FILENAME} == before
    (scratch / "check.log").unlink()
    before_validate = snapshot(workspace)
    assert not evidence.validate_payload(saved, workspace, task, sources, stored=True)
    assert snapshot(workspace) == before_validate
    # A new session may reference valid task/source-bound receipt files; no session lease.
    (scratch / "check.log").write_text("Actual command result retained for session interpretation.\n")
    update = deepcopy(payload)
    update["revision"] = 2
    update["receipts"][0]["producer"]["id"] = "session-two"
    second, _ = record(setup, update, evidence.digest(data))
    assert evidence.parse(second)["revision"] == 2


@pytest.mark.parametrize("change,category", [
    (lambda p: p.update(schemaVersion=2), "version"),
    (lambda p: p.update(schemaVersion=True), "version"),
    (lambda p: p.update(mode="active"), "mode"),
    (lambda p: p.update(task="epics/E9999-other/T0999-fixture"), "identity"),
    (lambda p: p.update(workspace="/foreign"), "identity"),
    (lambda p: p.update(sources=[]), "source"),
    (lambda p: p["sources"][0].update(repository="foreign"), "source"),
    (lambda p: p["sources"][0].update(revision="f" * 40), "source"),
    (lambda p: p["sources"][0].update(dirty=True), "source"),
    (lambda p: p["receipts"][0].update(task="foreign"), "identity"),
    (lambda p: p["receipts"][0].update(revision="f" * 40), "source"),
    (lambda p: p["receipts"][0]["producer"].update(kind="helper-observed"), "provenance"),
    (lambda p: p["receipts"][0].update(observedAt="unknown"), "timestamp"),
    (lambda p: p["receipts"][0].update(observedAt="2999-01-01T00:00:00Z"), "timestamp"),
    (lambda p: p["receipts"][0].update(summary=""), "schema"),
    (lambda p: p["receipts"][0]["reference"].update(path="../secret"), "path"),
    (lambda p: p["receipts"][0]["reference"].update(path="https://example.invalid/proof"), "path"),
    (lambda p: p["receipts"][0]["reference"].update(path="/etc/passwd"), "path"),
    (lambda p: p["receipts"][0]["reference"].update(sha256="a" * 64), "receipt"),
    (lambda p: p["declarations"][0].update(receipts=[]), "receipt"),
    (lambda p: p["declarations"][0].update(receipts=["absent"]), "receipt"),
    (lambda p: p["declarations"][0].update(result="not-applicable"), "applicability"),
    (lambda p: p["declarations"][1].update(smokeKind="visual"), "visual"),
    (lambda p: p["declarations"].append(deepcopy(p["declarations"][0])), "identity"),
    (lambda p: p["receipts"].append(deepcopy(p["receipts"][0])), "identity"),
    (lambda p: p.update(observations={}), "schema"),
])
def test_invalid_updates_preserve_all_bytes_and_generation(setup, change, category):
    workspace, _, _, _, _, payload = setup
    data, _ = record(setup)
    before = snapshot(workspace)
    update = deepcopy(payload)
    update["revision"] = 2
    change(update)
    with pytest.raises(evidence.Invalid) as caught:
        record(setup, update, evidence.digest(data))
    assert caught.value.diagnostic["category"] == category
    assert snapshot(workspace) == before


def test_conflicts_identity_revision_and_lock_preserve_bytes(setup):
    workspace, task, _, _, _, payload = setup
    data, _ = record(setup)
    before = snapshot(workspace)
    for token, revision, identity in [("absent", 2, "task-evidence"), ("0" * 64, 2, "task-evidence"),
                                      (evidence.digest(data), 1, "task-evidence"), (evidence.digest(data), 2, "foreign")]:
        update = {**payload, "revision": revision, "declarationId": identity}
        with pytest.raises(evidence.Invalid, match="conflict"):
            record(setup, update, token)
        assert snapshot(workspace) == before
    with evidence.directory(task) as fd:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(evidence.Invalid, match="conflict"):
            record(setup, {**payload, "revision": 2}, evidence.digest(data))
    assert snapshot(workspace) == before


@pytest.mark.parametrize("result", ["failed", "unknown", "incomplete", "skipped"])
def test_unresolved_outcomes_can_be_recorded_but_are_not_validation_success(setup, result):
    workspace, task, _, _, sources, payload = setup
    payload["declarations"][0]["result"] = result
    data, unresolved = record(setup)
    assert unresolved[0]["category"] == result
    assert evidence.validate_payload(evidence.parse(data), workspace, task, sources, stored=True) == unresolved


def test_not_applicable_and_diagnostic_only_are_explicit(setup):
    workspace, task, _, _, sources, payload = setup
    payload["declarations"][2].update(applicability="not-applicable", result="not-applicable", receipts=[], rationale="No release artifact in this test-only fixture.")
    payload["receipts"].pop()
    payload["declarations"][0]["role"] = "diagnostic"
    data, unresolved = record(setup)
    assert [item["category"] for item in unresolved] == ["diagnostic-only"]
    assert evidence.validate_payload(evidence.parse(data), workspace, task, sources, stored=True) == unresolved


def test_contradiction_and_release_only_cannot_validate(setup):
    _, _, _, _, _, payload = setup
    contradictory = deepcopy(payload["declarations"][0])
    contradictory.update(id="failed-check", result="failed", role="diagnostic")
    payload["declarations"].append(contradictory)
    with pytest.raises(evidence.Invalid, match="contradiction"):
        record(setup)
    payload["declarations"] = payload["declarations"][2:3]
    payload["receipts"] = payload["receipts"][2:3]
    with pytest.raises(evidence.Invalid, match="missing"):
        record(setup)


def test_visual_compatibility_and_intentional_expiration(setup):
    workspace, task, scratch, _, sources, payload = setup
    image = scratch / "screenshots/proof.png"
    image.parent.mkdir()
    image.write_bytes(b"\x89PNG\r\n\x1a\nfixture-image")
    smoke = {"task": payload["task"], "scenario": "Fixture scenario", "screenshot": str(image.relative_to(workspace)),
             "capture": "passed", "inspection": "passed", "analysis": "Inspected expected scenario and adjacent controls.",
             "sourceRevision": sources["repo"]["revision"], "sourceDirty": False,
             "sha256": evidence.digest(image.read_bytes()), "bytes": image.stat().st_size,
             "inspectedAt": payload["receipts"][1]["observedAt"], "temporary": True}
    payload["declarations"][1]["smokeKind"] = "visual"
    payload["receipts"][1].update(reference={"root": "scratch", "path": "screenshots/proof.png", "sha256": smoke["sha256"]}, localSmoke=smoke)
    data, unresolved = record(setup)
    assert not unresolved
    image.unlink()
    assert not evidence.validate_payload(evidence.parse(data), workspace, task, sources, stored=True)
    # New records cannot invent observations for already absent original artifacts.
    before = snapshot(workspace)
    with pytest.raises(FileNotFoundError):
        record(setup, {**payload, "revision": 2}, evidence.digest(data))
    assert snapshot(workspace) == before


@pytest.mark.parametrize("target", ["receipt", "receipt-parent", "draft", "task", "input"])
def test_symlinks_never_read_or_overwritten(setup, tmp_path, target):
    workspace, task, scratch, source, sources, payload = setup
    foreign = tmp_path / "foreign"
    foreign.write_text("foreign bytes")
    if target == "receipt":
        (scratch / "check.log").unlink()
        (scratch / "check.log").symlink_to(foreign)
    elif target == "receipt-parent":
        (scratch / "link").symlink_to(tmp_path, target_is_directory=True)
        payload["receipts"][0]["reference"]["path"] = "link/foreign"
    elif target == "draft":
        (task / evidence.FILENAME).symlink_to(foreign)
    elif target == "task":
        moved = task.with_name("T0999-real")
        task.rename(moved)
        task.symlink_to(moved, target_is_directory=True)
    else:
        (scratch / "candidate.json").symlink_to(foreign)
        with pytest.raises(OSError):
            evidence.confined_bytes(workspace, str((scratch / "candidate.json").relative_to(workspace)))
        return
    before = snapshot(workspace)
    with pytest.raises((OSError, ValueError)):
        record(setup)
    assert snapshot(workspace) == before
    assert foreign.read_text() == "foreign bytes"


@pytest.mark.usefixtures("real_source")
def test_dirty_qualification_and_actual_head_binding(setup):
    workspace, task, _, source, _, payload = setup
    (source / "dirty.txt").write_text("Changed input")
    sources = evidence.source_snapshots(["repo=" + str(source)])
    with pytest.raises(evidence.Invalid, match="source"):
        evidence.validate_payload(payload, workspace, task, sources)
    payload["sources"][0].update(**sources["repo"])
    with pytest.raises(evidence.Invalid, match="qualification"):
        evidence.validate_payload(payload, workspace, task, sources)
    payload["sources"][0]["qualification"] = "Includes reviewed dirty.txt; no clean-HEAD claim."
    assert not evidence.validate_payload(payload, workspace, task, sources)
    git(source, "add", "dirty.txt")
    git(source, "commit", "-qm", "new revision")
    with pytest.raises(evidence.Invalid, match="source"):
        evidence.validate_payload(payload, workspace, task, evidence.source_snapshots(["repo=" + str(source)]))


@pytest.mark.parametrize("raw", [b'{"a":1,"a":2}', b'{bad', b'{"a":NaN}', b'\xff'])
def test_invalid_json_is_actionable(raw):
    with pytest.raises(evidence.Invalid):
        evidence.parse(raw)


def test_explanatory_prose_never_classifies_outcomes(setup):
    workspace, task, _, _, sources, payload = setup
    for declaration in payload["declarations"]:
        declaration["rationale"] = "Hypothetical: failed checks; direct protected push; no smoke passed."
    data, unresolved = record(setup)
    assert not unresolved
    assert not evidence.validate_payload(evidence.parse(data), workspace, task, sources, stored=True)


@pytest.mark.usefixtures("real_source")
@pytest.mark.parametrize("copied", [False, True])
def test_real_cli_record_validate_and_refusals(setup, tmp_path, copied):
    workspace, task, scratch, source, _, payload = setup
    package = PACKAGE
    if copied:
        package = tmp_path / "installed-package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    def invoke(*args):
        return subprocess.run([sys.executable, str(PACKAGE / "tests/fixtures/fixture_git_cli.py"),
                               str(package), "--workspace", str(workspace), "terminal-evidence", *args], capture_output=True, text=True)
    capabilities = invoke("capabilities")
    assert capabilities.returncode == 0, capabilities.stderr
    assert json.loads(capabilities.stdout) == evidence.CAPABILITIES
    args = [str(task), "--source", "repo=" + str(source)]
    absent = invoke("validate", *args)
    assert absent.returncode == 1 and json.loads(absent.stdout)["status"] == "invalid"
    candidate = scratch / "candidate.json"
    candidate.write_text(json.dumps(payload))
    record_args = [*args, "--input", str(candidate.relative_to(workspace)), "--expect", "absent"]
    accepted = invoke("record", *record_args)
    assert accepted.returncode == 0, accepted.stdout + accepted.stderr
    report = json.loads(accepted.stdout)
    assert report["status"] == "recorded" and report["readiness"] is False
    before = snapshot(workspace)
    checked = invoke("validate", *args)
    assert checked.returncode == 0, checked.stdout + checked.stderr
    assert json.loads(checked.stdout)["status"] == "valid"
    assert snapshot(workspace) == before
    rejected = invoke("record", *record_args)
    assert rejected.returncode == 1 and json.loads(rejected.stdout)["diagnostics"][0]["category"] == "conflict"
    assert snapshot(workspace) == before
    # Non-passing semantic report is persisted truthfully, never boolean success on validate.
    payload["revision"] = 2
    payload["declarations"][0]["result"] = "unknown"
    candidate.write_text(json.dumps(payload))
    accepted = invoke("record", *record_args[:-1], report["sha256"])
    assert accepted.returncode == 0, accepted.stdout + accepted.stderr
    assert invoke("validate", *args).returncode == 2


@pytest.mark.parametrize("damage", ["missing", "oversized", "binary", "empty", "directory"])
def test_bad_receipt_bytes_preserve_existing_state(setup, damage):
    workspace, _, scratch, _, _, payload = setup
    proof = scratch / "check.log"
    if damage == "missing":
        proof.unlink()
    elif damage == "directory":
        proof.unlink()
        proof.mkdir()
    else:
        proof.write_bytes({"oversized": b"x" * (evidence.MAX_RECEIPT + 1), "binary": b"\xff\x00", "empty": b""}[damage])
        payload["receipts"][0]["reference"]["sha256"] = evidence.digest(proof.read_bytes())
    before = snapshot(workspace)
    with pytest.raises((OSError, evidence.Invalid)):
        record(setup)
    assert snapshot(workspace) == before


@pytest.mark.parametrize("field,value", [("producer", "session-report"), ("bytes", True), ("sha256", "f" * 64)])
def test_damaged_stored_observations_refuse_read_only(setup, field, value):
    workspace, task, _, _, sources, _ = setup
    data, _ = record(setup)
    saved = evidence.parse(data)
    saved["observations"]["validation"][field] = value
    before = snapshot(workspace)
    with pytest.raises(evidence.Invalid, match="provenance"):
        evidence.validate_payload(saved, workspace, task, sources, stored=True)
    assert snapshot(workspace) == before


def test_malformed_existing_record_cannot_be_replaced(setup):
    workspace, task, _, _, _, payload = setup
    malformed = b'{bad'
    (task / evidence.FILENAME).write_bytes(malformed)
    before = snapshot(workspace)
    with pytest.raises(evidence.Invalid, match="json"):
        record(setup, {**payload, "revision": 2}, evidence.digest(malformed))
    assert snapshot(workspace) == before


def test_multiple_sources_require_independent_coverage_and_binding(setup):
    workspace, task, _, _, sources, payload = setup
    sources = {**sources, "second": {**sources["repo"], "name": "second"}}
    payload["sources"].append({**sources["second"], "qualification": None})
    with pytest.raises(evidence.Invalid, match="missing"):
        evidence.validate_payload(payload, workspace, task, sources)
    for item in list(payload["declarations"]):
        extra = {**item, "id": item["id"] + "-second", "source": "second",
                 "applicability": "not-applicable", "result": "not-applicable", "receipts": []}
        payload["declarations"].append(extra)
    assert not evidence.validate_payload(payload, workspace, task, sources)
    payload["declarations"][0]["source"] = "second"
    with pytest.raises(evidence.Invalid, match="source"):
        evidence.validate_payload(payload, workspace, task, sources)


def test_legacy_verifier_ignores_draft_presence_and_damage(tmp_path):
    legacy = runpy.run_path(str(Path(__file__).with_name("test_rh_kanban_terminal_state.py")))
    from test_rh_task_finalize import make_workspace
    task = make_workspace(tmp_path)
    mod = legacy["mod"]
    before = mod.verify(task / "kanban.json", task / "checklist.md", [])
    for value in ['{"schemaVersion":1,"mode":"draft"}', '{"schemaVersion":999}', '{bad']:
        (task / evidence.FILENAME).write_text(value)
        after = mod.verify(task / "kanban.json", task / "checklist.md", [])
        assert after == before
