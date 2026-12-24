use super::*;

#[test]
fn shared_deferral_is_not_success_and_cannot_mask_failure() {
    let deferred = Ok(serde_json::json!({"deferred":true,"counts":{"failed":0,"skipped":1}}));
    assert_eq!(attempt_outcome(false, &deferred), "cancelled");
    let failed = Ok(serde_json::json!({"deferred":true,"counts":{"failed":1}}));
    assert_eq!(attempt_outcome(false, &failed), "failure");
    let temp_error = Ok(serde_json::json!({"counts":{"failed":0},"systemTemp":{"errors":1}}));
    assert_eq!(attempt_outcome(false, &temp_error), "failure");
    let capped =
        Ok(serde_json::json!({"counts":{"failed":0},"systemTemp":{"errors":0,"capped":true}}));
    assert_eq!(attempt_outcome(false, &capped), "success");
    assert_eq!(
        attempt_outcome(false, &Err("transport failed".into())),
        "failure"
    );
    assert_eq!(
        attempt_outcome(false, &Ok(serde_json::json!({"counts":{"failed":0}}))),
        "success"
    );
}

#[test]
fn first_open_hourly_and_clock_rollback() {
    let start = SystemTime::UNIX_EPOCH + HOUR * 10;
    assert_eq!(delay(None, start, HOUR), Duration::ZERO);
    assert_eq!(
        delay(Some(start), start + HOUR - Duration::from_secs(1), HOUR),
        Duration::from_secs(1)
    );
    assert_eq!(delay(Some(start), start + HOUR * 5, HOUR), Duration::ZERO);
    assert_eq!(delay(Some(start), start - HOUR, HOUR), HOUR);
}

#[test]
fn no_pi_or_remote_requests_required_and_stop_cancels_next_run() {
    let (send, receive) = sync_channel(1);
    let cancelled = AtomicBool::new(false);
    let mut runs = 0;
    run_loop(
        receive,
        &cancelled,
        Duration::from_millis(1),
        SystemTime::now,
        || {
            runs += 1;
            send.send(Signal::Stop).unwrap();
        },
    );
    assert_eq!(runs, 1);
}

#[test]
fn cancellation_signals_stop_without_a_cleanup_wake() {
    let (send, receive) = sync_channel(1);
    let state = Mutex::new(Scheduler {
        identity: Some((PathBuf::from("/selected"), "run".into())),
        cancelled: Arc::new(AtomicBool::new(false)),
        stop: Some(send),
    });
    assert!(receive.try_recv().is_err());
    cancel_current(&state).unwrap();
    assert!(matches!(receive.try_recv(), Ok(Signal::Stop)));
    assert!(state.lock().unwrap().cancelled.load(Ordering::Acquire));
}

#[cfg(target_os = "macos")]
fn prepare_terminal_retention(root: &Path) -> serde_json::Value {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let harness = source.join("tools/pivan-harness");
    let import_roots =
        std::env::join_paths([harness.join("tests/agent"), harness.join("runtime/agent")]).unwrap();
    let prepared = std::process::Command::new("python3")
        .arg(harness.join("tests/fixtures/terminal_retention.py"))
        .arg(root)
        .env("PYTHONPATH", import_roots)
        .output()
        .unwrap();
    assert!(
        prepared.status.success(),
        "{}",
        String::from_utf8_lossy(&prepared.stderr)
    );
    serde_json::from_slice(&prepared.stdout).unwrap()
}

