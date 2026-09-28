use super::*;
use crate::pi_rpc_ops::{self, PiRpcShellContextInput, RpcGlobalState};
use crate::test_support::{env_guard, EnvVarGuard, IsolatedWorkspaceRootGuard};
use std::{
    os::unix::fs::PermissionsExt,
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};
use tauri::{
    test::{mock_builder, mock_context, noop_assets, MockRuntime},
    Manager,
};

struct Fixture {
    _temp: tempfile::TempDir,
    root: PathBuf,
    workspace: PathBuf,
    task: PathBuf,
    history: String,
    app: tauri::App<MockRuntime>,
    _env: Vec<EnvVarGuard>,
    _roots: IsolatedWorkspaceRootGuard,
}
impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("fixture");
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        let output = Command::new("python3")
            .arg(manifest.join("test-fixtures/pi_error_rpc_driver.py"))
            .arg("--prepare")
            .arg(&root)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let workspace = root.join("workspace");
        let roots = IsolatedWorkspaceRootGuard::set(&workspace, &root.join("home"));
        let environment = vec![
            EnvVarGuard::set(
                "PIVAN_HARNESS_RUNTIME_ROOT",
                manifest.join("../tools/pivan-harness/runtime"),
            ),
            EnvVarGuard::set("PIVAN_PI_RPC_SOURCE", "system"),
            EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.join("repositories")),
            EnvVarGuard::set("PIVAN_WORKTREE_ROOT", root.join("worktrees")),
            EnvVarGuard::set(
                "PATH",
                format!(
                    "{}:{}",
                    root.join("bin").display(),
                    std::env::var("PATH").unwrap()
                ),
            ),
        ];
        let task = workspace.join("epics/E0005-fixture/T0001-recovery");
        fs::create_dir_all(&task).unwrap();
        for (path, text) in [
            (task.parent().unwrap().join("epic.md"), "# Fixture epic"),
            (
                task.parent().unwrap().join("repos.md"),
                "# Fixture repositories",
            ),
            (
                task.join("plan.md"),
                "# Authorized bounded recovery fixture",
            ),
        ] {
            fs::write(path, text).unwrap();
        }
        fs::write(task.join("checklist.md"), "# Task T0001 — Recovery fixture\n## Status: 🟡 In progress\n**Epic:** E0005-fixture\n## 👉 What's left\n- [ ] Phase 1 — Work\n## Goal\nExercise native recovery.\n## Phases\n### Phase 1 — Work\n- [ ] Work\n").unwrap();
        let repo = root.join("worktrees/repo");
        fs::create_dir_all(&repo).unwrap();
        let git = |args: &[&str]| {
            let o = Command::new("git")
                .arg("-C")
                .arg(&repo)
                .args(args)
                .output()
                .unwrap();
            assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
            String::from_utf8(o.stdout).unwrap().trim().to_owned()
        };
        git(&["init", "-b", "task"]);
        git(&[
            "remote",
            "add",
            "origin",
            "https://github.com/fixture/repo.git",
        ]);
        git(&["config", "user.name", "Fixture"]);
        git(&["config", "user.email", "fixture@example.invalid"]);
        fs::write(repo.join("source.txt"), "source").unwrap();
        git(&["add", "source.txt"]);
        git(&["commit", "-m", "fixture"]);
        let sha = git(&["rev-parse", "HEAD"]);
        let aliases = workspace.join("tmp/E0005/T0001/source-worktrees");
        fs::create_dir_all(&aliases).unwrap();
        std::os::unix::fs::symlink(&repo, aliases.join("repo")).unwrap();
        let history =
            pi_rpc_ops::build_kanban_session_path(task.to_str().unwrap(), "fixture-run", 1)
                .unwrap();
        fs::create_dir_all(Path::new(&history).parent().unwrap()).unwrap();
        let entries = [
            json!({"type":"session","version":3,"id":"preserved-id","cwd":workspace}),
            json!({"type":"session_info","name":"Original implementation"}),
            json!({"type":"message","message":{"role":"user","content":format!("Task path: {}",task.display())}}),
        ];
        fs::write(
            &history,
            entries.iter().map(|e| format!("{e}\n")).collect::<String>(),
        )
        .unwrap();
        let request = json!({"requestId":"r1","epicId":"E0005","epicPath":task.parent(),"taskId":"T0001","taskPath":task,
            "state":"failed","kind":"feature","repository":{"label":"repo","owner":"fixture","name":"repo"},"workflow":{"name":"CI","path":null,"id":null},
            "requiredChecks":["test"],"targetBranch":"task","targetRef":"refs/heads/task","requiredSha":sha,"pullRequest":null,"registeredAt":"2026-09-28T10:00:00Z",
            "lastObservation":{"runId":42,"runUrl":"https://github.com/fixture/repo/actions/runs/42","branch":"task","headSha":sha,"status":"completed","conclusion":"failure","observedAt":"2026-09-28T10:00:00Z","error":null,"checks":[{"name":"test","status":"completed","conclusion":"failure","detailsUrl":"https://github.com/fixture/repo/actions/runs/42/job/1"}]}});
        let observed = chrono::Utc::now() - chrono::Duration::seconds(5);
        let row = json!({"runId":42,"attempt":1,"runUrl":request["lastObservation"]["runUrl"],"repository":request["repository"],"workflow":request["workflow"],
            "branch":"task","headSha":sha,"status":"completed","conclusion":"failure","observedAt":observed.to_rfc3339(),"requestIds":["r1"],"epicId":"E0005","taskId":"T0001","checks":request["lastObservation"]["checks"],
            "coverage":{"version":1,"requiredSha":sha,"createdAt":observed.to_rfc3339(),"requiredChecks":["test"]}});
        let scheduler = json!({"runState":"preflight","runId":"fixture-run","attempt":1,"controller":"fixture","taskPath":task,"version":null,"piSession":"original","piSessionName":"Original implementation","piSessionPath":history,"continuationOf":null,"executionModel":"fixture","sessionCostUsd":null,"started":"2026-09-28T10:00:00Z","lastHeartbeat":"2026-09-28T10:00:00Z","pauseRequested":null,"stopRequested":null,"stopReason":null,"lastOutcome":"Work"});
        let metadata = json!({"schemaVersion":1,"modeType":"Dispatcher-managed","autonomyLevel":"A3","ownerSession":null,"lastUpdated":"2026-09-28T10:00:00Z",
            "allowedActions":[],"forbiddenActions":[],"timeBudget":null,"stopConditions":[],"lanePersona":null,"hitlGates":{"qaManualSmoke":false,"reviewPr":false,"deployRelease":false},
            "currentLane":"Coding","substate":"Running","returnCount":0,"targetReturnLane":null,"repositories":[{"name":"repo","baseBranch":"main","featureBranch":"task","deployTarget":null,"pullRequests":[]}],
            "guardrails":[],"handoffNextAction":"Work","handoffResumePrompt":null,"handoffEvidence":"Work","transitions":[],"pushback":null,"warnings":[],"historicalExecutionEvidence":[],
            "scheduler":scheduler,
            "remoteCi":{"activeRequests":[request],"runHistory":[row]}});
        storage::write(&task.join("kanban.json"), &metadata).unwrap();
        let detail = json!({"id":42,"run_attempt":1,"head_sha":sha,"head_branch":"task","status":"completed","conclusion":"failure","repository":{"full_name":"fixture/repo"},"name":"CI","html_url":"https://github.com/fixture/repo/actions/runs/42","updated_at":observed.to_rfc3339()});
        fs::write(root.join("detail.json"), detail.to_string()).unwrap();
        let gh = root.join("bin/gh");
        fs::write(&gh, format!("#!/bin/sh\nif [ \"$1\" = --version ]; then echo 'gh version 2.98.0'; exit 0; fi\nexec /bin/cat '{}'\n", root.join("detail.json").display())).unwrap();
        fs::set_permissions(&gh, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(
            crate::exec_env::resolve_executable("gh").path(),
            gh.to_str()
        );
        let app = mock_builder()
            .manage(RpcGlobalState::new())
            .manage(crate::session_id_ops::SessionIdState::default())
            .manage(crate::tool_boundary_guard::ToolBoundaryGuardState::default())
            .build(mock_context(noop_assets()))
            .unwrap();
        app.state::<crate::tool_boundary_guard::ToolBoundaryGuardState>()
            .publish(&root.join("cache"), false)
            .unwrap();
        let mut environment = environment;
        environment.push(EnvVarGuard::set("PIVAN_CI_RECOVERY_FIXTURE_TASK", &task));
        Self {
            _temp: temp,
            root,
            workspace,
            task,
            history,
            app,
            _env: environment,
            _roots: roots,
        }
    }
    fn change(&self, f: impl FnOnce(&mut Value)) {
        let mut v = read(&self.task.join("kanban.json")).unwrap();
        f(&mut v);
        storage::write(&self.task.join("kanban.json"), &v).unwrap();
    }
    fn start(&self) {
        crate::transport::pi_rpc_start_session_inner(
            "original".into(),
            None,
            Some(self.history.clone()),
            Some(PiRpcShellContextInput {
                task_path: Some(self.task.to_string_lossy().into()),
                ..Default::default()
            }),
            crate::transport::StartAuthority::default(),
            self.app.handle().clone(),
            self.app.state(),
        )
        .unwrap();
        self.change(|v| v["scheduler"]["runState"] = json!("running"));
    }
    fn start_and_stop(&self) {
        self.start();
        // Exercise generated input -> actual Pi subprocess -> authoritative native
        // settlement. No direct seal call or fabricated native grant in the test.
        crate::transport::pi_rpc_send_input(
            "original".into(),
            "ci-stop".into(),
            None,
            Some(false),
            self.app.state(),
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !storage::Store::inspect()
            .unwrap()
            .get(&self.history)
            .is_some_and(|s| s.state == "queued")
        {
            assert!(
                Instant::now() < deadline,
                "Original worker did not produce a native CI-stop receipt"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        self.wait_quiet();
        // The receipt is visible just before the asynchronous settlement writer
        // releases its flock. Wait for that existing bounded setup boundary,
        // not merely notification quiet, before tests acquire the ledger.
        loop {
            match storage::Store::open() {
                Ok(_) => break,
                Err(error) if error == "Recovery ledger busy; defer" => {
                    assert!(
                        Instant::now() < deadline,
                        "Settlement writer did not release"
                    );
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(error) => panic!("Settlement ledger unavailable: {error}"),
            }
        }
    }
    fn snapshot(&self) -> pivan_domain::remote_ci::RemoteCiMonitorSnapshot {
        let store = storage::Store::inspect().unwrap();
        let stop = &store[&self.history];
        let f = &stop.failures[0];
        let metadata = read(&self.task.join("kanban.json")).unwrap();
        let original = metadata["remoteCi"]["runHistory"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["runId"] == f.candidate.run_id && row["attempt"] == f.attempt)
            .unwrap()
            .clone();
        pivan_domain::remote_ci::snapshot_from_raw(
            pivan_domain::remote_ci::RemoteCiMonitorStartRequest {
                workspace_root: self.workspace.to_string_lossy().into(),
                interval_ms: None,
            },
            "now".into(),
            json!({"failed":1,"items":[{"path":self.task.join("kanban.json"),"runHistory":metadata["remoteCi"]["runHistory"],"effectiveHistory":[original],"recoveryEvidence":[{"original":original,"effective":original,"decision":"failure"}]}]}),
        )
    }
    fn observe(&self) -> Result<(), String> {
        observe_inner(self.app.handle(), &AtomicBool::new(false), &self.snapshot())
    }
    fn wait_quiet(&self) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !self
            .app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .get("original")
            .is_some_and(|h| h.notification.quiet())
        {
            assert!(Instant::now() < deadline, "Recovery turn did not settle");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn count(&self) -> usize {
        fs::read_to_string(self.root.join("requests.jsonl"))
            .unwrap_or_default()
            .lines()
            .filter(|l| {
                let v = serde_json::from_str::<Value>(l).unwrap();
                v["type"] == "prompt" && v["message"] != "ci-stop"
            })
            .count()
    }
    fn disconnect(&self) {
        let pid = self.app.state::<RpcGlobalState>().0.lock().unwrap()["original"].child_pid;
        // External Pi-process exit, not an operator Stop/Close command.
        unsafe {
            libc::kill(pid as i32, libc::SIGTERM);
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while self
            .app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .contains_key("original")
        {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn close(&self) {
        let pid = self
            .app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .get("original")
            .map(|h| h.child_pid);
        if pid.is_none() {
            return;
        }
        crate::transport::pi_rpc_close_session_inner(
            "original".into(),
            self.app.handle().clone(),
            self.app.state(),
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while unsafe { libc::kill(pid.unwrap() as i32, 0) } == 0 {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.close();
    }
}

#[test]
fn live_native_grant_recovers_once_without_notification_or_operator_authority() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
    let metadata = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(metadata["scheduler"]["runState"], "running");
    assert_eq!(metadata["scheduler"]["runId"], "fixture-run");
    assert_eq!(metadata["scheduler"]["piSessionPath"], f.history);
    assert_eq!(
        storage::Store::inspect().unwrap()[&f.history].state,
        "accepted"
    );
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
}

#[test]
fn disconnected_native_grant_resumes_exact_history_and_preserves_name_once() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    f.disconnect();
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
    f.wait_quiet();
    let data =
        crate::ci_notifications::snapshot(&f.app.state::<RpcGlobalState>(), "original").unwrap();
    assert_eq!(data["sessionFile"], f.history);
    assert_eq!(data["sessionName"], "Original implementation");
    assert_eq!(
        storage::Store::inspect().unwrap()[&f.history].state,
        "accepted"
    );
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
}

#[test]
fn recovery_excludes_cooperative_writers_during_recipient_confirmation() {
    let _env = env_guard();
    for disconnected in [false, true] {
        let f = Fixture::new();
        f.start_and_stop();
        if disconnected {
            f.disconnect();
        }
        fs::write(f.root.join("probe-recovery-writer"), "").unwrap();
        f.observe().unwrap();
        assert!(fs::read_to_string(f.root.join("recovery-writer-result"))
            .unwrap()
            .contains("Task state writer busy"));
        assert_eq!(f.count(), 1);
        assert_eq!(
            storage::Store::inspect().unwrap()[&f.history].state,
            "accepted"
        );
    }
}

#[test]
fn existing_writer_defers_before_claim_or_budget_without_mutation() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let path = f.task.join("kanban.json");
    let before = fs::read(&path).unwrap();
    let lease = crate::task_resource_fence::admit(&f.workspace).unwrap();
    lease.record_write(&f.workspace, &path).unwrap();
    assert!(f.observe().is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
    let record = storage::Store::inspect().unwrap()[&f.history].clone();
    assert_eq!(record.state, "queued");
    assert!(record.episode.attempts.is_empty());
    assert_eq!(f.count(), 0);
    drop(lease);
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
}

#[test]
fn saved_gates_identity_and_terminal_states_preserve_task_bytes() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let original = read(&f.task.join("kanban.json")).unwrap();
    for (pointer, value) in [
        ("/scheduler/pauseRequested", json!(true)),
        ("/scheduler/stopRequested", json!(true)),
        ("/scheduler/runState", json!("cancelled")),
        ("/scheduler/runState", json!("needs-operator")),
        ("/scheduler/runId", json!("foreign")),
        ("/scheduler/piSessionPath", json!("/foreign")),
        ("/hitlGates/reviewPr", json!(true)),
        ("/ownerSession", json!("foreign-owner")),
        ("/allowedActions", json!(["read-only"])),
        ("/guardrails", json!([{"status":"failed"}])),
        ("/substate", json!("Validation failed")),
    ] {
        let mut value_metadata = original.clone();
        *value_metadata.pointer_mut(pointer).unwrap() = value;
        storage::write(&f.task.join("kanban.json"), &value_metadata).unwrap();
        let bytes = fs::read(f.task.join("kanban.json")).unwrap();
        assert!(f.observe().is_err(), "{pointer}");
        assert_eq!(f.count(), 0);
        assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), bytes);
    }
    storage::write(&f.task.join("kanban.json"), &original).unwrap();
    fs::write(
        f.task.join("checklist.md"),
        "# Task T0001\n## Status: ✅ Done\n",
    )
    .unwrap();
    assert!(f.observe().is_err());
    assert_eq!(f.count(), 0);
}

#[test]
fn manual_resume_claim_excludes_automatic_delivery_without_task_mutation() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let token = crate::kanban_start::claim(&f.workspace, f.task.to_str().unwrap(), None).unwrap();
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    assert!(f.observe().is_err());
    assert_eq!(f.count(), 0);
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    crate::kanban_start::claim(&f.workspace, f.task.to_str().unwrap(), Some(&token)).unwrap();
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
}

#[test]
fn uncertain_send_retains_failure_and_claim_without_replay() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    fs::write(f.root.join("notification-disconnect"), "fixture").unwrap();
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
    assert_eq!(
        storage::Store::inspect().unwrap()[&f.history].state,
        "uncertain"
    );
    assert_eq!(
        read(&f.task.join("kanban.json")).unwrap()["scheduler"]["runState"],
        "failed"
    );
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
    assert!(crate::kanban_start::claim(&f.workspace, f.task.to_str().unwrap(), None).is_err());
}

#[test]
fn saved_stop_gate_and_changed_source_never_send_or_clear_failure() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    f.change(|v| v["scheduler"]["stopRequested"] = json!(true));
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    assert!(f.observe().is_err());
    assert_eq!(f.count(), 0);
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    f.change(|v| v["scheduler"]["stopRequested"] = Value::Null);
    fs::write(f.root.join("worktrees/repo/source.txt"), "changed").unwrap();
    assert!(f.observe().is_err());
    assert_eq!(f.count(), 0);
}

#[test]
fn operator_revocation_survives_ledger_contention_and_cannot_be_resealed() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    let store = storage::Store::open().unwrap();
    let channel = f.app.state::<RpcGlobalState>().0.lock().unwrap()["original"]
        .start_channel
        .clone()
        .unwrap();
    channel
        .lock()
        .unwrap()
        .operator_input("Stop automatic recovery; operator is taking over")
        .unwrap();
    drop(store);
    assert!(f.observe().is_err());
    assert_eq!(f.count(), 0);
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
}

