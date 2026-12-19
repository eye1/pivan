use super::*;

#[test]
fn creator_lease_excludes_python_and_rejects_replaced_targets() {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().canonicalize().unwrap();
    let path = directory.join("owner.lock");
    let acquire = || claim(&directory);
    let lease = acquire().unwrap();
    let output = Command::new("python3")
        .args([
            "-I",
            "-S",
            "-c",
            r#"
import sys, fcntl
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from git_mutation_lock import lease_probe
path = Path(sys.argv[2])
with lease_probe(path) as (_, active):
    assert active()
with path.open('a') as legacy:
    try:
        fcntl.flock(legacy, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        pass
    else:
        raise AssertionError('legacy writer admitted')
"#,
        ])
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent"))
        .arg(&path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let old = directory.join("old");
    fs::rename(&path, &old).unwrap();
    std::os::unix::fs::symlink(&old, &path).unwrap();
    assert!(lease.verify(&path).is_err());
    assert!(acquire().is_err());
    drop(lease);
    fs::remove_file(&path).unwrap();
    fs::hard_link(&old, &path).unwrap();
    assert!(acquire().is_err());
}

#[test]
fn retained_receipt_projects_identity_without_rewriting_publication() {
    let temporary = tempfile::tempdir().unwrap();
    let workspace = temporary.path().join("workspace");
    fs::create_dir_all(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let git = |args: &[&str]| {
        let output = Command::new("git")
            .arg("-C")
            .arg(&workspace)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap().trim().to_owned()
    };
    git(&["init"]);
    git(&["config", "user.name", "Fixture"]);
    git(&["config", "user.email", "fixture@example.test"]);
    let old = "epics/E0001-example/T001-example";
    let new = "epics/E0001-example/T0001-example";
    fs::create_dir_all(workspace.join(old)).unwrap();
    fs::write(
        workspace.join(old).join("checklist.md"),
        "# Task T001 — Fixture\n",
    )
    .unwrap();
    git(&["add", "."]);
    git(&["commit", "-m", "historical publication"]);
    let commit = git(&["rev-parse", "HEAD"]);
    let channel = Channel::provision(
        &temporary.path().join("receipts"),
        &temporary.path().join("sessions"),
        &workspace,
        "guided-create-task-migration",
        None,
    )
    .unwrap()
    .unwrap();
    let receipt = Receipt {
        schema_version: 1,
        kind: "task-created".into(),
        event_id: commit.clone(),
        origin: channel.context.origin.clone(),
        workspace_root: workspace.clone(),
        task_path: old.into(),
        task_id: "T001".into(),
        commit,
        sequence: 1,
        published_at: now(),
    };
    assert_eq!(
        channel.validate(&receipt, &workspace).err(),
        Some("task-id-migration-required")
    );
    fs::rename(workspace.join(old), workspace.join(new)).unwrap();
    fs::create_dir_all(workspace.join(".pivan")).unwrap();
    fs::write(
        workspace.join(pivan_domain::task::identity::ASSOCIATIONS_FILE),
        serde_json::json!({"schemaVersion": 1, "paths": {old: new}}).to_string(),
    )
    .unwrap();
    let projected = channel.validate(&receipt, &workspace).unwrap();
    assert_eq!(projected.task_id, "T0001");
    assert_eq!(projected.task_path, new);
    assert_eq!(projected.commit, receipt.commit);
    assert_eq!(receipt.task_id, "T001");
    assert_eq!(receipt.task_path, old);
    let output = Command::new("git")
        .arg("-C")
        .arg(&workspace)
        .args([
            "cat-file",
            "-e",
            &format!("{}:{new}/checklist.md", receipt.commit),
        ])
        .output()
        .unwrap();
    assert!(!output.status.success());
}
#[test]
fn channel_is_guided_scoped_and_resumes_only_exact_registered_path() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("channels");
    assert!(
        Channel::provision(&root, temp.path(), temp.path(), "manual", None)
            .unwrap()
            .is_none()
    );
    let a = Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "guided-create-task-a",
        None,
    )
    .unwrap()
    .unwrap();
    let b = Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "guided-create-task-b",
        None,
    )
    .unwrap()
    .unwrap();
    assert_ne!(a.context.origin, b.context.origin);
    assert_eq!(
        fs::read(a.directory.join("planner-history.json")).unwrap(),
        fs::read(a.directory.join("context.json")).unwrap()
    );
    assert!(Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "resume",
        a.session_path.to_str()
    )
    .is_err());
    let session_path = a.session_path.clone();
    let origin = a.context.origin.clone();
    drop(a);
    let resumed = Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "resume",
        session_path.to_str(),
    )
    .unwrap()
    .unwrap();
    assert_eq!(origin, resumed.context.origin);
    assert!(resumed.directory.join("planner-history.json").is_file());
    assert!(Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "resume",
        Some("/foreign/session.jsonl")
    )
    .unwrap()
    .is_none());
}
#[test]
fn context_file_keeps_json_bytes_and_mode_and_cleans_failed_rename() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = tempfile::tempdir().unwrap();
    let directory = fixture.path();
    let path = directory.join("context.json");
    let context = Context {
        schema_version: 1,
        origin: "origin-fixture".into(),
        workspace_root: "/workspace".into(),
        session_path: "/sessions/guided-create-origin-fixture.jsonl".into(),
        created_at: 21,
    };
    let reader = directory.join("reader");
    fs::write(&reader, b"old context").unwrap();
    write_context_file(directory, &context).unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions(),
        fs::metadata(&reader).unwrap().permissions()
    );
    fs::remove_file(&path).unwrap();
    fs::set_permissions(&reader, fs::Permissions::from_mode(0o640)).unwrap();
    fs::hard_link(&reader, &path).unwrap();
    write_context_file(directory, &context).unwrap();
    assert_eq!(fs::read(&path).unwrap(), br#"{"schemaVersion":1,"origin":"origin-fixture","workspaceRoot":"/workspace","sessionPath":"/sessions/guided-create-origin-fixture.jsonl","createdAt":21}"#);
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o640
    );
    assert_eq!(fs::read(&reader).unwrap(), b"old context");

    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    fs::write(path.join("keep"), b"prior").unwrap();
    assert!(write_context_file(directory, &context).is_err());
    assert_eq!(fs::read(path.join("keep")).unwrap(), b"prior");
    assert_eq!(fs::read_dir(directory).unwrap().count(), 2);
}