#[cfg(target_os = "macos")]
#[test]
fn source_native_hourly_fixture_disposes_overdue_worktrees_and_scratch_despite_activity() {
    use crate::test_support::{env_guard, EnvVarGuard};
    use std::process::Command;
    let _guard = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = std::env::var_os("PIVAN_RETENTION_SMOKE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| temporary.path().to_path_buf());
    std::fs::create_dir_all(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let _home = EnvVarGuard::set("HOME", root.join("home"));
    let before = prepare_terminal_retention(&root);
    let workspace = root.join("workspace");
    let _repositories = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.join("repositories"));
    let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", root.join("worktrees"));
    struct OwnedChild(std::process::Child);
    impl Drop for OwnedChild {
        fn drop(&mut self) {
            let _terminated = self.0.kill();
            let _reaped = self.0.wait();
        }
    }
    let without_cargo_lease = |program: &str| {
        let mut command = Command::new("/bin/sh");
        command.args([
            "-c",
            r#"exec 9<&-; exec "$@""#,
            "retention-fixture",
            program,
        ]);
        command
    };
    let _live = OwnedChild(
        without_cargo_lease("/bin/sleep")
            .arg("120")
            .current_dir(before["paths"]["live"].as_str().unwrap())
            .spawn()
            .unwrap(),
    );
    use std::io::{BufRead, BufReader};
    let mut lease = OwnedChild(
            without_cargo_lease("python3")
                .args(["-c", "import fcntl,os,sys,time; fd=os.open(sys.argv[1],os.O_RDONLY); fcntl.flock(fd,fcntl.LOCK_SH); os.chdir(sys.argv[2]); f=open('evidence.txt'); print('ready',flush=True); time.sleep(120)"])
                .arg(&workspace)
                .arg(before["paths"]["scratch-expired"].as_str().unwrap())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap(),
        );
    let mut ready = String::new();
    BufReader::new(lease.0.stdout.take().unwrap())
        .read_line(&mut ready)
        .unwrap();
    assert_eq!(ready.trim(), "ready");
    let reports = run_hourly_retention(&root, &workspace, &before);
    std::fs::write(
        root.join("native-reports.json"),
        serde_json::to_vec_pretty(&reports).unwrap(),
    )
    .unwrap();
    assert_eq!(reports.len(), 2);
    assert_eq!(reports[0]["nextSweepSeconds"], 3600);
    assert_eq!(reports[0]["counts"]["deleted"], 9, "{reports:?}");
    assert_eq!(reports[0]["counts"]["failed"], 2, "{reports:?}");
    assert_eq!(reports[1]["counts"]["deleted"], 2, "{reports:?}");
    assert!(
        lease.0.try_wait().unwrap().is_none(),
        "scratch holder must remain alive"
    );
    assert_hourly_scratch_retention(&workspace, &before);
    assert_hourly_worktree_retention(&root, &workspace, &before, &reports);
    println!(
        "Native retention fixture: {}",
        serde_json::json!({"nativePid": std::process::id(),
            "root": root, "before": before, "reports": reports,
            "preserved": ["refs", "red CI history", "all task bytes", "primary", "recent scratch", "reopened scratch", "outside", "recent", "reopened", "unsafe", "receipt"],
            "activity": ["live worktree cwd", "open scratch file/cwd", "shared workspace lease", "stale PGID receipt", "task lock", "tracked scratch", "nested repository", "FIFO", "source alias to retained worktree"],
            "retry": "real macOS immutable-file refusal then independent next-hour retry"})
    );
}

#[cfg(target_os = "macos")]
fn run_hourly_retention(
    root: &Path,
    workspace: &Path,
    before: &serde_json::Value,
) -> Vec<serde_json::Value> {
    use std::process::Command;
    let (send, receive) = sync_channel(1);
    let cancelled = AtomicBool::new(false);
    let start = SystemTime::now();
    let mut clocks = [start, start, start + HOUR, start + HOUR, start + HOUR].into_iter();
    let mut reports = Vec::new();
    let mut checkpoints = Vec::new();
    run_loop(
        receive,
        &cancelled,
        HOUR,
        || clocks.next().unwrap_or(start + HOUR),
        || {
            let report = crate::app_operations::call_cancellable(
                workspace,
                crate::app_operations::Operation::RetentionSweep,
                Some(&cancelled),
            )
            .unwrap();
            let state = workspace.join("scratch.noindex/.pivan-maintenance");
            let ledger: serde_json::Value =
                serde_json::from_slice(&std::fs::read(state.join("retention-v1.json")).unwrap())
                    .unwrap();
            let native: serde_json::Value = serde_json::from_slice(
                &std::fs::read(state.join("retention-native-v1.json")).unwrap(),
            )
            .unwrap();
            assert_eq!(native["runId"], ledger["sweepProgress"]["runId"]);
            assert_eq!(ledger["sweepProgress"]["stage"], "finished");
            assert_eq!(
                ledger["sweepProgress"]["probes"]["lifecycle"]
                    .as_u64()
                    .unwrap_or(0),
                0,
                "scheduled eligibility must not reconstruct Git lifecycle history"
            );
            assert!(
                ledger["sweepProgress"]["claimMetadataReads"]
                    .as_u64()
                    .unwrap()
                    > 0
            );
            checkpoints
                .push(serde_json::json!({"helper": ledger["sweepProgress"], "native": native}));
            std::fs::write(
                root.join("native-checkpoints.json"),
                serde_json::to_vec_pretty(&checkpoints).unwrap(),
            )
            .unwrap();
            reports.push(report);
            if reports.len() == 1 {
                let repair = Command::new("python3")
                    .args(["-c", "import os,sys; os.chflags(sys.argv[1],0)"])
                    .arg(Path::new(before["paths"]["failure"].as_str().unwrap()).join("source.txt"))
                    .output()
                    .unwrap();
                assert!(repair.status.success(), "{repair:?}");
                let repair = Command::new("python3")
                    .args(["-c", "import os,sys; os.chflags(sys.argv[1],0)"])
                    .arg(
                        Path::new(before["paths"]["scratch-failure"].as_str().unwrap())
                            .join("evidence.txt"),
                    )
                    .output()
                    .unwrap();
                assert!(repair.status.success(), "{repair:?}");
            }
            if reports.len() == 2 {
                send.send(Signal::Stop).unwrap();
            }
        },
    );
    reports
}

#[cfg(target_os = "macos")]
fn assert_hourly_scratch_retention(workspace: &Path, before: &serde_json::Value) {
    for label in [
        "scratch-expired",
        "scratch-cancelled",
        "scratch-failure",
        "nonkanban-expired",
    ] {
        assert!(!Path::new(before["paths"][label].as_str().unwrap()).exists());
    }
    for label in [
        "scratch-recent",
        "scratch-reopened",
        "nonkanban-recent",
        "nonkanban-reopened",
    ] {
        assert!(Path::new(before["paths"][label].as_str().unwrap()).exists());
    }
    for label in ["category-six-hour", "category-48-hour", "category-held"] {
        assert!(Path::new(before["paths"][label].as_str().unwrap()).exists());
        assert!(Path::new(
            before["paths"][format!("{label}-evidence")]
                .as_str()
                .unwrap()
        )
        .exists());
        assert!(!Path::new(
            before["paths"][format!("{label}-disposable")]
                .as_str()
                .unwrap()
        )
        .exists());
    }
    assert!(!Path::new(before["paths"]["category-expired"].as_str().unwrap()).exists());
    for label in ["category-unclassified", "category-reopened"] {
        assert!(Path::new(
            before["paths"][format!("{label}-evidence")]
                .as_str()
                .unwrap()
        )
        .exists());
        assert!(Path::new(
            before["paths"][format!("{label}-disposable")]
                .as_str()
                .unwrap()
        )
        .exists());
    }
    for (number, label) in [(12, "expired"), (13, "recent"), (14, "reopened")] {
        assert!(!workspace
            .join(format!(
                "epics/E0005-fixture/T{number:04}-nonkanban-{label}/kanban.json"
            ))
            .exists());
    }
    for (path, text) in before["taskFiles"].as_object().unwrap() {
        assert_eq!(
            std::fs::read_to_string(workspace.join(path)).unwrap(),
            text.as_str().unwrap()
        );
    }
}

#[cfg(target_os = "macos")]
fn assert_hourly_worktree_retention(
    root: &Path,
    workspace: &Path,
    before: &serde_json::Value,
    reports: &[serde_json::Value],
) {
    use std::process::Command;
    for label in ["expired", "live", "failure"] {
        assert!(!Path::new(before["paths"][label].as_str().unwrap()).exists());
    }
    for label in [
        "recent",
        "reopened",
        "unsafe",
        "replacement",
        "wrong-target",
    ] {
        assert!(Path::new(before["paths"][label].as_str().unwrap()).exists());
    }
    assert!(reports[0]["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["target"] == before["paths"]["live"] && row["state"] == "deleted"));
    assert!(workspace
        .join("scratch.noindex/.pivan-maintenance/participant-fixture.json")
        .exists());
    for number in 1..=6 {
        assert!(workspace
            .join(format!("scratch.noindex/E0005/T{number:04}/evidence.txt"))
            .exists());
    }
    assert_eq!(
        std::fs::read_to_string(root.join("outside.txt")).unwrap(),
        "outside protected\n"
    );
    assert_eq!(
        std::fs::read_to_string(workspace.join("epics/E0005-fixture/T0001-expired/kanban.json"))
            .unwrap(),
        before["task"].as_str().unwrap()
    );
    let refs = Command::new("git")
        .arg("-C")
        .arg(root.join("repositories/demo"))
        .arg("show-ref")
        .output()
        .unwrap();
    assert_eq!(
        String::from_utf8(refs.stdout).unwrap().trim(),
        before["refs"].as_str().unwrap()
    );
}

#[cfg(target_os = "macos")]
#[test]
fn source_native_hourly_origin_fixture_preserves_local_refs_and_task_history() {
    use crate::test_support::{env_guard, EnvVarGuard};
    use std::process::Command;
    let _guard = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = std::env::var_os("PIVAN_ORIGIN_RETENTION_SMOKE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| temporary.path().to_path_buf());
    std::fs::create_dir_all(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let _home = EnvVarGuard::set("HOME", root.join("home"));
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let prepared = Command::new("python3")
        .arg(source.join("tools/pivan-harness/tests/fixtures/origin_retention.py"))
        .arg(&root)
        .output()
        .unwrap();
    assert!(
        prepared.status.success(),
        "{}",
        String::from_utf8_lossy(&prepared.stderr)
    );
    let before: serde_json::Value = serde_json::from_slice(&prepared.stdout).unwrap();
    let workspace = root.join("workspace");
    let primary = root.join("repositories/demo");
    let mut ref_checkpoints = vec![origin_local_refs(&primary)];
    assert_eq!(ref_checkpoints[0], before["localRefs"].as_str().unwrap());
    let _repositories = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.join("repositories"));
    let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", root.join("worktrees"));
    let reports =
        run_hourly_origin_retention(&root, &workspace, &primary, &before, &mut ref_checkpoints);
    std::fs::write(
        root.join("native-reports.json"),
        serde_json::to_vec_pretty(&reports).unwrap(),
    )
    .unwrap();
    assert_eq!(reports.len(), 2);
    assert_eq!(reports[0]["nextSweepSeconds"], 3600);
    assert_eq!(reports[0]["counts"]["deleted"], 9, "{reports:?}");
    assert_eq!(reports[0]["counts"]["failed"], 3, "{reports:?}");
    assert_eq!(before["associationCount"], 1505);
    assert_eq!(reports[1]["counts"]["deleted"], 1, "{reports:?}");
    assert_eq!(reports[1]["counts"]["failed"], 3, "{reports:?}");
    let remote = assert_primary_origin_retention(&primary, &before);
    let workspace_refs = assert_workspace_origin_retention(&workspace, &before);
    let (events, expected_tasks) = assert_origin_task_history(&root, &workspace, &before, &reports);
    assert_eq!(
        std::fs::read_to_string(primary.join("source.txt")).unwrap(),
        before["primary"].as_str().unwrap()
    );
    assert_eq!(
        std::fs::read_to_string(root.join("outside.txt")).unwrap(),
        "outside preserved\n"
    );
    std::fs::write(
        root.join("after.json"),
        serde_json::to_vec_pretty(&serde_json::json!({
            "originRefs": remote, "workspaceOriginRefs": workspace_refs,
            "workspaceLocalRefsUnchanged": true, "workspaceConfigUnchanged": true,
            "localRefsUnchanged": true, "localRefCheckpoints": ref_checkpoints,
            "latePublisher": "command-only remote without fetch mapping; exact remote SHA verified",
            "retentionPreservedTaskHistory": true,
            "intentionalWriterEvents": events, "expectedTasks": expected_tasks,
            "reports": reports, "nativePid": std::process::id(), "stoppedAfterTwoSweeps": true
        }))
        .unwrap(),
    )
    .unwrap();
    println!("Native origin retention smoke: {}; two hourly sweeps; disposable closure policy deletions=9+1; three actual server refusals per opportunity; current exact base preserved, late claimant race accepted; local refs/config/task history/primary/unrelated refs preserved; stop prevents next sweep", root.display());
}

#[cfg(target_os = "macos")]
fn origin_local_refs(primary: &Path) -> String {
    use std::process::Command;
    let result = Command::new("git")
        .arg("-C")
        .arg(primary)
        .arg("show-ref")
        .output()
        .unwrap();
    assert!(result.status.success());
    String::from_utf8(result.stdout).unwrap().trim().to_owned()
}

#[cfg(target_os = "macos")]
fn run_hourly_origin_retention(
    root: &Path,
    workspace: &Path,
    primary: &Path,
    before: &serde_json::Value,
    ref_checkpoints: &mut Vec<String>,
) -> Vec<serde_json::Value> {
    use std::process::Command;
    let (send, receive) = sync_channel(1);
    let cancelled = AtomicBool::new(false);
    let start = SystemTime::now();
    let mut clocks = [start, start, start + HOUR, start + HOUR, start + HOUR].into_iter();
    let mut reports = Vec::new();
    run_loop(
        receive,
        &cancelled,
        HOUR,
        || clocks.next().unwrap_or(start + HOUR),
        || {
            reports.push(
                crate::app_operations::call_cancellable(
                    workspace,
                    crate::app_operations::Operation::RetentionSweep,
                    Some(&cancelled),
                )
                .unwrap(),
            );
            ref_checkpoints.push(origin_local_refs(primary));
            assert_eq!(
                ref_checkpoints.last().unwrap(),
                before["localRefs"].as_str().unwrap(),
                "retention opportunity {} changed local refs",
                reports.len()
            );
            if reports.len() == 1 {
                let late_ref = format!("refs/heads/{}", before["lateBranch"].as_str().unwrap());
                assert!(!before["originRefs"].as_str().unwrap().contains(&late_ref));
                let published = Command::new("git")
                    .arg("-C")
                    .arg(primary)
                    .arg("-c")
                    .arg(format!(
                        "remote.pivan-fixture-publisher.url={}",
                        root.join("origin.git").display()
                    ))
                    .args([
                        "push",
                        "--no-follow-tags",
                        "--recurse-submodules=no",
                        "pivan-fixture-publisher",
                    ])
                    .arg(&late_ref)
                    .output()
                    .unwrap();
                assert!(published.status.success(), "{published:?}");
                ref_checkpoints.push(origin_local_refs(primary));
                assert_eq!(
                    ref_checkpoints.last().unwrap(),
                    before["localRefs"].as_str().unwrap(),
                    "independent late publisher changed local refs"
                );
                let remote = Command::new("git")
                    .arg("-C")
                    .arg(primary)
                    .args(["ls-remote", "--refs", "origin", &late_ref])
                    .output()
                    .unwrap();
                assert!(remote.status.success());
                let tip = before["localRefs"]
                    .as_str()
                    .unwrap()
                    .lines()
                    .find(|line| line.ends_with(&format!(" {late_ref}")))
                    .unwrap();
                assert_eq!(
                    String::from_utf8(remote.stdout).unwrap().trim(),
                    tip.replace(' ', "\t")
                );
            } else if reports.len() == 2 {
                send.send(Signal::Stop).unwrap();
            }
        },
    );
    reports
}

#[cfg(target_os = "macos")]
fn assert_primary_origin_retention(primary: &Path, before: &serde_json::Value) -> String {
    use std::process::Command;
    let refs = Command::new("git")
        .arg("-C")
        .arg(primary)
        .arg("show-ref")
        .output()
        .unwrap();
    assert!(refs.status.success());
    assert_eq!(
        String::from_utf8(refs.stdout).unwrap().trim(),
        before["localRefs"].as_str().unwrap()
    );
    let remote = Command::new("git")
        .arg("-C")
        .arg(primary)
        .args(["ls-remote", "--refs", "origin"])
        .output()
        .unwrap();
    assert!(remote.status.success());
    let remote = String::from_utf8(remote.stdout).unwrap();
    for branch in [
        "t0001-done",
        "t0001-followup",
        "t0002-cancelled",
        "t0200-late",
        "t0003-young",
        "t0004-open",
        "t0005-local-ahead",
        "t0012-historical-conflict",
        "t0001-unproven",
    ] {
        assert!(
            !remote.contains(&format!("refs/heads/{branch}\n")),
            "{remote}"
        );
    }
    for branch in ["main", "unrelated", "t0006-protected", "t0007-conflict"] {
        assert!(
            remote.contains(&format!("refs/heads/{branch}\n")),
            "{remote}"
        );
    }
    assert_eq!(
        std::fs::read_to_string(primary.join(".git/config")).unwrap(),
        before["primaryConfig"].as_str().unwrap()
    );
    let registered = Command::new("git")
        .arg("-C")
        .arg(primary)
        .args(["worktree", "list", "--porcelain"])
        .output()
        .unwrap();
    assert!(registered.status.success());
    assert_eq!(
        String::from_utf8(registered.stdout).unwrap().trim(),
        before["registeredWorktrees"].as_str().unwrap()
    );
    remote
}

#[cfg(target_os = "macos")]
fn assert_workspace_origin_retention(workspace: &Path, before: &serde_json::Value) -> String {
    use std::process::Command;
    let history = Command::new("git")
        .arg("-C")
        .arg(workspace)
        .args(["log", "--format=%H"])
        .output()
        .unwrap();
    assert!(history.status.success());
    assert_eq!(
        String::from_utf8(history.stdout).unwrap().trim(),
        before["workspaceHistory"].as_str().unwrap()
    );
    let workspace_refs = Command::new("git")
        .arg("-C")
        .arg(workspace)
        .args(["ls-remote", "--refs", "origin"])
        .output()
        .unwrap();
    assert!(workspace_refs.status.success());
    let workspace_refs = String::from_utf8(workspace_refs.stdout).unwrap();
    assert!(!workspace_refs.contains("refs/heads/t0009-workspace\n"));
    for branch in ["main", "t0010-protected", "t0011-permission"] {
        assert!(workspace_refs.contains(&format!("refs/heads/{branch}\n")));
    }
    let workspace_local = Command::new("git")
        .arg("-C")
        .arg(workspace)
        .arg("show-ref")
        .output()
        .unwrap();
    assert!(workspace_local.status.success());
    assert_eq!(
        String::from_utf8(workspace_local.stdout).unwrap().trim(),
        before["workspaceLocalRefs"].as_str().unwrap()
    );
    assert_eq!(
        std::fs::read_to_string(workspace.join(".git/config")).unwrap(),
        before["workspaceConfig"].as_str().unwrap()
    );
    workspace_refs
}

#[cfg(target_os = "macos")]
fn assert_origin_task_history(
    root: &Path,
    workspace: &Path,
    before: &serde_json::Value,
    reports: &[serde_json::Value],
) -> (Vec<serde_json::Value>, serde_json::Value) {
    let events: serde_json::Value =
        serde_json::from_slice(&std::fs::read(root.join("writer-events.json")).unwrap()).unwrap();
    let events = events.as_array().unwrap();
    let mut expected_tasks = before["tasks"].clone();
    assert!(
        events
            .iter()
            .filter(|event| event["action"] == "churn")
            .count()
            >= 6
    );
    assert_eq!(
        events
            .iter()
            .filter(|event| event["action"] == "claim")
            .count(),
        1
    );
    for event in events {
        let task = event["task"].as_str().unwrap();
        assert!(matches!(
            task,
            "epics/E0001-history/T0100-historical-null"
                | "epics/E0001-history/T0101-historical-null"
        ));
        assert_eq!(expected_tasks[task]["kanban"], event["before"]);
        expected_tasks[task]["kanban"] = event["after"].clone();
    }
    assert!(reports[0]["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["ref"] == "refs/heads/t0007-conflict"
            && row["state"] == "skipped"
            && row["reason"].as_str().unwrap().contains("shared base")));
    for (task, bytes) in expected_tasks.as_object().unwrap() {
        assert_eq!(
            std::fs::read_to_string(workspace.join(task).join("checklist.md")).unwrap(),
            bytes["checklist"].as_str().unwrap()
        );
        assert_eq!(
            std::fs::read_to_string(workspace.join(task).join("kanban.json")).unwrap(),
            bytes["kanban"].as_str().unwrap()
        );
    }
    (events.clone(), expected_tasks)
}

#[cfg(target_os = "macos")]
#[test]
fn source_native_orphan_registration_scope_preserves_exclusions() {
    use crate::test_support::{env_guard, EnvVarGuard};
    use std::process::Command;
    let _guard = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = std::env::var_os("PIVAN_ORPHAN_RETENTION_SMOKE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| temporary.path().to_path_buf());
    std::fs::create_dir_all(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let _home = EnvVarGuard::set("HOME", root.join("home"));
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let prepared = Command::new("python3")
        .arg(source.join("tools/pivan-harness/tests/fixtures/orphan_retention.py"))
        .arg(&root)
        .output()
        .unwrap();
    assert!(
        prepared.status.success(),
        "{}",
        String::from_utf8_lossy(&prepared.stderr)
    );
    let before: serde_json::Value = serde_json::from_slice(&prepared.stdout).unwrap();
    let workspace = root.join("workspace");
    let _repositories = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.join("repositories"));
    let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", root.join("worktrees"));
    let manifest = before["manifest"].as_str().unwrap();
    let inspected = crate::app_operations::call(
        &workspace,
        crate::app_operations::Operation::RetentionSmoke {
            manifest,
            apply: false,
        },
    )
    .unwrap();
    assert_eq!(inspected["applied"], false);
    assert!(Path::new(before["admins"]["orphan"].as_str().unwrap()).exists());
    let (send, receive) = sync_channel(1);
    let cancelled = AtomicBool::new(false);
    let mut reports = Vec::new();
    let start = SystemTime::now();
    let mut clocks = [start, start, start + HOUR, start + HOUR, start + HOUR].into_iter();
    run_loop(
        receive,
        &cancelled,
        HOUR,
        || clocks.next().unwrap_or(start + HOUR),
        || {
            reports.push(
                crate::app_operations::call_cancellable(
                    &workspace,
                    crate::app_operations::Operation::RetentionSmoke {
                        manifest,
                        apply: true,
                    },
                    Some(&cancelled),
                )
                .unwrap(),
            );
            if reports.len() == 2 {
                send.send(Signal::Stop).unwrap();
            }
        },
    );
    assert_orphan_retention_reports(&before, &reports);
    let remote = assert_orphan_git_retention(&root, &before);
    for number in 1..=7 {
        assert!(workspace
            .join(format!("scratch.noindex/E0005/T{number:04}/evidence.txt"))
            .exists());
    }
    for (task, bytes) in before["tasks"].as_object().unwrap() {
        for name in ["checklist", "kanban"] {
            let extension = if name == "checklist" { "md" } else { "json" };
            assert_eq!(
                std::fs::read_to_string(workspace.join(task).join(format!("{name}.{extension}")))
                    .unwrap(),
                bytes[name].as_str().unwrap()
            );
        }
    }
    std::fs::write(root.join("native-reports.json"), serde_json::to_vec_pretty(&serde_json::json!({
            "inspect": inspected, "reports": reports, "originAfter": remote, "nativePid": std::process::id(),
            "preserved": ["local refs", "task bytes", "scratch", "foreign repo", "nonallowlisted", "legacy", "reopened", "protected origin", "young origin"],
            "stoppedAfterTwoOpportunities": true
        })).unwrap()).unwrap();
    println!(
        "Combined native orphan/scope fixture passed: {}",
        root.display()
    );
}

#[cfg(target_os = "macos")]
fn assert_orphan_retention_reports(before: &serde_json::Value, reports: &[serde_json::Value]) {
    assert_eq!(reports.len(), 2);
    for label in ["orphan", "physical", "protected", "young"] {
        assert!(
            !Path::new(before["admins"][label].as_str().unwrap()).exists(),
            "{reports:?}"
        );
        assert!(!Path::new(before["paths"][label].as_str().unwrap()).exists());
    }
    for label in ["legacy", "reopened", "unlisted"] {
        assert!(Path::new(before["admins"][label].as_str().unwrap()).exists());
    }
    assert!(Path::new(before["paths"]["foreign"].as_str().unwrap()).exists());
    assert!(reports[0]["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["resource"] == "worktree-registration"
            && row["state"] == "deleted"
            && row["removedRegistrationCount"] == 1));
    assert_eq!(reports[0]["counts"]["failed"], 1, "{reports:?}");
    assert_eq!(reports[1]["counts"]["failed"], 1, "{reports:?}");
    assert_eq!(reports[1]["counts"]["deleted"], 0, "{reports:?}");
}

#[cfg(target_os = "macos")]
fn assert_orphan_git_retention(root: &Path, before: &serde_json::Value) -> String {
    use std::process::Command;
    let primary = root.join("repositories/pivan");
    let refs = |path: &Path, args: &[&str]| {
        let result = Command::new("git")
            .arg("-C")
            .arg(path)
            .args(args)
            .output()
            .unwrap();
        assert!(result.status.success());
        String::from_utf8(result.stdout).unwrap().trim().to_owned()
    };
    assert_eq!(
        refs(&primary, &["show-ref"]),
        before["refs"].as_str().unwrap()
    );
    assert_eq!(
        refs(&root.join("repositories/foreign"), &["show-ref"]),
        before["foreignRefs"].as_str().unwrap()
    );
    let remote = refs(&primary, &["ls-remote", "--refs", "origin"]);
    for branch in ["t0001-orphan", "t0002-physical"] {
        assert!(
            !remote.contains(&format!("refs/heads/{branch}")),
            "{remote}"
        );
    }
    for branch in [
        "main",
        "t0003-legacy",
        "t0004-reopened",
        "t0005-protected",
        "t0006-unlisted",
        "t0007-young",
        "t0008-foreign",
    ] {
        assert!(remote.contains(&format!("refs/heads/{branch}")), "{remote}");
    }
    remote
}

#[cfg(target_os = "macos")]
#[test]
#[ignore = "Explicit operator-scoped source-native Pivan smoke only; no default live target"]
fn source_native_allowlisted_live_retention_smoke() {
    use crate::test_support::env_guard;
    let _guard = env_guard();
    let manifest =
        std::env::var("PIVAN_RETENTION_LIVE_MANIFEST").expect("explicit manifest required");
    let workspace = PathBuf::from(
        std::env::var("PIVAN_RETENTION_LIVE_WORKSPACE").expect("explicit workspace required"),
    );
    assert!(workspace.is_absolute() && Path::new(&manifest).is_absolute());
    let apply = std::env::var("PIVAN_RETENTION_LIVE_APPLY").ok().as_deref() == Some("1");
    let (send, receive) = sync_channel(1);
    let cancelled = AtomicBool::new(false);
    let mut reports = Vec::new();
    run_loop(receive, &cancelled, HOUR, SystemTime::now, || {
        reports.push(
            crate::app_operations::call_cancellable(
                &workspace,
                crate::app_operations::Operation::RetentionSmoke {
                    manifest: &manifest,
                    apply,
                },
                Some(&cancelled),
            )
            .unwrap(),
        );
        send.send(Signal::Stop).unwrap();
    });
    assert_eq!(reports.len(), 1);
    let output = Path::new(&manifest).parent().unwrap().join(if apply {
        "native-apply-report.json"
    } else {
        "native-inspect-report.json"
    });
    std::fs::write(&output, serde_json::to_vec_pretty(&reports[0]).unwrap()).unwrap();
    println!(
        "Source-native scoped retention: apply={apply}; nativePid={}; report={}",
        std::process::id(),
        output.display()
    );
    println!("Actual counts: {}", reports[0]["counts"]);
}

#[cfg(target_os = "macos")]
#[test]
fn source_native_configured_periods_preserve_independent_categories() {
    use crate::test_support::{env_guard, EnvVarGuard};
    use std::process::Command;
    let _guard = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _home = EnvVarGuard::set("HOME", root.join("home"));
    let before = prepare_terminal_retention(&root);
    let workspace = root.join("workspace");
    let _repositories = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.join("repositories"));
    let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", root.join("worktrees"));
    let policy = serde_json::json!({"worktreeSeconds":28800, "disposableScratchSeconds":28800,
                                       "evidenceScratchSeconds":3600, "originBranchSeconds":7200,
                                       "systemTempSeconds":86400});
    crate::task_cleanup_preferences::save(serde_json::from_value(policy.clone()).unwrap(), 0)
        .unwrap();
    let (send, receive) = sync_channel(1);
    let cancelled = AtomicBool::new(false);
    let mut reports = Vec::new();
    run_loop(receive, &cancelled, HOUR, SystemTime::now, || {
        let report = crate::app_operations::call_cancellable(
            &workspace,
            crate::app_operations::Operation::RetentionSweep,
            Some(&cancelled),
        )
        .unwrap();
        reports.push(report);
        if reports.len() == 1 {
            assert_eq!(reports[0]["effectivePolicy"], policy);
            assert!(Path::new(before["paths"]["expired"].as_str().unwrap()).exists());
            assert!(Path::new(
                before["paths"]["category-six-hour-disposable"]
                    .as_str()
                    .unwrap()
            )
            .exists());
            assert!(!Path::new(
                before["paths"]["category-six-hour-evidence"]
                    .as_str()
                    .unwrap()
            )
            .exists());
            let shorter = serde_json::json!({"worktreeSeconds":3600, "disposableScratchSeconds":3600,
                                                "evidenceScratchSeconds":3600, "originBranchSeconds":7200,
                                                "systemTempSeconds":172800});
            crate::task_cleanup_preferences::save(serde_json::from_value(shorter).unwrap(), 1)
                .unwrap();
            send.send(Signal::Stop).unwrap();
        }
    });
    let next = crate::app_operations::call_cancellable(
        &workspace,
        crate::app_operations::Operation::RetentionSweep,
        Some(&AtomicBool::new(false)),
    )
    .unwrap();
    assert_eq!(next["effectivePolicy"]["worktreeSeconds"], 3600);
    assert_eq!(next["effectivePolicy"]["systemTempSeconds"], 172800);
    assert!(!Path::new(before["paths"]["expired"].as_str().unwrap()).exists());
    assert!(!Path::new(before["paths"]["category-six-hour"].as_str().unwrap()).exists());
    assert!(Path::new(before["paths"]["reopened"].as_str().unwrap()).exists());
    assert!(Path::new(before["paths"]["unsafe"].as_str().unwrap()).exists());
    assert_eq!(
        std::fs::read_to_string(root.join("outside.txt")).unwrap(),
        "outside protected\n"
    );
    let refs = Command::new("git")
        .arg("-C")
        .arg(root.join("repositories/demo"))
        .arg("show-ref")
        .output()
        .unwrap();
    assert_eq!(
        String::from_utf8(refs.stdout).unwrap().trim(),
        before["refs"].as_str().unwrap()
    );
    Command::new("chflags")
        .arg("nouchg")
        .arg(workspace.join("scratch.noindex/E0005/T0011/evidence.txt"))
        .status()
        .unwrap();
    println!(
        "Configured native fixture: {}",
        serde_json::json!({"first": reports, "next": next,
            "preserved": ["outside", "primary", "reopened", "unsafe", "local refs", "unexpired registered disposable/root"]})
    );
}

#[test]
fn stale_cleanup_does_not_cancel_new_workspace() {
    let state = Mutex::new(Scheduler {
        identity: Some((PathBuf::from("/new"), "new-run".into())),
        cancelled: Arc::new(AtomicBool::new(false)),
        stop: None,
    });
    stop(&state, "/old".into(), "old-run".into()).unwrap();
    assert!(state.lock().unwrap().identity.is_some());
    stop(&state, "/new".into(), "new-run".into()).unwrap();
    assert!(state.lock().unwrap().identity.is_none());
}
