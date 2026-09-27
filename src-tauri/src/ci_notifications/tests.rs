use super::*;
use crate::test_support::{env_guard, EnvVarGuard, IsolatedWorkspaceRootGuard};
use std::os::unix::fs::PermissionsExt;
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

struct Fixture {
    _temp: tempfile::TempDir,
    root: PathBuf,
    workspace: PathBuf,
    task: PathBuf,
    history: String,
    app: tauri::App<MockRuntime>,
    _environment: Vec<EnvVarGuard>,
    _roots: IsolatedWorkspaceRootGuard,
}

impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("scenario");
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        let prepared = Command::new("python3")
            .arg(manifest.join("test-fixtures/pi_error_rpc_driver.py"))
            .arg("--prepare")
            .arg(&root)
            .output()
            .unwrap();
        assert!(
            prepared.status.success(),
            "{}",
            String::from_utf8_lossy(&prepared.stderr)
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
        let task = workspace.join("epics/E0005-fixture/T0001-notification");
        fs::create_dir_all(&task).unwrap();
        let history =
            pi_rpc_ops::build_kanban_session_path(task.to_str().unwrap(), "fixture-run", 1)
                .unwrap();
        fs::create_dir_all(Path::new(&history).parent().unwrap()).unwrap();
        let entries = [
            serde_json::json!({"type":"session","version":3,"id":"preserved-id","cwd":workspace}),
            serde_json::json!({"type":"session_info","name":"Preserved implementation"}),
            serde_json::json!({"type":"message","message":{"role":"user","content":format!("Task path: {}\nRun ID: fixture-run",task.display())}}),
            serde_json::json!({"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"Done. Please review."}]}}),
        ];
        fs::write(
            &history,
            entries.iter().map(|e| format!("{e}\n")).collect::<String>(),
        )
        .unwrap();
        let request = serde_json::json!({"requestId":"r1","taskId":"T0001","taskPath":task,
            "state":"failed","repository":{"owner":"fixture","name":"repo"},"workflow":{"name":"CI"},
            "lastObservation":{"runId":42,"headSha":"abc","status":"completed","conclusion":"failure","error":null}});
        let metadata = serde_json::json!({"schemaVersion":1,"currentLane":"Done","substate":"Complete",
            "scheduler":{"runId":"fixture-run","runState":"succeeded","piSession":"original cockpit:1","piSessionPath":history},
            "hitlGates":{"reviewPr":false},"remoteCi":{"activeRequests":[request.clone(),request],"runHistory":[]}});
        fs::write(task.join("kanban.json"), metadata.to_string()).unwrap();
        fs::write(task.join("checklist.md"), "# Fixture\n## Status: ✅ Done\n").unwrap();
        let detail = serde_json::json!({"id":42,"run_attempt":1,"head_sha":"abc","status":"completed","conclusion":"failure",
            "repository":{"full_name":"fixture/repo"},"name":"CI","html_url":"https://github.com/fixture/repo/actions/runs/42"});
        fs::write(root.join("detail.json"), detail.to_string()).unwrap();
        let gh = root.join("bin/gh");
        fs::write(
            &gh,
            format!(
                "#!/bin/sh\nif [ \"$1\" = --version ]; then echo 'gh version 2.98.0'; exit 0; fi\nexec /bin/cat '{}'\n",
                root.join("detail.json").display()
            ),
        )
        .unwrap();
        fs::set_permissions(&gh, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(
            crate::exec_env::resolve_executable("gh").path(),
            gh.to_str(),
            "fixture must not call a real GitHub CLI"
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
        Self {
            _temp: temp,
            root,
            workspace,
            task,
            history,
            app,
            _environment: environment,
            _roots: roots,
        }
    }
    fn start(&self) -> u32 {
        crate::transport::pi_rpc_start_session_inner(
            "original".into(),
            None,
            Some(self.history.clone()),
            Some(PiRpcShellContextInput {
                task_path: Some(self.task.to_string_lossy().into_owned()),
                ..Default::default()
            }),
            crate::transport::StartAuthority::default(),
            self.app.handle().clone(),
            self.app.state(),
        )
        .unwrap()
    }
    fn observe(&self) {
        let request = pivan_domain::remote_ci::RemoteCiMonitorStartRequest {
            workspace_root: self.workspace.to_string_lossy().into_owned(),
            interval_ms: None,
        };
        let snapshot = pivan_domain::remote_ci::snapshot_from_raw(
            request,
            "now".into(),
            serde_json::json!({"failed":1,"items":[{"path":self.task.join("kanban.json")}]}),
        );
        observe_inner(self.app.handle(), &AtomicBool::new(false), &snapshot).unwrap();
    }
    fn count(&self) -> usize {
        fs::read_to_string(self.root.join("requests.jsonl"))
            .unwrap_or_default()
            .lines()
            .filter(|line| serde_json::from_str::<Value>(line).unwrap()["type"] == "prompt")
            .count()
    }
    fn wait_quiet(&self, rpc: &str) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !self
            .app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .get(rpc)
            .is_some_and(|h| h.notification.quiet())
        {
            assert!(Instant::now() < deadline, "session did not settle");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn close(&self, rpc: &str) {
        let pid = self
            .app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .get(rpc)
            .map(|h| h.child_pid);
        crate::transport::pi_rpc_close_session_inner(
            rpc.into(),
            self.app.handle().clone(),
            self.app.state(),
        )
        .unwrap();
        if let Some(pid) = pid {
            let deadline = Instant::now() + Duration::from_secs(5);
            while unsafe { libc::kill(pid as i32, 0) } == 0 {
                assert!(Instant::now() < deadline, "child did not exit");
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let ids: Vec<_> = self
            .app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        for id in ids {
            self.close(&id);
        }
    }
}

#[test]
fn closed_done_history_requires_readiness_then_resumes_once_and_preserves_task_bytes() {
    let _env = env_guard();
    let fixture = Fixture::new();
    let original = fs::read(fixture.task.join("kanban.json")).unwrap();
    fixture.observe();
    assert_eq!(fixture.count(), 0);
    assert!(fixture
        .app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .is_empty());
    assert_eq!(
        store()
            .unwrap()
            .ledger
            .records
            .values()
            .next()
            .unwrap()
            .state,
        "queued"
    );
    fixture.start();
    mark_ready(fixture.app.handle(), "original").unwrap();
    fixture.close("original");
    fixture.observe();
    let (rpc, status) = {
        let s = store().unwrap();
        let record = s.ledger.records.values().next().unwrap();
        (record.rpc.clone().unwrap(), record.state.clone())
    };
    assert_eq!(status, "accepted");
    fixture.wait_quiet(&rpc);
    assert_eq!(fixture.count(), 1);
    {
        let state = fixture.app.state::<RpcGlobalState>();
        let sessions = state.0.lock().unwrap();
        let handle = &sessions[&rpc];
        assert!(handle.resource_lease.is_some());
        assert!(handle.start_channel.is_none());
        assert!(handle.successor_channel.is_none());
        assert!(handle.task_created_channel.is_none());
    }
    fixture.observe();
    assert_eq!(fixture.count(), 1);
    fixture.close(&rpc);
    fixture.observe(); // New observer/store lifetime, same durable accepted identity.
    assert!(fixture
        .app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .is_empty());
    assert_eq!(fixture.count(), 1);
    assert_eq!(
        fs::read(fixture.task.join("kanban.json")).unwrap(),
        original
    );
    assert_eq!(
        fs::read_to_string(fixture.task.join("checklist.md")).unwrap(),
        "# Fixture\n## Status: ✅ Done\n"
    );
}

#[test]
fn live_delivery_defers_busy_changed_owner_recovery_and_new_attempt_until_rearmed() {
    let _env = env_guard();
    let fixture = Fixture::new();
    fixture.start();
    mark_ready(fixture.app.handle(), "original").unwrap();
    let state = fixture.app.state::<RpcGlobalState>();
    state
        .0
        .lock()
        .unwrap()
        .get_mut("original")
        .unwrap()
        .notification
        .question = true;
    fixture.observe();
    assert_eq!(fixture.count(), 0);
    assert!(mark_ready(fixture.app.handle(), "original").is_err());
    state
        .0
        .lock()
        .unwrap()
        .get_mut("original")
        .unwrap()
        .notification
        .question = false;
    state
        .0
        .lock()
        .unwrap()
        .get_mut("original")
        .unwrap()
        .task_path = Some("/foreign".into());
    fixture.observe();
    assert_eq!(fixture.count(), 0);
    state
        .0
        .lock()
        .unwrap()
        .get_mut("original")
        .unwrap()
        .task_path = Some(fixture.task.to_string_lossy().into_owned());
    let mut detail = read_json(&fixture.root.join("detail.json")).unwrap();
    detail["conclusion"] = serde_json::json!("success");
    fs::write(fixture.root.join("detail.json"), detail.to_string()).unwrap();
    fixture.observe();
    assert_eq!(fixture.count(), 0);
    detail["conclusion"] = serde_json::json!("failure");
    fs::write(fixture.root.join("detail.json"), detail.to_string()).unwrap();
    fixture.observe();
    fixture.wait_quiet("original");
    assert_eq!(fixture.count(), 1);
    detail["run_attempt"] = serde_json::json!(2);
    fs::write(fixture.root.join("detail.json"), detail.to_string()).unwrap();
    fixture.observe();
    assert_eq!(fixture.count(), 1); // Notification changed history; old readiness is not blanket consent.
    mark_ready(fixture.app.handle(), "original").unwrap();
    fixture.observe();
    fixture.wait_quiet("original");
    assert_eq!(fixture.count(), 2);
}

#[test]
fn fresh_explicit_readiness_allows_a_later_closed_resume_but_never_replays_receipts() {
    let _env = env_guard();
    let fixture = Fixture::new();
    fixture.start();
    mark_ready(fixture.app.handle(), "original").unwrap();
    fixture.close("original");
    fixture.observe();
    let rpc = store()
        .unwrap()
        .ledger
        .records
        .values()
        .next()
        .unwrap()
        .rpc
        .clone()
        .unwrap();
    fixture.wait_quiet(&rpc);
    assert!(store().unwrap().ledger.ready.is_empty());
    mark_ready(fixture.app.handle(), &rpc).unwrap();
    assert!(store().unwrap().ledger.resumes.is_empty());
    fixture.close(&rpc);
    fixture.observe();
    assert_eq!(fixture.count(), 1);
    let mut detail = read_json(&fixture.root.join("detail.json")).unwrap();
    detail["run_attempt"] = serde_json::json!(2);
    fs::write(fixture.root.join("detail.json"), detail.to_string()).unwrap();
    fixture.observe();
    assert_eq!(fixture.count(), 2);
    assert_eq!(
        store()
            .unwrap()
            .ledger
            .records
            .values()
            .filter(|record| record.state == "accepted")
            .count(),
        2
    );
}

#[test]
fn missing_history_never_spawns_a_replacement() {
    let _env = env_guard();
    let fixture = Fixture::new();
    fixture.start();
    mark_ready(fixture.app.handle(), "original").unwrap();
    fixture.close("original");
    fs::remove_file(&fixture.history).unwrap();
    fixture.observe();
    assert!(fixture
        .app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .is_empty());
    assert!(!Path::new(&fixture.history).exists());
    assert_eq!(fixture.count(), 0);
    assert!(store().unwrap().ledger.resumes.is_empty());
}

#[test]
fn another_observer_cannot_resume_a_still_owned_history_and_disposal_sends_nothing() {
    let _env = env_guard();
    let fixture = Fixture::new();
    fixture.start();
    mark_ready(fixture.app.handle(), "original").unwrap();
    let second = mock_builder()
        .manage(RpcGlobalState::new())
        .manage(crate::session_id_ops::SessionIdState::default())
        .build(mock_context(noop_assets()))
        .unwrap();
    let request = pivan_domain::remote_ci::RemoteCiMonitorStartRequest {
        workspace_root: fixture.workspace.to_string_lossy().into_owned(),
        interval_ms: None,
    };
    let snapshot = pivan_domain::remote_ci::snapshot_from_raw(
        request,
        "now".into(),
        serde_json::json!({"failed":1,"items":[{"path":fixture.task.join("kanban.json")}]}),
    );
    observe_inner(second.handle(), &AtomicBool::new(false), &snapshot).unwrap();
    assert!(second
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .is_empty());
    assert!(store().unwrap().ledger.resumes.is_empty());
    observe_inner(fixture.app.handle(), &AtomicBool::new(true), &snapshot).unwrap();
    assert_eq!(fixture.count(), 0);
    // A conversational update not observed by this app still invalidates persisted readiness.
    use std::io::Write;
    writeln!(fs::OpenOptions::new().append(true).open(&fixture.history).unwrap(), "{}", serde_json::json!({"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"Please approve."}]}})).unwrap();
    fixture.observe();
    assert_eq!(fixture.count(), 0);
}

#[test]
fn disconnect_after_send_is_uncertain_and_restart_does_not_resend() {
    let _env = env_guard();
    let fixture = Fixture::new();
    fixture.start();
    mark_ready(fixture.app.handle(), "original").unwrap();
    fs::write(fixture.root.join("notification-disconnect"), "").unwrap();
    fixture.observe();
    assert_eq!(
        store()
            .unwrap()
            .ledger
            .records
            .values()
            .next()
            .unwrap()
            .state,
        "uncertain"
    );
    fixture.observe();
    assert_eq!(fixture.count(), 1);
    assert!(store().unwrap().ledger.resumes.is_empty());
}

#[test]
fn rejected_transport_is_not_delivery_and_never_blindly_retried() {
    let _env = env_guard();
    let fixture = Fixture::new();
    fixture.start();
    mark_ready(fixture.app.handle(), "original").unwrap();
    fs::write(fixture.root.join("notification-reject"), "").unwrap();
    fixture.observe();
    assert_eq!(
        store()
            .unwrap()
            .ledger
            .records
            .values()
            .next()
            .unwrap()
            .state,
        "rejected"
    );
    fixture.observe();
    assert_eq!(fixture.count(), 1);
}