#[test]
fn retention_preserves_history_and_counts_unreadable_origins_toward_capacity() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("channels");
    let mut old = Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "guided-create-task-old",
        None,
    )
    .unwrap()
    .unwrap();
    let history = old.session_path.clone();
    fs::write(&history, "ordinary Pi history").unwrap();
    old.context.created_at = 1;
    fs::write(
        old.directory.join("context.json"),
        serde_json::to_vec(&old.context).unwrap(),
    )
    .unwrap();
    let directory = old.directory.clone();
    drop(old);
    fs::File::open(&directory)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(UNIX_EPOCH))
        .unwrap();
    let current = Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "guided-create-task-new",
        None,
    )
    .unwrap()
    .unwrap();
    assert!(!directory.exists());
    assert_eq!(fs::read_to_string(&history).unwrap(), "ordinary Pi history");
    for i in 0..255 {
        fs::create_dir(root.join(format!("incomplete-{i}"))).unwrap();
    }
    assert!(Channel::provision(
        &root,
        temp.path(),
        temp.path(),
        "guided-create-task-full",
        None
    )
    .is_err());
    assert_eq!(fs::read_dir(root).unwrap().count(), 256);
    drop(current);
}

#[test]
fn producer_capability_distinguishes_old_tooling_without_parsing_commands() {
    let temp = tempfile::tempdir().unwrap();
    assert!(!should_attempt_receipt_channel(temp.path(), false));
    assert!(should_attempt_receipt_channel(temp.path(), true));
    fs::write(
        temp.path().join("task-created-protocol.json"),
        include_str!("../../../tools/pivan-harness/runtime/task-created-protocol.json"),
    )
    .unwrap();
    assert!(should_attempt_receipt_channel(temp.path(), false));
    fs::write(
        temp.path().join("task-created-protocol.json"),
        r#"{"schemaVersion":2,"taskCreatedReceipt":2}"#,
    )
    .unwrap();
    assert!(!should_attempt_receipt_channel(temp.path(), false));
}

