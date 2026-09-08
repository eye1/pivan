"""Migration tests use disposable feature repositories, never the live workspace."""

import json
import subprocess
from pathlib import Path

import pytest

import task_id_migration as migration
from task_ids import normalize_selector, require_task_id


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace with spaces"
    root.mkdir()
    subprocess.run(["git", "init", str(root)], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(root), "symbolic-ref", "HEAD", "refs/heads/migration-fixture"], check=True)
    subprocess.run(["git", "-C", str(root), "config", "user.email", "fixture@example.test"], check=True)
    subprocess.run(["git", "-C", str(root), "config", "user.name", "Fixture"], check=True)
    epic = root / "epics/E0001-example"
    task = epic / "T001-example"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("# Task T001 — Example\n## Status: ✅ Done\n**Progress:** 100%\n")
    (task / "kanban.json").write_text(json.dumps({
        "scheduler": {"taskPath": str(task), "piSessionPath": "/immutable/T001-session.jsonl"},
        "repositories": [{"featureBranch": "T001-example"}],
    }))
    (epic / "INDEX.md").write_text("| T001 | [example](T001-example/checklist.md) | 100% | ✅ Done |\n")
    (root / "README.md").write_text("[task](epics/E0001-example/T001-example/checklist.md)\n")
    (root / "AGENTS.md").write_text("# Fixture workspace\n")
    subprocess.run(["git", "-C", str(root), "add", "."], check=True)
    subprocess.run(["git", "-C", str(root), "commit", "-m", "fixture"], check=True, capture_output=True)
    return root


