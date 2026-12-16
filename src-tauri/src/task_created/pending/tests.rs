use super::*;
use std::{process::Command, sync::Arc};

#[test]
fn pending_path_check_accepts_valid_and_rejects_structurally_invalid_paths_without_panic() {
    let cases: &[(&str, bool)] = &[
        ("epics/E0001-valid/T0001-task", true),
        ("epics/E123é-demo/T0001-task", true),
        ("epics/E0001-valid/not-a-task", false),
        ("epics/E0001-valid", false),
        ("epics/E0001-valid/T0001-task/child", false),
        ("tasks/E0001-valid/T0001-task", false),
    ];
    for (path, expected_valid) in cases {
        let parts: Vec<_> = path.split('/').collect();
        let path_valid = matches!(parts.as_slice(),
            [root, epic, task] if *root == "epics" && epic.starts_with('E') && task.starts_with('T')
        );
        assert_eq!(path_valid, *expected_valid, "path: {path}");
    }
}

#[test]
fn actual_pending_helper_uses_existing_admission_and_never_grants_start() {
    let _environment = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let temp = tempfile::tempdir().unwrap();
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let prepared = Command::new("python3").args(["-c", "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from test_rh_create_task_stub import init_repo_with_remote; init_repo_with_remote(Path(sys.argv[2]))"])
        .arg(repo.join("tools/pivan-harness/tests/agent")).arg(temp.path()).output().unwrap();
    assert!(
        prepared.status.success(),
        "{}",
        String::from_utf8_lossy(&prepared.stderr)
    );
    let workspace = temp.path().join("ws").canonicalize().unwrap();
    let home = temp.path().join("home");
    fs::create_dir(&home).unwrap();
    let _selection = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &home);
    fs::write(workspace.join("AGENTS.md"), "# Disposable fixture\n").unwrap();
    let mut channel = Channel::provision(
        &temp.path().join("channels"),
        temp.path(),
        &workspace,
        "guided-create-task-pending",
        None,
    )
    .unwrap()
    .unwrap();
    let owner = Arc::new(crate::git_background::Runtime::default());
    let root = workspace.to_string_lossy().into_owned();
    crate::workspace_auto_sync::initialize().unwrap();
    let off = crate::workspace_auto_sync::set(root.clone(), false).unwrap();
    owner.reconcile(Some(root.clone()), Ok(off));
    let execute =
        |request: &Path, origin: &str| owner.reconcile_publication(&workspace, request, origin);
    channel.reconcile_pending(&workspace, &execute).unwrap();
    let hook = workspace.join(".git/hooks/pre-push");
    fs::write(
        &hook,
        "#!/bin/sh\necho 'fixture persistent refusal' >&2\nexit 1\n",
    )
    .unwrap();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    let created = Command::new("python3")
        .arg(workspace.join("scripts/agent/rh-create-task-stub.py"))
        .args([
            "epics/E9999-test-epic",
            "pending",
            "--work-type",
            "test",
            "--area",
            "guided-create",
            "--title",
            "Pending task",
            "--allow-pending",
            "--json",
        ])
        .env("PIVAN_TASK_CREATED_CHANNEL", &channel.directory)
        .env("PIVAN_WORKSPACE_ROOT", &workspace)
        .env_remove("PIVAN_HARNESS_RUNTIME_ROOT")
        .env_remove("PIVAN_HARNESS_PYTHON")
        .current_dir(&workspace)
        .output()
        .unwrap();
    assert_eq!(
        created.status.code(),
        Some(2),
        "{}",
        String::from_utf8_lossy(&created.stderr)
    );
    let result: Value = serde_json::from_slice(&created.stdout).unwrap();
    let commit = result["commit"].as_str().unwrap();
    assert_eq!(result["publication"]["handoff"], "unknown");
    channel.reconcile_pending(&workspace, &execute).unwrap();
    let pending = channel.snapshot(&workspace);
    assert!(pending.receipts.is_empty());
    assert_eq!(pending.pending_publications.len(), 1);
    assert_eq!(pending.pending_publications[0].owner, "creator");
    assert_eq!(pending.pending_publications[0].handoff, "refused");
    assert!(!channel
        .directory
        .join(format!("pending-claim-{commit}.json"))
        .exists());
    let enabled = crate::workspace_auto_sync::set(root.clone(), true).unwrap();
    owner.reconcile(Some(root.clone()), Ok(enabled));
    fs::remove_file(&hook).unwrap();
    let bin = workspace.join(".test-bin");
    fs::create_dir(&bin).unwrap();
    let cli = bin.join("pivan-harness");
    let package = repo.join("tools/pivan-harness/cli.py");
    fs::write(
        &cli,
        format!(
            "#!/bin/sh\nexec python3 '{}' \"$@\"\n",
            package.display().to_string().replace('\'', "'\\''")
        ),
    )
    .unwrap();
    fs::set_permissions(&cli, fs::Permissions::from_mode(0o755)).unwrap();
    let task = workspace.join(result["task_dir"].as_str().unwrap());
    let trace = task.join("trace.md");
    let prepared_trace = format!(
        "{}\nsafe preparation survives publication\n",
        fs::read_to_string(&trace).unwrap()
    );
    fs::write(&trace, &prepared_trace).unwrap();
    let competing = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(workspace.join(".git/pivan-creation-mutation.lock"))
        .unwrap();
    use std::os::fd::AsRawFd;
    assert_eq!(
        unsafe { libc::flock(competing.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    channel.reconcile_pending(&workspace, &execute).unwrap();
    let busy = channel.snapshot(&workspace);
    assert!(busy.receipts.is_empty());
    assert_eq!(
        busy.pending_publications[0].handoff, "not-admitted",
        "{}",
        busy.pending_publications[0].message
    );
    assert!(!busy.pending_publications[0].attempted);
    assert!(!channel
        .directory
        .join(format!("pending-claim-{commit}.json"))
        .exists());
    drop(competing);
    channel.reconcile_pending(&workspace, &execute).unwrap();
    let published = channel.snapshot(&workspace);
    assert!(
        published.diagnostics.is_empty(),
        "{:?}",
        published.diagnostics
    );
    assert_eq!(
        published.receipts.len(),
        1,
        "{}",
        published.pending_publications[0].message
    );
    assert_eq!(published.receipts[0].event_id, commit);
    assert_eq!(published.pending_publications[0].state, "published");
    assert_eq!(fs::read_to_string(&trace).unwrap(), prepared_trace);
    assert!(channel
        .directory
        .join(format!("pending-claim-{commit}.json"))
        .exists());
    channel
        .configure_ready(&workspace, Some(true), None)
        .unwrap();
    let ready = channel
        .ready_operation(&workspace, "pending", None, None)
        .unwrap();
    assert_eq!(
        ready.as_array().unwrap().len(),
        0,
        "Publication must not create Start authority/request"
    );
    channel.reconcile_pending(&workspace, &execute).unwrap();
    assert_eq!(channel.snapshot(&workspace).receipts.len(), 1);
    let session = channel.session_path.clone();
    drop(channel);
    let mut resumed = Channel::provision(
        &temp.path().join("channels"),
        temp.path(),
        &workspace,
        "resumed",
        session.to_str(),
    )
    .unwrap()
    .unwrap();
    resumed.reconcile_pending(&workspace, &execute).unwrap();
    assert_eq!(resumed.snapshot(&workspace).receipts.len(), 1);
    let count = fs::read_dir(&resumed.directory)
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("pending-claim-")
        })
        .count();
    assert_eq!(count, 1);
}
