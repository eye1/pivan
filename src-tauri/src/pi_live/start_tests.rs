//! Connected characterization of registry observations and the native launch boundary.
use super::*;
use crate::test_support::{env_guard, IsolatedWorkspaceRootGuard};
use pivan_application::pi_live::Startup;
use serde_json::json;
use std::os::unix::{fs::PermissionsExt, process::CommandExt};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

struct Fixture {
    root: tempfile::TempDir,
    workspace: PathBuf,
    target: PathBuf,
    channel: Arc<Mutex<crate::task_start::Channel>>,
    app: tauri::App<MockRuntime>,
    owner: std::process::Child,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        fs::write(workspace.join("README.md"), "Disposable native fixture").unwrap();
        fs::write(workspace.join("AGENTS.md"), "Disposable native fixture").unwrap();
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        let target = workspace.join("epics/E0005-test/T0002-target");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("checklist.md"), "## Status: 🟡 Not started\n").unwrap();
        fs::write(target.join("kanban.json"), "{\"scheduler\":null}").unwrap();
        fs::create_dir(workspace.join("runtime")).unwrap();
        fs::write(
            workspace.join("runtime/task-start-protocol.json"),
            "{\"taskStart\":1}",
        )
        .unwrap();
        fs::create_dir(workspace.join(".test-bin")).unwrap();
        let helper = workspace.join(".test-bin/pivan-harness");
        fs::write(&helper, "#!/usr/bin/env python3\nimport json,sys,pathlib\nr=json.load(sys.stdin)\nif pathlib.Path(r['workspace'],'blocked').exists(): sys.exit(1)\nprint(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result={'digest':'a'*64},effects=[],error=None)))\n").unwrap();
        fs::set_permissions(helper, fs::Permissions::from_mode(0o755)).unwrap();
        let mut channel = crate::task_start::Channel::provision(
            &workspace.join("channels"),
            &workspace,
            "caller",
            None,
            None,
            &workspace.join("runtime"),
        )
        .unwrap()
        .unwrap();
        channel
            .operator_input("Please start the fixture target")
            .unwrap();
        let operator = fs::read_dir(&channel.directory)
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| {
                p.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("operator-")
            })
            .unwrap();
        let operator: JsonValue = serde_json::from_slice(&fs::read(operator).unwrap()).unwrap();
        let id = "a".repeat(64);
        fs::write(channel.directory.join(format!("request-{id}.json")), json!({
            "taskStart":1,"id":id,"operatorMessageId":operator["id"],
            "target":target,"targetIdentity":crate::task_successor::directory_identity(&target).unwrap(),
            "action":"start","snapshot":[]
        }).to_string()).unwrap();
        let app = mock_builder()
            .manage(RpcGlobalState::new())
            .build(mock_context(noop_assets()))
            .unwrap();
        let mut owner = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let state = app.state::<RpcGlobalState>();
        register_session_handle(
            "caller",
            &state.0,
            owner.stdin.take().unwrap(),
            owner.id(),
            None,
        )
        .unwrap();
        let channel = Arc::new(Mutex::new(channel));
        state
            .0
            .lock()
            .unwrap()
            .get_mut("caller")
            .unwrap()
            .start_channel = Some(channel.clone());
        Self {
            root,
            workspace,
            target,
            channel,
            app,
            owner,
        }
    }

    fn claim(&self) {
        let result = tauri::async_runtime::block_on(crate::task_start_ops::task_start_operation(
            "caller".into(),
            "a".repeat(64),
            "claim".into(),
            None,
            self.app.state(),
        ))
        .unwrap();
        assert_eq!(result["status"], "claimed", "{result}");
        fs::write(self.target.join("kanban.json"), json!({"scheduler":{"runState":"preflight","piSession":"next","piSessionPath":"/fixture/next.jsonl"}}).to_string()).unwrap();
    }

    fn launch(
        &self,
        claim: Option<&crate::task_start::StartClaim>,
        successor: Option<&str>,
        command: Command,
    ) -> Result<std::process::Child, String> {
        let state = self.app.state::<RpcGlobalState>();
        let mut startup = NativeStartup {
            session_id: "next",
            session_prompt: None,
            startup: PiRpcStartup {
                session_file_path: Some("/fixture/next.jsonl"),
                successor_request_id: successor,
                task_start_claim: claim,
                notification_only: false,
                recovery_grant: None,
            },
            shell_context: Some(PiRpcShellContextInput {
                task_path: Some(self.target.to_string_lossy().into_owned()),
                ..Default::default()
            }),
            app_handle: self.app.handle().clone(),
            state: state.0.clone(),
            numeric_id: 1,
            workspace_root: self.workspace.clone(),
        };
        let lease = crate::task_resource_fence::admit(&self.workspace).unwrap();
        startup.launch(
            &lease,
            &mut PreparedSession {
                command,
                // /bin/cat is a transport fixture, not a compatible Pi runtime.
                retention_scoped: false,
                shell_context_path: self.workspace.join("unused-context"),
                task_created_channel: None,
                successor_channel: None,
                start_channel: None,
            },
        )
    }

    fn cat() -> Command {
        let mut command = Command::new("/bin/cat");
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .process_group(0);
        command
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        stop_child(&mut self.owner);
    }
}