def snapshot(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*") if p.is_file() and ".git" not in p.parts}


def test_unchanged_opaque_payload_is_not_duplicated_and_journal_is_small(workspace, tmp_path):
    binary = workspace / "fixture.png"
    binary.write_bytes(b"x" * 1_000_000)
    manifest = migration.create_plan(workspace)
    entry = next(item for item in manifest["files"] if item["path"] == "fixture.png")
    assert entry["before"] is None and entry["after"] is None
    assert len(json.dumps(manifest)) < 30_000
    backup = tmp_path / "backup.json"
    migration.apply(workspace, backup, manifest, writers_paused=True)
    journal = backup.with_name(backup.name + ".journal.jsonl")
    assert journal.stat().st_size < 4_000
    assert json.loads(journal.read_text().splitlines()[-1]) == {"state": "applied"}
    migration.recover(workspace, backup, manifest, writers_paused=True)
    assert binary.read_bytes() == b"x" * 1_000_000


def test_publication_receipt_export_keeps_original_path_and_commit(workspace, tmp_path):
    receipt = {"schemaVersion": 1, "type": "task-created", "eventId": "original-T001", "origin": "fixture", "workspaceRoot": str(workspace), "taskPath": "epics/E0001-example/T001-example", "taskId": "T001", "commit": "a" * 40, "sequence": 1, "publishedAt": 1}
    file = workspace / "receipt.json"
    file.write_text(json.dumps(receipt))
    original = file.read_bytes()
    manifest = migration.create_plan(workspace)
    assert manifest["unresolved"] == []
    migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    assert file.read_bytes() == original
    assert json.loads(file.read_text())["taskPath"].endswith("T001-example")


def test_same_number_across_epics_and_self_rename_preserve_identity(workspace, tmp_path):
    epic = workspace / "epics/E0002-second"
    for name in ("T001-second", "T888-migration"):
        task = epic / name
        task.mkdir(parents=True)
        (task / "checklist.md").write_text(f"# Task {name.split('-')[0]} — Fixture\n## Status: ✅ Done\n")
        (task / "plan.md").write_text("Dependency: E0002/T001\n")
    (epic / "INDEX.md").write_text("| T001 | fixture |\n| T888 | migration |\n")
    before = snapshot(workspace)
    manifest = migration.create_plan(workspace)
    assert len(manifest["tasks"]) == 3
    migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    assert (epic / "T0001-second/checklist.md").exists()
    assert (epic / "T0888-migration/plan.md").read_text() == "Dependency: E0002/T0001\n"
    assert "✅ Done" in (epic / "T0888-migration/checklist.md").read_text()
    migration.recover(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    assert snapshot(workspace) == before


def test_association_parent_symlink_and_active_git_operation_refuse_plan(workspace):
    target = workspace / "other-data"
    target.mkdir()
    link = workspace / ".pivan"
    link.symlink_to(target, target_is_directory=True)
    with pytest.raises(migration.MigrationError, match="symlink"):
        migration.create_plan(workspace)
    link.unlink()
    marker = workspace / migration.git(workspace, "rev-parse", "--git-path", "MERGE_HEAD").strip()
    marker.write_text("a" * 40 + "\n")
    with pytest.raises(migration.MigrationError, match="active Git operation"):
        migration.create_plan(workspace)


def test_task_like_workspace_ancestors_are_not_migration_targets(workspace):
    root = Path("/tmp/epics/E0002-outer/T002-container/workspace")
    mapper = migration.ReferenceMapper(root, migration.inventory(workspace))
    before = str(root) + "/epics/E0001-example/T001-example/plan.md"
    after = mapper.text(before, "epics/E0001-example/T001-example/plan.md")
    assert after == str(root) + "/epics/E0001-example/T0001-example/plan.md"
    assert mapper.text(str(root), "README.md") == str(root)
    assert mapper.unresolved == []


def test_canonical_cli_writer_ignores_task_like_workspace_ancestors(workspace, tmp_path):
    import sys
    manifest = migration.create_plan(workspace)
    migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    nested = tmp_path / "epics/E0002-outside/T002-parent/workspace"
    nested.parent.mkdir(parents=True)
    workspace.rename(nested)
    lock = nested / "epics/E0001-example/T0001-example/.lock"
    cli = Path(__file__).resolve().parents[4] / "tools/pivan-harness/cli.py"
    result = subprocess.run([sys.executable, str(cli), "--workspace", str(nested), "lock", str(lock)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert lock.is_file()


def test_opaque_correlation_ids_survive_task_identity_projection(workspace):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    request = "E0001-T001-example-feature-abc123"
    payload = {
        "taskId": "T001",
        "remoteCi": {
            "activeRequests": [{"requestId": request, "taskId": "T001"}],
            "runHistory": [{"requestIds": [request], "taskId": "T001"}],
        },
        "eventId": "event-T001-original",
        "eventIds": ["event-T001-original"],
        "origin": "origin-T001-original",
        "sessionId": "session-T001-original",
        "channelId": "channel-T001-original",
    }
    projected = mapper.json_value(payload, "epics/E0001-example/T001-example/kanban.json")
    assert projected["taskId"] == "T0001"
    assert projected["remoteCi"]["activeRequests"] == [{"requestId": request, "taskId": "T0001"}]
    assert projected["remoteCi"]["runHistory"] == [{"requestIds": [request], "taskId": "T0001"}]
    for key in ("eventId", "eventIds", "origin", "sessionId", "channelId"):
        assert projected[key] == payload[key]
    assert mapper.unresolved == []


def test_archived_execution_evidence_is_not_a_canonical_task_field(workspace, tmp_path):
    file = workspace / "epics/E0001-example/T001-example/kanban.json"
    payload = json.loads(file.read_text())
    archive = [{"field": "prTaskLink", "value": "/former/workspace/epics/E0001-example/T001-example/v1/checklist.md", "reason": "Original association was not uniquely derivable"}]
    payload.update({"taskId": "T001", "historicalExecutionEvidence": archive})
    file.write_text(json.dumps(payload))
    before = file.read_bytes()
    manifest = migration.create_plan(workspace)
    assert manifest["unresolved"] == []
    backup = tmp_path / "archive-backup.json"
    migration.apply(workspace, backup, manifest, writers_paused=True)
    projected = json.loads((workspace / "epics/E0001-example/T0001-example/kanban.json").read_text())
    assert projected["historicalExecutionEvidence"] == archive
    assert projected["taskId"] == "T0001"
    migration.recover(workspace, backup, manifest, writers_paused=True)
    assert file.read_bytes() == before


@pytest.mark.parametrize("archive", [None, {}, [{"field": "taskId", "value": "T001"}], [{"field": 1, "value": "T001", "reason": "test"}]])
def test_malformed_execution_archive_refuses_projection(workspace, archive):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    with pytest.raises(migration.MigrationError, match="historicalExecutionEvidence"):
        mapper.json_value({"historicalExecutionEvidence": archive}, "epics/E0001-example/T001-example/kanban.json")


@pytest.mark.parametrize("key", ["branch", "headBranch", "sourceBranch", "targetBranch", "targetRef", "baseRef", "headRef"])
def test_git_ref_fields_remain_opaque(workspace, key):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    projected = mapper.json_value({key: "T001-example", "taskId": "T001"}, "epics/E0001-example/T001-example/kanban.json")
    assert projected == {key: "T001-example", "taskId": "T0001"}
    assert mapper.unresolved == []


def test_relative_command_path_does_not_swallow_a_later_absolute_task_reference(workspace):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    prefix = "Validated scripts/check.py; log: "
    task_path = str(workspace / "epics/E0001-example/T001-example/trace.md")
    assert mapper.text(prefix + task_path, "README.md") == prefix + task_path.replace("/T001-example/", "/T0001-example/")
    assert mapper.unresolved == []
    foreign = "/former/workspace/epics/E0001-example/T001-example/trace.md"
    assert mapper.text(prefix + foreign, "README.md") == prefix + foreign
    assert mapper.unresolved == [{"path": "README.md", "reference": foreign, "reason": "foreign absolute workspace path"}]


@pytest.mark.parametrize("suffix", ["`", ",", ":", ";", ")", "]", "}", "*", "!", "–", "—", "."])
def test_qualified_reference_punctuation_keeps_its_epic_boundary(workspace, suffix):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    assert mapper.text("E0001/T001" + suffix, "README.md") == "E0001/T0001" + suffix
    assert mapper.unresolved == []
    foreign = "E0099/T001" + suffix
    # A numeric match in the file's own epic must not repair a foreign identity.
    assert mapper.text(foreign, "epics/E0001-example/T001-example/plan.md") == foreign
    assert mapper.unresolved == [{"path": "epics/E0001-example/T001-example/plan.md", "reference": "E0099/T001", "reason": "unknown epic-qualified task"}]


@pytest.mark.parametrize("artifact", [".github/pr-assets/T001/image.png", "release-notes/unreleased/T001-changed.md", "T001-screenshot.png", "reports/T001-summary.json", "/external/T999-orphan.log"])
def test_recorded_artifact_locators_and_basenames_are_not_task_ids(workspace, artifact):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    assert mapper.text("Task T001; evidence " + artifact, "epics/E0001-example/T001-example/trace.md") == "Task T0001; evidence " + artifact
    assert mapper.unresolved == []


def test_task_ancestor_moves_without_renaming_nested_repository_artifact(workspace):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    before = str(workspace / "epics/E0001-example/T001-example/tmp/source/.github/pr-assets/T001/image.png")
    after = str(workspace / "epics/E0001-example/T0001-example/tmp/source/.github/pr-assets/T001/image.png")
    assert mapper.text(before, "README.md") == after
    assert mapper.unresolved == []


def test_recorded_opaque_ids_are_preserved_in_other_files(workspace, tmp_path):
    file = workspace / "epics/E0001-example/T001-example/kanban.json"
    payload = json.loads(file.read_text())
    branch = "task/T001-example"
    request = "E0001-T001-repository-feature-abc123"
    payload["repositories"][0]["featureBranch"] = branch
    payload["remoteCi"] = {"activeRequests": [{"requestId": request, "taskId": "T001"}]}
    file.write_text(json.dumps(payload))
    trace = file.with_name("trace.md")
    trace.write_text(f"Task T001; branch {branch}; request {request}\n")
    before = snapshot(workspace)
    manifest = migration.create_plan(workspace)
    assert snapshot(workspace) == before
    assert manifest["unresolved"] == []
    backup = tmp_path / "identifiers-backup.json"
    migration.apply(workspace, backup, manifest, writers_paused=True)
    moved = workspace / "epics/E0001-example/T0001-example/trace.md"
    assert moved.read_text() == f"Task T0001; branch {branch}; request {request}\n"
    migration.recover(workspace, backup, manifest, writers_paused=True)
    assert snapshot(workspace) == before


def test_opaque_task_name_collision_does_not_hide_canonical_references(workspace):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace), identifiers={"T001", "T001-example", "E0001/T001", "T999"})
    payload = {"branch": "T001", "taskId": "T001", "taskLink": "E0001/T001"}
    assert mapper.json_value(payload, "epics/E0001-example/T001-example/kanban.json") == {"branch": "T001", "taskId": "T0001", "taskLink": "E0001/T0001"}
    assert mapper.text("T999", "README.md") == "T999"
    assert mapper.unresolved[-1]["reference"] == "T999"


def test_json_owner_preimage_is_the_same_input_used_for_the_manifest(workspace, monkeypatch, tmp_path):
    file = workspace / "epics/E0001-example/T001-example/kanban.json"
    collect = migration.recorded_identifiers
    changed = False
    def mutate_after_read(value, key=""):
        nonlocal changed
        if not changed:
            changed = True
            file.write_text(json.dumps({"taskId": "T001", "notes": "changed during planning"}))
        return collect(value, key)
    monkeypatch.setattr(migration, "recorded_identifiers", mutate_after_read)
    manifest = migration.create_plan(workspace)
    with pytest.raises(migration.MigrationError, match="changed"):
        migration.apply(workspace, tmp_path / "changed-backup.json", manifest, writers_paused=True)
    assert file.is_file()


@pytest.mark.parametrize("location", ["index", "checklist", "nested-json", "broken-epic"])
def test_inventory_refuses_symlinked_inputs_before_reading_them(workspace, tmp_path, location):
    outside = tmp_path / "outside-inputs"
    outside.mkdir()
    (outside / "metadata.json").write_text('{"requestId":"external-T001"}')
    if location == "nested-json":
        inputs = workspace / "inputs"
        inputs.mkdir()
        (inputs / "metadata.json").write_text("{}")
        subprocess.run(["git", "-C", str(workspace), "add", "inputs/metadata.json"], check=True)
        (inputs / "metadata.json").unlink()
        inputs.rmdir()
        inputs.symlink_to(outside, target_is_directory=True)
    elif location == "broken-epic":
        (workspace / "epics/E0099-broken").symlink_to(outside / "missing", target_is_directory=True)
    else:
        file = workspace / ("epics/E0001-example/INDEX.md" if location == "index" else "epics/E0001-example/T001-example/checklist.md")
        file.unlink()
        file.symlink_to(outside / "metadata.json")
    with pytest.raises(migration.MigrationError, match="symlink"):
        migration.create_plan(workspace)


def test_recorded_branch_locator_survives_without_current_metadata(workspace):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    text = "Task T001; fast-forwarded `task/T001-old-branch` to origin/main."
    assert mapper.text(text, "epics/E0001-example/T001-example/trace.md") == "Task T0001; fast-forwarded `task/T001-old-branch` to origin/main."
    assert mapper.unresolved == []


def test_opaque_registration_in_canonical_binding_requires_repair(workspace):
    identifier = "E0001-T001-repository-feature-abc123"
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace), identifiers={identifier})
    value = "registered: " + identifier
    assert mapper.text(value, "epics/E0001-example/T001-example/kanban.json", key="taskLink") == value
    assert mapper.unresolved == [{"path": "epics/E0001-example/T001-example/kanban.json", "reference": value, "reason": "opaque identifier in canonical task binding"}]