#[test]
fn shared_wire_contract_decodes() {
    let receipt: Receipt = serde_json::from_str(include_str!(
        "../../../tools/pivan-harness/tests/fixtures/task-created-v1.json"
    ))
    .unwrap();
    assert_eq!(receipt.task_id, "T0002");
    assert_eq!(receipt.kind, "task-created");
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_actual_helper_resumed_channel(
    temp: &tempfile::TempDir,
    workspace: &Path,
    receipt: &pivan_domain::task_authority::Receipt,
    session_path: &Path,
    origin: &str,
) {
    let mut channel = Channel::provision(
        &temp.path().join("channels"),
        temp.path(),
        workspace,
        "resumed",
        session_path.to_str(),
    )
    .unwrap()
    .unwrap();
    assert_eq!(channel.context.origin, origin);
    let replay = channel.snapshot(workspace);
    assert_eq!(replay.acknowledged_sequence, 1);
    assert_eq!(replay.receipts[0].event_id, receipt.event_id);
    let second = Command::new("python3")
        .arg(workspace.join("scripts/agent/rh-create-task-stub.py"))
        .args([
            "epics/E9999-test-epic",
            "second",
            "--work-type",
            "test",
            "--area",
            "guided-create",
            "--title",
            "Second publication",
        ])
        .env_remove("PIVAN_TERMINAL_READINESS_CAPABILITY")
        .env("PIVAN_WORKSPACE_ROOT", workspace)
        .env("PIVAN_TASK_CREATED_CHANNEL", &channel.directory)
        .env_remove("PIVAN_HARNESS_RUNTIME_ROOT")
        .env_remove("PIVAN_HARNESS_PYTHON")
        .current_dir(workspace)
        .output()
        .unwrap();
    assert!(
        second.status.success(),
        "{}",
        String::from_utf8_lossy(&second.stderr)
    );
    let snapshot = channel.snapshot(workspace);
    assert_eq!(snapshot.receipts.len(), 2);
    assert_eq!(snapshot.receipts[1].task_id, "T0002");
    channel.acknowledge(&snapshot.receipts[1].event_id).unwrap();
    assert_eq!(channel.snapshot(workspace).receipts.len(), 1);
    assert_eq!(channel.acknowledged_sequence, 2);
    #[cfg(unix)]
    {
        let outside = temp.path().join("outside");
        fs::create_dir(&outside).unwrap();
        std::os::unix::fs::symlink(
            &outside,
            workspace.join("epics/E9999-test-epic/T0999-symlink"),
        )
        .unwrap();
        let mut escaped = receipt.clone();
        escaped.task_id = "T0999".into();
        escaped.task_path = "epics/E9999-test-epic/T0999-symlink".into();
        assert_eq!(
            channel.validate(&escaped, workspace).map(|_| ()),
            Err("outside-workspace")
        );
    }
    assert!(channel.is_live_planner());
    assert!(channel.directory.join("planner-history.json").is_file());
    channel.invalidate().unwrap();
    assert!(!channel.directory.join("planner-history.json").exists());
    assert!(!channel.is_live_planner());
    assert!(channel.snapshot(workspace).receipts.is_empty());
}

#[cfg(test)]
fn check_actual_helper_first_snapshot_and_acknowledge(
    channel: &mut Channel,
    workspace: &Path,
) -> (
    pivan_domain::task_authority::Receipt,
    std::path::PathBuf,
    String,
) {
    let snapshot = channel.snapshot(workspace);
    assert!(
        snapshot.diagnostics.is_empty(),
        "{:?}",
        snapshot.diagnostics
    );
    assert_eq!(snapshot.receipts.len(), 1);
    let receipt = snapshot.receipts.into_iter().next().unwrap();
    assert_eq!(receipt.task_id, "T0001");
    let task = workspace.join(&receipt.task_path);
    for name in ["terminal-evidence.json", "terminal-readiness.json", ".lock"] {
        assert!(!task.join(name).exists(), "Publication created {name}");
    }
    let metadata = pivan_domain::task::metadata::parse_kanban_metadata(
        &fs::read_to_string(task.join("kanban.json")).unwrap(),
    );
    assert!(metadata.read_warnings.is_empty());
    assert_eq!(
        metadata.created_with_pivan_version.as_deref(),
        Some("2.7.0-native-fixture")
    );
    assert!(metadata.first_implementation_pivan_version.is_none());
    assert!(metadata.scheduler.is_none());
    assert!(metadata.owner_session.is_none());
    assert_eq!(
        channel.snapshot(workspace).receipts[0].event_id,
        receipt.event_id
    );
    let mut foreign = receipt.clone();
    foreign.origin = "foreign".into();
    assert_eq!(
        channel.validate(&foreign, workspace).map(|_| ()),
        Err("invalid-origin")
    );
    let mut traversal = receipt.clone();
    traversal.task_path = "epics/../T0001-created".into();
    assert_eq!(
        channel.validate(&traversal, workspace).map(|_| ()),
        Err("invalid-task-path")
    );
    assert!(channel.acknowledge("unknown-event").is_err());
    assert!(channel
        .acknowledge_current(workspace, "foreign", &receipt.event_id)
        .is_err());
    channel
        .acknowledge_current(workspace, &receipt.origin, &receipt.event_id)
        .unwrap();
    assert_eq!(channel.snapshot(workspace).acknowledged_sequence, 1);
    let session_path = channel.session_path.clone();
    let origin = channel.context.origin.clone();
    (receipt, session_path, origin)
}

#[test]
fn actual_helper_publication_reconciles_and_replays() {
    let temp = tempfile::tempdir().unwrap();
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let prepare = Command::new("python3").args(["-c", "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from test_rh_create_task_stub import init_repo_with_remote; init_repo_with_remote(Path(sys.argv[2]))"])
            .arg(repo.join("tools/pivan-harness/tests/agent")).arg(temp.path()).output().unwrap();
    assert!(
        prepare.status.success(),
        "{}",
        String::from_utf8_lossy(&prepare.stderr)
    );
    let workspace = temp.path().join("ws").canonicalize().unwrap();
    let mut channel = Channel::provision(
        &temp.path().join("channels"),
        temp.path(),
        &workspace,
        "guided-create-task-real",
        None,
    )
    .unwrap()
    .unwrap();
    let (hints, events) = std::sync::mpsc::channel();
    channel
        .attach_notifications(move |available| {
            let _sink_stopped_receiving = hints.send(available);
        })
        .unwrap();
    let result = Command::new("python3")
        .arg(workspace.join("scripts/agent/rh-create-task-stub.py"))
        .args([
            "epics/E9999-test-epic",
            "created",
            "--work-type",
            "test",
            "--area",
            "guided-create",
            "--title",
            "Actual helper publication",
        ])
        .env("PIVAN_HARNESS_VERSION", "2.7.0-native-fixture")
        .env(
            "PIVAN_TERMINAL_READINESS_CAPABILITY",
            "{obsolete malformed report capability",
        )
        .env("PIVAN_WORKSPACE_ROOT", &workspace)
        .env("PIVAN_TASK_CREATED_CHANNEL", &channel.directory)
        .env_remove("PIVAN_HARNESS_RUNTIME_ROOT")
        .env_remove("PIVAN_HARNESS_PYTHON")
        .current_dir(&workspace)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(
        events
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap(),
        "actual helper rename must notify"
    );
    let (receipt, session_path, origin) =
        check_actual_helper_first_snapshot_and_acknowledge(&mut channel, &workspace);
    drop(channel);
    check_actual_helper_resumed_channel(&temp, &workspace, &receipt, &session_path, &origin);
}

#[test]
fn invalid_and_oversized_receipts_fail_closed() {
    let temp = tempfile::tempdir().unwrap();
    let mut channel = Channel::provision(
        &temp.path().join("channels"),
        temp.path(),
        temp.path(),
        "guided-create-task-a",
        None,
    )
    .unwrap()
    .unwrap();
    fs::write(channel.directory.join("receipt-1.json"), "{}").unwrap();
    fs::write(channel.directory.join("receipt-2.json"), vec![b'x'; 16385]).unwrap();
    let snapshot = channel.snapshot(&temp.path().canonicalize().unwrap());
    assert!(snapshot.receipts.is_empty());
    assert_eq!(snapshot.diagnostics.len(), 2);
    for _ in 0..30 {
        channel.snapshot(&temp.path().canonicalize().unwrap());
    }
    let exhausted = channel.snapshot(&temp.path().canonicalize().unwrap());
    assert!(exhausted
        .diagnostics
        .iter()
        .all(|d| d.contains("recovery-exhausted")));
}