#[test]
fn native_start_commands_release_registry_before_channel_work_and_pin_wire_shape() {
    let _env = env_guard();
    let f = Fixture::new();
    let _roots = IsolatedWorkspaceRootGuard::set(&f.workspace, &f.root.path().join("home"));
    let state = f.app.state::<RpcGlobalState>();
    let channel = state.start_channel("caller").unwrap();
    assert!(Arc::ptr_eq(&channel, &f.channel));
    let mut held = channel.lock().unwrap();
    assert!(
        state.0.try_lock().is_ok(),
        "channel observations must release registry guard"
    );
    drop(held);
    let pending =
        tauri::async_runtime::block_on(crate::task_start_ops::task_start_pending(f.app.state()))
            .unwrap();
    assert_eq!(
        pending,
        json!([{"id":"a".repeat(64),"workspaceRoot":f.workspace,"rpcSessionId":"caller","kind":"start"}])
    );
    f.claim();
    // The exact native channel lock spans fresh validation, persistence and spawn.
    held = channel.lock().unwrap();
    let outcome = held
        .directory
        .join(format!("outcome-{}.json", "a".repeat(64)));
    held.launch(
        &"a".repeat(64),
        f.target.to_str().unwrap(),
        "next",
        "/fixture/next.jsonl",
        || {
            assert!(channel.try_lock().is_err());
            assert!(state.0.try_lock().is_ok());
            let value: JsonValue = serde_json::from_slice(&fs::read(&outcome).unwrap()).unwrap();
            assert_eq!(value["status"], "launching");
            let mut child = Fixture::cat().spawn().unwrap();
            stop_child(&mut child);
            Ok(())
        },
    )
    .unwrap();
    let authority: crate::transport::StartAuthority = serde_json::from_value(json!({
        "successorRequestId":"successor", "taskStartClaim":{"sessionId":"caller","requestId":"request"}
    })).unwrap();
    assert_eq!(
        serde_json::to_value(authority.task_start_claim.unwrap()).unwrap(),
        json!({"sessionId":"caller","requestId":"request"})
    );
    assert!(
        serde_json::from_value::<crate::transport::StartAuthority>(json!({"extra":true})).is_err()
    );
    assert!(serde_json::from_value::<crate::task_start::StartClaim>(
        json!({"sessionId":"caller","requestId":"request","approved":true})
    )
    .is_err());
}