def test_overlapping_recorded_identifiers_remain_unchanged(workspace):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace), identifiers={"alpha-T001-shared", "shared-T001-tail"})
    assert mapper.text("alpha-T001-shared-T001-tail; Task T001", "epics/E0001-example/T001-example/trace.md") == "alpha-T001-shared-T001-tail; Task T0001"
    assert mapper.unresolved == []


def test_local_file_locator_is_not_frozen_by_an_opaque_label_collision(workspace):
    old = str(workspace / "epics/E0001-example/T001-example/plan.md")
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace), identifiers={old})
    assert mapper.text(old, "README.md") == str(workspace / "epics/E0001-example/T0001-example/plan.md")
    assert mapper.unresolved == []


def test_legacy_repository_worktree_locator_is_not_a_task_directory(workspace):
    mapper = migration.ReferenceMapper(workspace, migration.inventory(workspace))
    text = "Task T001; retained repos/_worktrees/staffera/T001-old-worktree"
    assert mapper.text(text, "epics/E0001-example/T001-example/trace.md") == "Task T0001; retained repos/_worktrees/staffera/T001-old-worktree"
    assert mapper.unresolved == []


@pytest.mark.parametrize("location", ["repos/_worktrees/pivan/T888-fixture/selected", ".github/pr-assets/T888/selected", "task/T888-fixture/selected", "T888-snapshot.json/selected"])
def test_retained_locator_ancestors_do_not_mask_the_selected_workspace(workspace, tmp_path, location):
    nested = tmp_path / location
    nested.parent.mkdir(parents=True)
    workspace.rename(nested)
    mapper = migration.ReferenceMapper(nested, migration.inventory(nested), {"T888-snapshot.json"}, {"task/T888-fixture"})
    before = str(nested / "epics/E0001-example/T001-example/plan.md")
    after = str(nested / "epics/E0001-example/T0001-example/plan.md")
    assert mapper.text(before, "README.md") == after
    assert mapper.text(before, "epics/E0001-example/T001-example/kanban.json", key="taskPath") == after
    assert mapper.unresolved == []


