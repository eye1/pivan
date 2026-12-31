use super::super::*;
use crate::pi_rpc_ops::{live_process::register_session_handle, ownership::Ownership};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

struct Fixture {
    root: tempfile::TempDir,
    workspace: PathBuf,
    task: Option<PathBuf>,
    app: tauri::App<MockRuntime>,
    child: Child,
    reader: Option<std::thread::JoinHandle<()>>,
    identity: recovery::Shared,
}
impl Fixture {
    fn new(task: bool, mode: &str) -> Self {
        ONLINE.store(true, Ordering::Release);
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        std::fs::write(
            workspace.join("AGENTS.md"),
            "Disposable native recovery fixture",
        )
        .unwrap();
        std::fs::write(
            workspace.join("README.md"),
            "Disposable native recovery fixture",
        )
        .unwrap();
        std::fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        std::fs::write(workspace.join("mode"), mode).unwrap();
        let history = workspace.join("history.jsonl");
        std::fs::write(&history, "").unwrap();
        let task = task.then(|| {
            let path = workspace.join("epics/E0005-test/T0001-recovery");
            std::fs::create_dir_all(&path).unwrap();
            std::fs::write(path.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
            std::fs::write(path.join("kanban.json"), json!({"currentLane":"Coding", "substate":"Running", "hitlGates":{"reviewPr":false,"qaManualSmoke":false,"deployRelease":false}, "scheduler":{"runId":"run-1","runState":"preflight","piSession":"rpc-1","piSessionPath":history}}).to_string()).unwrap();
            path
        });
        let app = mock_builder()
            .manage(RpcGlobalState::new())
            .build(mock_context(noop_assets()))
            .unwrap();
        let mut child = Command::new("python3").args(["-u", "-c", r#"
import json,sys,pathlib
root=pathlib.Path(sys.argv[1])
dead_after_prompt=False
for line in sys.stdin:
    request=json.loads(line)
    with (root/'requests.jsonl').open('a') as f: f.write(line)
    kind=request['type']; mode=(root/'mode').read_text()
    if dead_after_prompt:
        assert kind=='get_state'
        sys.exit(0)
    if kind=='get_state':
        data={'sessionFile':str(root/('other.jsonl' if mode=='history-change' else 'history.jsonl')),'isStreaming':mode=='active','isCompacting':False,'pendingMessageCount':0,'model':{'provider':'fixture','id':'other' if mode=='model-change' else 'smoke'}}
        if mode=='incomplete': data.pop('pendingMessageCount')
        if mode=='lookup': data['model']['baseUrl']='https://fixture.example.com/v1'
    else: data={}
    if kind=='prompt' and mode=='dead':
        dead_after_prompt=True
        continue
    if kind=='prompt' and mode=='uncertain': continue
    print(json.dumps({'type':'response','command':kind,'id':'foreign','success':True,'data':{}}),flush=True)
    print(json.dumps({'type':'response','command':kind,'id':request.get('id'),'success':not(kind=='prompt' and mode=='reject'),'data':data}),flush=True)
"#]).arg(&workspace).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let state = app.state::<RpcGlobalState>();
        let (identity, reader) = setup_fixture_session(
            &state.0,
            child.stdin.take().unwrap(),
            child.id(),
            child.stdout.take().unwrap(),
            &task,
            &workspace,
            &history,
            mode,
        );
        Self {
            root,
            workspace,
            task,
            app,
            child,
            reader: Some(reader),
            identity,
        }
    }
    fn sweep(&self) {
        self.sweep_at(now());
    }
    fn sweep_at(&self, stamp: u64) {
        if let Some(check) = ready_check(self.app.handle(), "rpc-1", &self.identity, stamp) {
            sweep_session(self.app.handle(), check);
        }
    }
    fn requests(&self) -> Vec<Value> {
        std::fs::read_to_string(self.workspace.join("requests.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .collect()
    }
    fn prompts(&self) -> Vec<Value> {
        self.requests()
            .into_iter()
            .filter(|value| value["type"] == "prompt")
            .collect()
    }
    /// Ends the current run normally, wakes the session with a delivered Pivan
    /// message and drops the connection during that turn.
    fn wake_by_delivery_then_disconnect(&self) {
        let observe = |live: &mut recovery::LiveRecovery, value: Value| {
            live.observe_with_measurement(value, 100, None);
        };
        {
            let mut live = self.identity.lock().unwrap();
            super::input(&mut live.connection);
            observe(
                &mut live,
                json!({"type":"message_end","message":{"role":"assistant","stopReason":"stop"}}),
            );
            observe(&mut live, json!({"type":"agent_settled"}));
        }
        crate::pi_rpc_ops::task_watch::deliver_for_test(
            self.app
                .state::<RpcGlobalState>()
                .0
                .lock()
                .unwrap()
                .get_mut("rpc-1")
                .unwrap(),
            pivan_domain::pi_live::task_watch::delivery::Queued::Notice("Worker ended".into()),
        )
        .unwrap();
        let failed_at = u64::try_from(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis(),
        )
        .unwrap()
            + 1_000;
        let mut live = self.identity.lock().unwrap();
        observe(&mut live, json!({"type":"agent_start"}));
        observe(
            &mut live,
            json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"WebSocket error","timestamp":failed_at}}),
        );
        observe(&mut live, json!({"type":"agent_settled"}));
        let waiting = live.connection.interrupted();
        live.connection.policy.signal(false);
        drop(live);
        assert!(waiting, "the woken turn must wait");
    }
    fn automatic_prompts(&self) -> usize {
        self.prompts()
            .iter()
            .filter(|prompt| prompt["message"] == AUTOMATIC_MESSAGE)
            .count()
    }
    fn change_controls(&self, mutate: impl FnOnce(&mut Value)) {
        let path = self.task.as_ref().unwrap().join("kanban.json");
        let mut value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        mutate(&mut value);
        std::fs::write(path, value.to_string()).unwrap();
    }
}
#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn setup_fixture_session(
    state: &std::sync::Arc<
        std::sync::Mutex<std::collections::HashMap<String, crate::pi_rpc_ops::PiRpcSessionHandle>>,
    >,
    stdin: std::process::ChildStdin,
    pid: u32,
    child_stdout: std::process::ChildStdout,
    task: &Option<std::path::PathBuf>,
    workspace: &std::path::Path,
    history: &std::path::Path,
    mode: &str,
) -> (recovery::Shared, std::thread::JoinHandle<()>) {
    register_session_handle("rpc-1", state, stdin, pid, None).unwrap();
    let identity = {
        let mut handles = state.lock().unwrap();
        let handle = handles.get_mut("rpc-1").unwrap();
        let owner = Ownership::acquire(&workspace.join("ownership"), "rpc-1").unwrap();
        owner.transcript(history).unwrap();
        if let Some(task) = &task {
            owner.task(task).unwrap();
            std::fs::create_dir(workspace.join("runtime")).unwrap();
            std::fs::write(
                workspace.join("runtime/task-start-protocol.json"),
                r#"{"taskStart":1}"#,
            )
            .unwrap();
            let mut channel = crate::task_start::Channel::provision(
                &workspace.join("channels"),
                workspace,
                "rpc-1",
                task.to_str(),
                history.to_str(),
                &workspace.join("runtime"),
            )
            .unwrap()
            .unwrap();
            channel.worker_started();
            channel
                .operator_input("Genuine operator input, retained unchanged")
                .unwrap();
            handle.start_channel = Some(Arc::new(Mutex::new(channel)));
            handle.task_path = Some(task.to_str().unwrap().into());
            let mut metadata: Value =
                serde_json::from_slice(&std::fs::read(task.join("kanban.json")).unwrap()).unwrap();
            metadata["scheduler"]["runState"] = json!("running");
            std::fs::write(task.join("kanban.json"), metadata.to_string()).unwrap();
        }
        handle.ownership = Some(owner);
        let mut live = handle.recovery.lock().unwrap();
        live.workspace = Some(workspace.to_str().unwrap().into());
        live.command(&json!({"type":"get_state","id":"initial"}));
        let mut model = json!({"provider":"fixture","id":"smoke"});
        if mode == "lookup" {
            model["baseUrl"] = json!("https://fixture.example.com/v1");
        }
        live.observe_with_measurement(json!({"type":"response","command":"get_state","id":"initial","success":true,"data":{"sessionFile":history,"isStreaming":false,"isCompacting":false,"pendingMessageCount":0,"model":model}}), 100, None);
        super::input(&mut live.connection);
        super::failure(&mut live.connection);
        super::settled(&mut live.connection);
        if mode != "lookup" {
            live.connection.policy.signal(false);
        }
        handle.recovery.clone()
    };
    let reader_identity = identity.clone();
    let manual_race = mode == "manual-race";
    let closed = mode == "closed";
    let context_changed = mode == "context-change";
    let dead_transport = mode == "dead";
    let reader = std::thread::spawn(move || {
        for line in BufReader::new(child_stdout).lines() {
            let line = line.unwrap();
            let value: Value = serde_json::from_str(&line).unwrap();
            let mut live = reader_identity.lock().unwrap();
            if closed {
                live.close_timing();
            }
            if context_changed {
                live.update_grouping_context(Some(crate::pi_rpc_ops::PiRpcShellContextInput {
                    task_path: Some("/different/task".into()),
                    ..Default::default()
                }));
            }
            if manual_race && value["id"] != "foreign" {
                live.command(&json!({"type":"prompt","message":"new operator input"}));
            }
            live.observe_with_measurement(value, line.len(), None);
        }
        if dead_transport {
            reader_identity.lock().unwrap().disconnect_fixture_read();
        }
    });
    (identity, reader)
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.app.state::<RpcGlobalState>().0.lock().unwrap().clear();
        self.child.wait().unwrap();
        self.reader.take().unwrap().join().unwrap();
        assert!(self.root.path().exists());
    }
}