#[test]
fn native_start_claim_precedes_successor_and_rechecks_fresh_consent_before_spawn() {
    let _env = env_guard();
    for case in [
        "valid",
        "invalidated",
        "removed",
        "missing-channel",
        "changed-request",
        "wrong-dispatcher",
        "readiness",
        "poisoned-channel",
        "poisoned-registry",
    ] {
        let f = Fixture::new();
        let _roots = IsolatedWorkspaceRootGuard::set(&f.workspace, &f.root.path().join("home"));
        f.claim();
        let state = f.app.state::<RpcGlobalState>();
        match case {
            "invalidated" => f.channel.lock().unwrap().invalidate(),
            "removed" => {
                state.0.lock().unwrap().remove("caller");
            }
            "missing-channel" => {
                state
                    .0
                    .lock()
                    .unwrap()
                    .get_mut("caller")
                    .unwrap()
                    .start_channel = None
            }
            "changed-request" => fs::write(
                f.channel
                    .lock()
                    .unwrap()
                    .directory
                    .join(format!("request-{}.json", "a".repeat(64))),
                "{}",
            )
            .unwrap(),
            "wrong-dispatcher" => fs::write(f.target.join("kanban.json"), "{}").unwrap(),
            "readiness" => fs::write(f.workspace.join("blocked"), "").unwrap(),
            "poisoned-channel" => {
                let channel = f.channel.clone();
                let _ = std::thread::spawn(move || {
                    let _guard = channel.lock().unwrap();
                    panic!("test poison");
                })
                .join();
            }
            "poisoned-registry" => {
                let state = state.0.clone();
                let _ = std::thread::spawn(move || {
                    let _guard = state.lock().unwrap();
                    panic!("test poison");
                })
                .join();
            }
            _ => {}
        }
        let checklist = fs::read(f.target.join("checklist.md")).unwrap();
        let metadata = fs::read(f.target.join("kanban.json")).unwrap();
        let directory = f
            .channel
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .directory
            .clone();
        let outcome_path = directory.join(format!("outcome-{}.json", "a".repeat(64)));
        let outcome = fs::read(&outcome_path).unwrap();
        let claim = crate::task_start::StartClaim {
            session_id: "caller".into(),
            request_id: "a".repeat(64),
        };
        // An invalid successor must never replace the supplied claim, on success or refusal.
        let result = f.launch(
            Some(&claim),
            Some("invalid-successor"),
            if case == "valid" {
                Fixture::cat()
            } else {
                Command::new("/must-not-spawn")
            },
        );
        if case == "valid" {
            let mut child = result.unwrap();
            stop_child(&mut child);
        } else {
            let error = result.unwrap_err();
            assert!(!error.contains("Failed to spawn pi"), "{case}: {error}");
            if matches!(case, "removed" | "missing-channel") {
                assert_eq!(error, "Task-start channel unavailable; upgrade app/runtime together or inspect preserved session");
            }
            if case == "invalidated" {
                assert_eq!(error, "Task-start consent invalidated");
            }
            assert_eq!(fs::read(outcome_path).unwrap(), outcome, "{case}");
        }
        assert_eq!(fs::read(f.target.join("checklist.md")).unwrap(), checklist);
        assert_eq!(fs::read(f.target.join("kanban.json")).unwrap(), metadata);
    }
}

#[test]
fn disconnected_handle_invalidates_cloned_native_channel_observations() {
    let _env = env_guard();
    let f = Fixture::new();
    let state = f.app.state::<RpcGlobalState>();
    let observation = state.start_channel("caller").unwrap();
    remove_session_handle(&state.0, "caller");
    assert!(state.start_channel("caller").is_err());
    assert!(observation
        .lock()
        .unwrap()
        .operation(&f.workspace, "claim", Some(&"a".repeat(64)), None)
        .is_err());
}

#[test]
fn native_start_failed_process_record_kills_and_reaps_only_owned_child() {
    use std::io::Read;
    use std::os::fd::AsRawFd;
    let _env = env_guard();
    let f = Fixture::new();
    let (mut reader, writer) = std::os::unix::net::UnixStream::pair().unwrap();
    let mut command = Fixture::cat();
    let fd = writer.as_raw_fd();
    // Async-signal-safe observation before exec makes the failed launch's PID deterministic.
    unsafe {
        command.pre_exec(move || {
            let pid = libc::getpid().to_ne_bytes();
            if libc::write(fd, pid.as_ptr().cast(), pid.len()) != pid.len() as isize {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    fs::write(f.workspace.join("tmp"), "deny receipt directory").unwrap();
    let error = f.launch(None, None, command).unwrap_err();
    reader
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut bytes = [0; 4];
    reader.read_exact(&mut bytes).unwrap();
    let pid = i32::from_ne_bytes(bytes);
    assert!(!error.is_empty());
    assert_eq!(
        unsafe { libc::kill(pid, 0) },
        -1,
        "failed recording left child alive"
    );
    assert_eq!(
        unsafe { libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG) },
        -1,
        "child was not reaped"
    );
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(libc::ECHILD)
    );
    assert_eq!(
        unsafe { libc::kill(f.owner.id() as i32, 0) },
        0,
        "unrelated caller must survive"
    );
}