def test_shared_cross_language_identity_fixture():
    fixture = Path(__file__).resolve().parents[1] / "fixtures/task-id-contract-v1.json"
    values = json.loads(fixture.read_text())
    for value in values["valid"]:
        assert require_task_id(value) == value
    for value in values["invalid"]:
        with pytest.raises(ValueError):
            require_task_id(value)


def test_classification_is_exact_fingerprinted_and_recoverable(workspace, tmp_path):
    file = workspace / "README.md"
    file.write_text("Example task T001\n")
    rule = {"path": "README.md", "sha256": migration.digest(file.read_bytes()),
            "oldText": "Example task T001", "action": "pad", "reason": "Reviewed canonical task example"}
    manifest = migration.create_plan(workspace, classifications=[rule])
    assert manifest["unresolved"] == []
    migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    assert file.read_text() == "Example task T0001\n"
    migration.recover(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    assert file.read_text() == "Example task T001\n"
    file.write_text("Changed example task T001\n")
    with pytest.raises(migration.MigrationError, match="Stale"):
        migration.create_plan(workspace, classifications=[rule])


def test_classification_cannot_blanket_skip_markdown_or_override_ids(workspace):
    file = workspace / "README.md"
    with pytest.raises(migration.MigrationError, match="Whole-file"):
        migration.create_plan(workspace, classifications=[{"path": "README.md", "sha256": migration.digest(file.read_bytes()), "action": "preserve-file", "reason": "too broad"}])
    file = workspace / "epics/E0001-example/T001-example/kanban.json"
    with pytest.raises(migration.MigrationError, match="narrative"):
        migration.create_plan(workspace, classifications=[{"path": str(file.relative_to(workspace)), "sha256": migration.digest(file.read_bytes()), "jsonKey": "taskId", "oldText": "T001", "action": "preserve", "reason": "not allowed"}])


def test_artifact_filenames_and_foreign_epic_names_are_preserved(workspace):
    task = workspace / "epics/E0001-example/T001-example"
    (task / "T001-shot.png").write_bytes(b"opaque fixture without textual task references")
    (task / "plan.md").write_text("[image](T001-shot.png)\nForeign: E0001-other/T001\n")
    manifest = migration.create_plan(workspace)
    entry = next(entry for entry in manifest["files"] if entry["path"].endswith("/plan.md"))
    import base64
    after = base64.b64decode(entry["after"]).decode() if entry["after"] is not None else (task / "plan.md").read_text()
    assert "[image](T001-shot.png)" in after
    assert "E0001-other/T001" in after
    assert any(item["reason"] == "unknown epic-qualified task" for item in manifest["unresolved"])


@pytest.mark.parametrize("name", ["T002-old", "T0000-zero", "T10000-overflow", "T０００２-unicode", "t0002-lowercase", "T0002\n-newline"])
def test_installed_entrypoint_refuses_explicit_legacy_paths_before_lock_mutation(workspace, tmp_path, name):
    import sys
    manifest = migration.create_plan(workspace)
    migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    target = workspace / "epics/E0001-example" / name
    cli = Path(__file__).resolve().parents[4] / "tools/pivan-harness/cli.py"
    result = subprocess.run([sys.executable, str(cli), "--workspace", str(workspace), "lock", str(target / ".lock")], capture_output=True, text=True)
    assert result.returncode == 1
    assert "migration required" in result.stderr
    assert not target.exists()


def test_standalone_cli_fixture_smoke(workspace, tmp_path):
    import sys
    script = Path(__file__).resolve().parents[4] / "tools/pivan-harness/runtime/agent/rh-migrate-task-ids.py"
    manifest = tmp_path / "cli-backup.json"
    command = [sys.executable, str(script), "--workspace-root", str(workspace), "--manifest", str(manifest)]
    before = snapshot(workspace)
    for flags, state in [([], "planned"), (["--apply", "--writers-paused"], "applied"), (["--recover", "--writers-paused"], "recovered")]:
        result = subprocess.run(command + flags, capture_output=True, text=True)
        assert result.returncode == 0, result.stderr
        assert f"state={state}" in result.stdout
    assert snapshot(workspace) == before


def test_dry_run_purity_and_apply_recovery(workspace, tmp_path):
    before = snapshot(workspace)
    manifest = migration.create_plan(workspace)
    assert snapshot(workspace) == before
    assert manifest["unresolved"] == []
    path = tmp_path / "backup.json"
    migration.save_manifest(path, manifest)
    migration.apply(workspace, path, manifest, writers_paused=True)
    assert manifest["state"] == "applied"
    task = workspace / "epics/E0001-example/T0001-example"
    assert task.is_dir()
    assert not (task.parent / "T001-example").exists()
    data = json.loads((task / "kanban.json").read_text())
    assert data["scheduler"]["taskPath"] == str(task)
    assert data["scheduler"]["piSessionPath"] == "/immutable/T001-session.jsonl"
    assert data["repositories"][0]["featureBranch"] == "T001-example"
    assert "✅ Done" in (task / "checklist.md").read_text()
    migration.apply(workspace, path, manifest, writers_paused=True)
    migration.recover(workspace, path, manifest, writers_paused=True)
    assert snapshot(workspace) == before
    migration.recover(workspace, path, manifest, writers_paused=True)


def test_changed_input_and_writer_gates(workspace, tmp_path):
    manifest = migration.create_plan(workspace)
    path = tmp_path / "backup.json"
    with pytest.raises(migration.MigrationError, match="Offline cutover"):
        migration.apply(workspace, path, manifest, writers_paused=False)
    lock = workspace / "epics/E0001-example/T001-example/.lock"
    lock.write_text("{}")
    with pytest.raises(migration.MigrationError, match="Active task lock"):
        migration.apply(workspace, path, manifest, writers_paused=True)
    lock.unlink()
    (workspace / "README.md").write_text("concurrent change")
    with pytest.raises(migration.MigrationError, match="Preflight file changed"):
        migration.apply(workspace, path, manifest, writers_paused=True)
    assert manifest["state"] == "planned"


def test_numeric_collision(workspace):
    (workspace / "epics/E0001-example/T0001-other").mkdir()
    with pytest.raises(migration.MigrationError, match="collision"):
        migration.inventory(workspace)


def test_external_url_preserved_and_ambiguity_refused(workspace):
    path = workspace / "README.md"
    url = "https://github.com/example/repo/blob/main/epics/E0001-example/T001-example/checklist.md"
    path.write_text(f"{url}\nUnqualified task T001\n")
    manifest = migration.create_plan(workspace)
    entry = next(e for e in manifest["files"] if e["path"] == "README.md")
    import base64
    assert entry["after"] is None  # untouched bytes are fingerprinted, not duplicated
    assert url in (workspace / entry["path"]).read_text()
    assert manifest["unresolved"]
    assert any(e["reason"] == "external URL" for e in manifest["exceptions"])


def test_manifest_escape_and_corrupted_backup_refused(workspace, tmp_path):
    manifest = migration.create_plan(workspace)
    original_path = manifest["files"][0]["path"]
    manifest["files"][0]["path"] = "../escape"
    manifest["trackedPaths"] = ["../escape" if name == original_path else name for name in manifest["trackedPaths"]]
    with pytest.raises(migration.MigrationError, match="escapes"):
        migration.validate_manifest(workspace, tmp_path / "backup.json", manifest)
    manifest = migration.create_plan(workspace)
    manifest["files"][0]["beforeHash"] = "0" * 64
    with pytest.raises(migration.MigrationError, match="fingerprint"):
        migration.validate_manifest(workspace, tmp_path / "backup.json", manifest)


def test_interrupted_apply_recovery(workspace, tmp_path, monkeypatch):
    before = snapshot(workspace)
    manifest = migration.create_plan(workspace)
    path = tmp_path / "backup.json"
    original = migration.append_journal
    calls = 0
    def fail_after_first_write(path, value):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError("injected interruption")
        original(path, value)
    monkeypatch.setattr(migration, "append_journal", fail_after_first_write)
    with pytest.raises(OSError, match="injected"):
        migration.apply(workspace, path, manifest, writers_paused=True)
    monkeypatch.setattr(migration, "append_journal", original)
    retained = json.loads(path.read_text())
    migration.recover(workspace, path, retained, writers_paused=True)
    assert snapshot(workspace) == before


def test_applied_rerun_refuses_new_file_and_missing_manifest_entry(workspace, tmp_path):
    manifest = migration.create_plan(workspace)
    migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    (workspace / "new-file.md").write_text("new content\n")
    with pytest.raises(migration.MigrationError, match="file inventory changed"):
        migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    manifest["files"].pop()
    with pytest.raises(migration.MigrationError, match="incomplete"):
        migration.validate_manifest(workspace, tmp_path / "backup.json", manifest)


def test_added_file_refuses_apply(workspace, tmp_path):
    manifest = migration.create_plan(workspace)
    (workspace / "new-reference.md").write_text("T001")
    before = snapshot(workspace)
    with pytest.raises(migration.MigrationError, match="file inventory changed"):
        migration.apply(workspace, tmp_path / "backup.json", manifest, writers_paused=True)
    assert snapshot(workspace) == before


def test_foreign_workspace_path_not_rewritten(workspace):
    path = workspace / "epics/E0001-example/T001-example/plan.md"
    foreign = "/another workspace/epics/E0001-example/T001-example/checklist.md"
    path.write_text(f"Historical workspace: `{foreign}`\n")
    manifest = migration.create_plan(workspace)
    import base64
    entry = next(e for e in manifest["files"] if e["path"].endswith("/plan.md"))
    assert entry["after"] is None
    assert foreign in (workspace / entry["path"]).read_text()
    assert any(e["reason"] == "foreign absolute workspace path" for e in manifest["unresolved"])


def test_recovery_conflict_is_pure(workspace, tmp_path):
    manifest = migration.create_plan(workspace)
    path = tmp_path / "backup.json"
    migration.apply(workspace, path, manifest, writers_paused=True)
    task = workspace / "epics/E0001-example/T0001-example"
    (task / "checklist.md").write_text("later operator edit")
    before = snapshot(workspace)
    with pytest.raises(migration.MigrationError, match="concurrent change"):
        migration.recover(workspace, path, manifest, writers_paused=True)
    assert snapshot(workspace) == before
    with pytest.raises(migration.MigrationError, match="Applied workspace changed"):
        migration.apply(workspace, path, manifest, writers_paused=True)


def test_git_metadata_manifest_path_refused(workspace, tmp_path):
    manifest = migration.create_plan(workspace)
    original_path = manifest["files"][0]["path"]
    manifest["files"][0]["path"] = ".git/config"
    manifest["trackedPaths"] = [".git/config" if name == original_path else name for name in manifest["trackedPaths"]]
    with pytest.raises(migration.MigrationError, match="content boundary"):
        migration.validate_manifest(workspace, tmp_path / "backup.json", manifest)


@pytest.mark.parametrize("value", ["T001", "T0000", "T10000", "T０００１", "T0001junk", "T0001\n"])
def test_explicit_ids_rejected(value):
    with pytest.raises(ValueError, match="migration required"):
        require_task_id(value)


@pytest.mark.parametrize("number,canonical", [("1", "T0001"), ("999", "T0999"), ("1000", "T1000"), ("9999", "T9999")])
def test_bare_selector_normalization(number, canonical):
    assert normalize_selector(number) == canonical