#[test]
fn ordinary_and_task_events_reconcile_then_write_exactly_one_same_session_continuation() {
    let _environment = crate::test_support::env_guard();
    for task in [false, true] {
        let fixture = Fixture::new(task, "inactive");
        let operator_before = task.then(|| {
            let handles = fixture.app.state::<RpcGlobalState>();
            let handles = handles.0.lock().unwrap();
            let channel = handles["rpc-1"]
                .start_channel
                .as_ref()
                .unwrap()
                .lock()
                .unwrap();
            std::fs::read(channel.directory.join("operator-message.json")).unwrap()
        });
        fixture.sweep();
        fixture
            .identity
            .lock()
            .unwrap()
            .connection
            .policy
            .signal(false);
        fixture.sweep();
        let prompts = fixture.prompts();
        assert_eq!(prompts.len(), 1);
        assert_eq!(prompts[0]["message"], AUTOMATIC_MESSAGE);
        assert!(prompts[0]["id"]
            .as_str()
            .unwrap()
            .starts_with("pivan-connection-"));
        assert_eq!(
            fixture.identity.lock().unwrap().connection.acknowledgment,
            Some(true)
        );
        if let Some(before) = operator_before {
            let handles = fixture.app.state::<RpcGlobalState>();
            let handles = handles.0.lock().unwrap();
            let channel = handles["rpc-1"]
                .start_channel
                .as_ref()
                .unwrap()
                .lock()
                .unwrap();
            assert_eq!(
                std::fs::read(channel.directory.join("operator-message.json")).unwrap(),
                before
            );
            let contender =
                Ownership::acquire(&fixture.workspace.join("ownership"), "second").unwrap();
            assert!(contender.task(fixture.task.as_ref().unwrap()).is_err());
        }
    }
}