#[test]
fn live_original_pid_refuses_a_second_manual_worker_even_before_recovery_claim() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    assert!(refuse_competing_start(f.task.to_str()).is_err());
    f.disconnect();
    assert!(refuse_competing_start(f.task.to_str()).is_ok());
}

#[test]
fn resolved_evidence_survives_busy_deferral_after_active_request_retirement() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let mut snapshot = f.snapshot();
    let mut replacement = snapshot.raw["items"][0]["recoveryEvidence"][0]["original"].clone();
    replacement["runId"] = json!(43);
    replacement["status"] = json!("completed");
    replacement["conclusion"] = json!("success");
    replacement["checks"][0]["conclusion"] = json!("success");
    replacement["coverage"]["createdAt"] = json!(chrono::Utc::now().to_rfc3339());
    snapshot.raw["items"][0]["recoveryEvidence"][0]["effective"] = replacement.clone();
    snapshot.raw["items"][0]["recoveryEvidence"][0]["decision"] = json!("success");
    f.change(|v| {
        v["remoteCi"]["runHistory"]
            .as_array_mut()
            .unwrap()
            .push(replacement);
        v["remoteCi"]["activeRequests"] = json!([]);
    });
    snapshot.raw["items"][0]["runHistory"] =
        read(&f.task.join("kanban.json")).unwrap()["remoteCi"]["runHistory"].clone();
    snapshot.raw["items"][0]["effectiveHistory"] =
        json!([snapshot.raw["items"][0]["recoveryEvidence"][0]["effective"].clone()]);
    f.app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .get_mut("original")
        .unwrap()
        .notification
        .busy = true;
    observe_inner(f.app.handle(), &AtomicBool::new(false), &snapshot).unwrap();
    assert_eq!(f.count(), 0);
    assert!(!storage::Store::inspect().unwrap()[&f.history]
        .evidence
        .is_empty());
    f.app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .get_mut("original")
        .unwrap()
        .notification
        .busy = false;
    snapshot.raw["items"][0]["recoveryEvidence"] = json!([]);
    observe_inner(f.app.handle(), &AtomicBool::new(false), &snapshot).unwrap();
    assert_eq!(f.count(), 1);
    assert!(storage::Store::inspect().unwrap()[&f.history]
        .episode
        .attempts
        .is_empty());
}

