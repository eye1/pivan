//! Real Git snapshot staging; no copied record supplies execution authority.
use super::*;
use crate::task_resource_fence::lifecycle;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::os::unix::fs::{symlink, MetadataExt};

fn fixture() -> (tempfile::TempDir, tempfile::TempDir, PathBuf) {
    let workspace = super::tests::init_workspace(false);
    let task = workspace.path().join("epics/E0001-demo/T0001-records");
    fs::create_dir_all(&task).unwrap();
    fs::write(task.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
    fs::write(task.join("kanban.json"), "{}").unwrap();
    fs::write(task.join("plan.md"), "original unrelated plan").unwrap();
    super::tests::git_commit_all(workspace.path(), "task baseline");
    let remote = super::tests::attach_bare_origin(workspace.path());
    (workspace, remote, task)
}

fn closed_records(task: &Path, legacy: bool) -> PathBuf {
    let directory = if legacy {
        task.to_path_buf()
    } else {
        task.join("state")
    };
    fs::create_dir_all(&directory).unwrap();
    let info = fs::metadata(task).unwrap();
    let identity = format!("{}:{}", info.dev(), info.ino());
    let checklist = "## Status: ✅ Done\n";
    fs::write(task.join("checklist.md"), checklist).unwrap();
    fs::write(
        task.join("kanban.json"),
        "{\"currentLane\":\"Done\",\"substate\":\"Complete\"}",
    )
    .unwrap();
    for (name, value) in [
        (
            "delivery-facts.json",
            json!({"version":1,"taskIdentity":identity,"repositories":{},"noSource":"text evidence"}),
        ),
        (
            "close-operation.json",
            json!({"version":1,"taskIdentity":identity,"id":"a".repeat(64),"state":"completed","checklistDigest":format!("{:x}",Sha256::digest(checklist.as_bytes()))}),
        ),
        (
            "closure.json",
            json!({"version":1,"taskIdentity":identity,"operationId":"a".repeat(64),"closure":"closed"}),
        ),
    ] {
        fs::write(directory.join(name), serde_json::to_vec(&value).unwrap()).unwrap();
    }
    directory
}

fn sync_receipt(workspace: &Path, directory: &Path) -> Result<String, String> {
    let receipt = directory
        .join("closure.json")
        .strip_prefix(workspace)
        .unwrap()
        .to_string_lossy()
        .into_owned();
    super::commit_and_push_workspace(workspace, &[receipt])
}

#[test]
fn lifecycle_sync_publishes_coherent_exact_paths_preserving_unrelated_index() {
    let _env = crate::test_support::env_guard();
    for legacy in [false, true] {
        let (workspace, _remote, task) = fixture();
        let directory = closed_records(&task, legacy);
        fs::write(task.join("plan.md"), "unrelated plan dirt").unwrap();
        fs::write(directory.join("unknown.json"), "unknown retained").unwrap();
        fs::create_dir_all(task.join("content")).unwrap();
        fs::write(task.join("content/report.md"), "unrelated report").unwrap();
        fs::write(
            workspace.path().join("authored.md"),
            "staged authored content",
        )
        .unwrap();
        run_git(workspace.path(), ["add", "authored.md"]).unwrap();
        let staged_before =
            run_git(workspace.path(), ["ls-files", "--stage", "authored.md"]).unwrap();
        sync_receipt(workspace.path(), &directory).unwrap();
        let committed = run_git(
            workspace.path(),
            ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"],
        )
        .unwrap();
        assert_eq!(committed.lines().count(), 5, "{committed}");
        for path in [
            task.join("checklist.md"),
            task.join("kanban.json"),
            directory.join("delivery-facts.json"),
            directory.join("close-operation.json"),
            directory.join("closure.json"),
        ] {
            assert!(
                committed.lines().any(|value| value
                    == path
                        .strip_prefix(workspace.path())
                        .unwrap()
                        .to_string_lossy()),
                "{committed}"
            );
        }
        assert_eq!(
            run_git(workspace.path(), ["ls-files", "--stage", "authored.md"]).unwrap(),
            staged_before
        );
        assert_eq!(
            run_git(workspace.path(), ["diff", "--cached", "--name-only"])
                .unwrap()
                .trim(),
            "authored.md"
        );
        assert_eq!(
            fs::read_to_string(directory.join("unknown.json")).unwrap(),
            "unknown retained"
        );
        assert_eq!(
            fs::read_to_string(task.join("content/report.md")).unwrap(),
            "unrelated report"
        );
        assert_eq!(
            fs::read_to_string(task.join("plan.md")).unwrap(),
            "unrelated plan dirt"
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }
}

#[test]
fn lifecycle_sync_refuses_busy_incomplete_and_changed_close_before_staging() {
    let _env = crate::test_support::env_guard();
    let (workspace, _remote, task) = fixture();
    let directory = closed_records(&task, false);
    let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    let lease = lifecycle::lease(&task).unwrap();
    assert!(sync_receipt(workspace.path(), &directory)
        .unwrap_err()
        .contains("writer busy"));
    drop(lease);
    let receipt = fs::read(directory.join("closure.json")).unwrap();
    fs::write(
        directory.join("closure.json"),
        String::from_utf8(receipt.clone())
            .unwrap()
            .replace("closed", "incomplete"),
    )
    .unwrap();
    assert!(sync_receipt(workspace.path(), &directory)
        .unwrap_err()
        .contains("Incomplete lifecycle"));
    fs::write(directory.join("closure.json"), receipt).unwrap();
    fs::write(
        task.join("checklist.md"),
        "newer conflicting operator state",
    )
    .unwrap();
    assert!(sync_receipt(workspace.path(), &directory)
        .unwrap_err()
        .contains("differs from canonical"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        original_head
    );
    assert!(
        run_git(workspace.path(), ["diff", "--cached", "--name-only"])
            .unwrap()
            .is_empty()
    );
}

#[test]
fn lifecycle_sync_refuses_mixed_migration_alias_and_foreign_identity() {
    let _env = crate::test_support::env_guard();
    let (workspace, _remote, task) = fixture();
    let directory = closed_records(&task, false);
    let receipt = fs::read(directory.join("closure.json")).unwrap();
    fs::write(task.join("closure.json"), &receipt).unwrap();
    assert!(sync_receipt(workspace.path(), &directory)
        .unwrap_err()
        .contains("Mixed lifecycle"));
    fs::remove_file(task.join("closure.json")).unwrap();
    fs::write(
        directory.join(".lifecycle-migration.json"),
        "retained journal",
    )
    .unwrap();
    assert!(sync_receipt(workspace.path(), &directory)
        .unwrap_err()
        .contains("Interrupted lifecycle"));
    fs::remove_file(directory.join(".lifecycle-migration.json")).unwrap();
    let saved = task.join("saved-receipt");
    fs::rename(directory.join("closure.json"), &saved).unwrap();
    symlink(&saved, directory.join("closure.json")).unwrap();
    assert!(sync_receipt(workspace.path(), &directory)
        .unwrap_err()
        .contains("Unsafe lifecycle"));
    fs::remove_file(directory.join("closure.json")).unwrap();
    let mut foreign: serde_json::Value = serde_json::from_slice(&receipt).unwrap();
    foreign["taskIdentity"] = json!("foreign:inode");
    fs::write(
        directory.join("closure.json"),
        serde_json::to_vec(&foreign).unwrap(),
    )
    .unwrap();
    assert!(sync_receipt(workspace.path(), &directory)
        .unwrap_err()
        .contains("identity/version"));
    assert!(
        run_git(workspace.path(), ["diff", "--cached", "--name-only"])
            .unwrap()
            .is_empty()
    );
}

#[test]
fn lifecycle_sync_normalizes_selected_root_but_refuses_redirected_task() {
    let _env = crate::test_support::env_guard();
    let (workspace, _remote, task) = fixture();
    closed_records(&task, false);
    let aliases = tempfile::tempdir().unwrap();
    let selected_root = aliases.path().join("selected-workspace");
    symlink(workspace.path(), &selected_root).unwrap();
    let receipt = "epics/E0001-demo/T0001-records/state/closure.json".to_string();
    sync_operational_state_paths_to_main(
        &selected_root,
        &selected_root,
        std::slice::from_ref(&receipt),
        "selected-root normalization",
    )
    .unwrap();
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
    let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    let retained = aliases.path().join("redirected-task");
    fs::rename(&task, &retained).unwrap();
    symlink(&retained, &task).unwrap();
    fs::write(retained.join("checklist.md"), "new external content").unwrap();
    let error = sync_operational_state_paths_to_main(
        &selected_root,
        &selected_root,
        &[receipt],
        "redirected-task refusal",
    )
    .unwrap_err();
    assert!(error.contains("Redirected lifecycle task"), "{error}");
    assert_eq!(
        head,
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap()
    );
    assert!(
        run_git(workspace.path(), ["diff", "--cached", "--name-only"])
            .unwrap()
            .is_empty()
    );
}

#[test]
fn lifecycle_directory_rejects_state_symlink_and_nested_records_do_not_select_layout() {
    let root = tempfile::tempdir().unwrap();
    let task = root.path().join("task");
    fs::create_dir(&task).unwrap();
    let saved = root.path().join("saved");
    fs::create_dir(&saved).unwrap();
    symlink(&saved, task.join("state")).unwrap();
    assert!(lifecycle::directory(&task)
        .unwrap_err()
        .contains("Unsafe lifecycle"));
    fs::remove_file(task.join("state")).unwrap();
    fs::create_dir_all(task.join("state/nested")).unwrap();
    fs::write(task.join("state/nested/closure.json"), "unknown").unwrap();
    assert_eq!(lifecycle::directory(&task).unwrap(), task.join("state"));
}