#[test]
fn a_delivering_task_continues_exactly_once_after_duplicate_signals() {
    let _environment = crate::test_support::env_guard();
    let fixture = Fixture::new(true, "inactive");
    fixture.change_controls(|value| {
        value["currentLane"] = json!("Review/PR");
        value["substate"] = json!("Delivering");
    });
    for _ in 0..3 {
        fixture
            .identity
            .lock()
            .unwrap()
            .connection
            .policy
            .signal(false);
        fixture.sweep();
    }
    let prompts = fixture.prompts();
    assert_eq!(prompts.len(), 1);
    assert_eq!(prompts[0]["message"], AUTOMATIC_MESSAGE);
}

#[test]
fn a_settled_session_woken_by_a_delivery_continues_exactly_once() {
    let _environment = crate::test_support::env_guard();
    for task in [false, true] {
        let fixture = Fixture::new(task, "inactive");
        fixture.wake_by_delivery_then_disconnect();
        for _ in 0..3 {
            fixture
                .identity
                .lock()
                .unwrap()
                .connection
                .policy
                .signal(false);
            fixture.sweep();
        }
        assert_eq!(fixture.prompts().len(), 2, "task={task}");
        assert_eq!(fixture.automatic_prompts(), 1, "task={task}");
    }
}

#[test]
fn current_stop_pause_gates_completion_and_superseding_run_prevent_writes() {
    let _environment = crate::test_support::env_guard();
    for (case, woken) in ["stop", "pause", "gate", "done", "new-run", "waiting"]
        .into_iter()
        .flat_map(|case| [(case, false), (case, true)])
    {
        let fixture = Fixture::new(true, "inactive");
        if woken {
            fixture.wake_by_delivery_then_disconnect();
        }
        fixture.change_controls(|value| match case {
            "stop" => value["scheduler"]["stopRequested"] = json!(true),
            "pause" => value["scheduler"]["pauseRequested"] = json!(true),
            "gate" => value["hitlGates"]["reviewPr"] = json!(true),
            "done" => value["currentLane"] = json!("Done"),
            "new-run" => value["scheduler"]["runId"] = json!("other-run"),
            _ => {
                value["substate"] = json!("Needs operator");
                value["scheduler"]["runState"] = json!("needs-operator");
            }
        });
        fixture.sweep();
        assert_eq!(fixture.automatic_prompts(), 0, "{case} woken={woken}");
    }
}