#[test]
fn provider_failure_time_not_seal_time_starts_the_episode() {
    let _env = env_guard();
    let f = Fixture::new();
    let mut detail = read(&f.root.join("detail.json")).unwrap();
    let failure_time = chrono::Utc::now().timestamp() - 120;
    detail["updated_at"] = json!(chrono::DateTime::from_timestamp(failure_time, 0)
        .unwrap()
        .to_rfc3339());
    storage::write(&f.root.join("detail.json"), &detail).unwrap();
    f.start_and_stop();
    assert_eq!(
        storage::Store::inspect().unwrap()[&f.history]
            .episode
            .started_at,
        failure_time
    );
}

#[test]
fn missing_protocol_never_backfills_a_failed_worker_grant() {
    let _env = env_guard();
    let f = Fixture::new();
    let runtime = f.root.join("old-runtime");
    fs::create_dir_all(&runtime).unwrap();
    for name in ["task-start-protocol.json", "task-identity-protocol.json"] {
        fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../tools/pivan-harness/runtime")
                .join(name),
            runtime.join(name),
        )
        .unwrap();
    }
    let _runtime = EnvVarGuard::set("PIVAN_HARNESS_RUNTIME_ROOT", runtime);
    f.start();
    crate::transport::pi_rpc_send_input(
        "original".into(),
        "ci-stop".into(),
        None,
        Some(false),
        f.app.state(),
    )
    .unwrap();
    f.wait_quiet();
    assert!(storage::Store::inspect().unwrap().is_empty());
    assert_eq!(
        read(&f.task.join("kanban.json")).unwrap()["scheduler"]["runState"],
        "failed"
    );
    assert_eq!(f.count(), 0);
}