#[test]
fn offline_wake_defers_all_reads_until_restoration() {
    let _environment = crate::test_support::env_guard();
    let fixture = Fixture::new(false, "inactive");
    ONLINE.store(false, Ordering::Release);
    fixture.sweep();
    assert!(!fixture.workspace.join("requests.jsonl").exists());
    ONLINE.store(true, Ordering::Release);
    fixture
        .identity
        .lock()
        .unwrap()
        .connection
        .policy
        .signal(false);
    fixture.sweep();
    fixture.sweep();
    assert_eq!(fixture.prompts().len(), 1);
}

#[test]
fn only_a_successful_lookup_after_a_long_outage_writes_the_correlated_prompt() {
    let _environment = crate::test_support::env_guard();
    let fixture = Fixture::new(false, "lookup");
    let host = fixture
        .identity
        .lock()
        .unwrap()
        .connection_lookup_host()
        .unwrap();
    let mut probes = connectivity::Probes::default();
    probes.update(0, 0, [host.as_str()]);
    for stamp in [15_000, 45_000, 105_000, 140_000] {
        probes.run_due(
            stamp,
            |_| false,
            |_| panic!("a failed lookup must not signal"),
        );
        fixture.sweep_at(stamp);
        assert!(fixture.requests().is_empty());
    }
    probes.run_due(
        225_000,
        |name| name == host,
        |_| {
            assert!(fixture
                .identity
                .lock()
                .unwrap()
                .connection
                .policy
                .lookup_succeeded(225_000));
        },
    );
    fixture.sweep_at(225_000);
    fixture.sweep_at(226_000);
    let prompts = fixture.prompts();
    assert_eq!(prompts.len(), 1);
    assert_eq!(prompts[0]["message"], AUTOMATIC_MESSAGE);
    assert_eq!(fixture.requests().first().unwrap()["type"], "get_state");
    assert_eq!(
        fixture.identity.lock().unwrap().connection.acknowledgment,
        Some(true)
    );
}

#[test]
fn uncertain_refused_and_dead_transport_attempts_are_never_resent() {
    let _environment = crate::test_support::env_guard();
    for mode in ["uncertain", "reject", "dead"] {
        let fixture = Fixture::new(false, mode);
        fixture.sweep();
        fixture
            .identity
            .lock()
            .unwrap()
            .connection
            .policy
            .signal(false);
        fixture.sweep();
        assert_eq!(fixture.prompts().len(), 1, "{mode}");
        let live = fixture.identity.lock().unwrap();
        assert_eq!(
            live.connection.acknowledgment,
            if mode == "reject" { Some(false) } else { None }
        );
        if mode == "dead" {
            let requests = fixture.requests();
            assert_eq!(
                requests
                    .iter()
                    .map(|request| request["type"].as_str().unwrap())
                    .collect::<Vec<_>>(),
                ["get_state", "prompt", "get_state"]
            );
            assert_ne!(requests[0]["id"], requests[2]["id"]);
            assert_eq!(live.connection.notice, Some("fallback"));
        }
    }
}

#[test]
fn active_pi_manual_race_incomplete_reads_and_missing_owner_never_write() {
    let _environment = crate::test_support::env_guard();
    for mode in [
        "active",
        "manual-race",
        "incomplete",
        "missing-owner",
        "history-change",
        "model-change",
        "closed",
        "context-change",
    ] {
        let fixture = Fixture::new(false, mode);
        if mode == "missing-owner" {
            fixture
                .app
                .state::<RpcGlobalState>()
                .0
                .lock()
                .unwrap()
                .get_mut("rpc-1")
                .unwrap()
                .ownership = None;
        }
        for _ in 0..4 {
            fixture.sweep();
        }
        assert!(fixture.prompts().is_empty(), "{mode}");
    }
}