#[test]
fn explicit_close_revokes_even_while_an_observer_holds_the_ledger() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let store = storage::Store::open().unwrap();
    f.close();
    drop(store);
    assert!(f.observe().is_err());
    assert_eq!(f.count(), 0);
}

#[test]
fn outstanding_question_defers_without_claim_or_task_mutation() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    f.app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .get_mut("original")
        .unwrap()
        .notification
        .question = true;
    f.observe().unwrap();
    assert_eq!(f.count(), 0);
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    let store = storage::Store::inspect().unwrap();
    assert_eq!(store[&f.history].state, "queued");
    assert!(store[&f.history].episode.attempts.is_empty());
}

#[test]
fn stale_observer_snapshot_does_not_admit_after_canonical_evidence_changes() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    let snapshot = f.snapshot();
    f.change(|v| {
        let mut row = v["remoteCi"]["runHistory"][0].clone();
        row["runId"] = json!(44);
        v["remoteCi"]["runHistory"]
            .as_array_mut()
            .unwrap()
            .push(row);
    });
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    observe_inner(f.app.handle(), &AtomicBool::new(false), &snapshot).unwrap();
    assert_eq!(f.count(), 0);
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
}

#[test]
fn interrupted_claim_commit_and_uncertain_receipts_never_spawn_or_replay() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    f.disconnect();
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    for retained in ["claimed", "committing", "uncertain"] {
        let mut store = storage::Store::open().unwrap();
        store.records.get_mut(&f.history).unwrap().state = retained.into();
        store.save().unwrap();
        drop(store);
        f.observe().unwrap();
        assert_eq!(f.count(), 0);
        assert!(refuse_competing_start(f.task.to_str()).is_err());
        assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    }
}

#[test]
fn definite_rejection_releases_claim_but_never_automatically_replays() {
    let _env = env_guard();
    let f = Fixture::new();
    f.start_and_stop();
    fs::write(f.root.join("notification-reject"), "fixture").unwrap();
    f.observe().unwrap();
    assert_eq!(
        storage::Store::inspect().unwrap()[&f.history].state,
        "rejected"
    );
    assert_eq!(
        read(&f.task.join("kanban.json")).unwrap()["scheduler"]["runState"],
        "failed"
    );
    let token = crate::kanban_start::claim(&f.workspace, f.task.to_str().unwrap(), None).unwrap();
    crate::kanban_start::claim(&f.workspace, f.task.to_str().unwrap(), Some(&token)).unwrap();
    assert!(refuse_competing_start(f.task.to_str()).is_err()); // Original worker still exists.
    f.observe().unwrap();
    assert_eq!(f.count(), 1);
}

#[test]
fn retained_receipt_survives_native_state_recreation_without_new_history() {
    let _env = env_guard();
    let mut f = Fixture::new();
    f.start_and_stop();
    f.disconnect();
    let replacement = mock_builder()
        .manage(RpcGlobalState::new())
        .manage(crate::session_id_ops::SessionIdState::default())
        .manage(crate::tool_boundary_guard::ToolBoundaryGuardState::default())
        .build(mock_context(noop_assets()))
        .unwrap();
    replacement
        .state::<crate::tool_boundary_guard::ToolBoundaryGuardState>()
        .publish(&f.root.join("cache"), false)
        .unwrap();
    drop(std::mem::replace(&mut f.app, replacement));
    f.observe().unwrap();
    f.wait_quiet();
    assert_eq!(f.count(), 1);
    let data =
        crate::ci_notifications::snapshot(&f.app.state::<RpcGlobalState>(), "original").unwrap();
    assert_eq!(data["sessionFile"], f.history);
    assert_eq!(
        storage::Store::inspect().unwrap()[&f.history]
            .episode
            .attempts
            .len(),
        1
    );
}
