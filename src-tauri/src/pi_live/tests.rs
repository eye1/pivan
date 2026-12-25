use super::live_process::{
    register_session_handle, remove_session_handle, run_stdout_event_loop, stop_child,
    NativeInstallation, NativeLiveStream,
};
use super::*;
use pivan_application::pi_live::{LiveStream, StreamItem};
use pivan_domain::pi_live::PiRpcEvent;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::Listener;
use tauri::Manager;

#[test]
fn read_and_brief_tool_paths_use_the_worker_origin_without_rewriting_arguments() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let mut emitter = EventLoopEmitter::new(app.handle().clone(), "read-origin".into(), 42);
    emitter.read_cwd = Some(std::path::PathBuf::from("/origin workspace"));
    let observed = Arc::new(Mutex::new(Vec::new()));
    let facts = observed.clone();
    app.listen("pi-rpc:tool-use", move |event| {
        facts
            .lock()
            .unwrap()
            .push(serde_json::from_str::<JsonValue>(event.payload()).unwrap());
    });
    for (id, tool, path) in [
        ("relative", "read", "docs/file.md"),
        ("absolute", "read", "/other/docs/file.md"),
        ("edit", "edit", "./epics/E0001-demo/briefs/current.md"),
        ("write", "write", "epics/E0001-demo/folder/../briefs/new.md"),
    ] {
        emitter.handle_tool_use(
            id.into(),
            tool.into(),
            serde_json::json!({"path":path}),
            &mut HashMap::new(),
        );
    }
    let facts = observed.lock().unwrap();
    assert_eq!(facts[0]["filePath"], "/origin workspace/docs/file.md");
    assert_eq!(facts[0]["input"]["path"], "docs/file.md");
    assert_eq!(facts[1]["filePath"], "/other/docs/file.md");
    assert_eq!(
        facts[2]["filePath"],
        "/origin workspace/epics/E0001-demo/briefs/current.md"
    );
    assert_eq!(
        facts[3]["filePath"],
        "/origin workspace/epics/E0001-demo/briefs/new.md"
    );
}

#[test]
fn pi150_fidelity_maps_raw_facts_without_inventing_authority() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "fidelity".into(), 42);
    let observed = Arc::new(Mutex::new(Vec::new()));
    for name in [
        "pi-rpc:toolcall-update",
        "pi-rpc:queue-update",
        "pi-rpc:tool-result",
        "pi-rpc:done",
        "pi-rpc:response",
    ] {
        let observed = observed.clone();
        app.listen(name, move |event| {
            observed.lock().unwrap().push((
                name,
                serde_json::from_str::<JsonValue>(event.payload()).unwrap(),
            ))
        });
    }
    let mut tools = HashMap::new();
    let mut edits = HashMap::new();
    for record in [
        r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_start","contentIndex":0,"id":"a","toolName":"bash"}}"#,
        r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_start","contentIndex":1,"id":"b","toolName":"read"}}"#,
        r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":1,"delta":"{\"path\":\"b\"}"}}"#,
        r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"{\"command\":\"a\"}"}}"#,
        r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","contentIndex":0,"toolCall":{"id":"a","name":"bash","arguments":{"command":"final"}}}}"#,
        r#"{"type":"queue_update","steering":[],"steeringQueue":["stale"],"followUp":[],"followUpCount":8}"#,
        r#"{"type":"response","command":"prompt","id":"handled-a","success":true,"data":{"disposition":"handled"}}"#,
        r#"{"type":"tool_execution_end","toolCallId":"a","isError":true,"durationMs":0,"result":{"content":[{"type":"text","text":"failed"}]}}"#,
    ] {
        assert_eq!(
            handle_stdout_line(record, &emitter, &mut tools, &mut edits),
            None
        );
    }
    let facts = observed.lock().unwrap();
    assert_eq!(facts[0].1["id"], "a");
    assert_eq!(facts[1].1["id"], "b");
    assert_eq!(facts[2].1["input"], r#"{"path":"b"}"#);
    assert_eq!(facts[3].1["id"], "a");
    assert_eq!(facts[4].1["input"], r#"{"command":"final"}"#);
    assert_eq!(facts[5].1["steeringCount"], 0);
    assert_eq!(facts[5].1["followUpCount"], 0);
    assert!(facts[5].1.get("steering").is_none());
    assert_eq!(facts[6].1["responseId"], "handled-a");
    assert_eq!(facts[6].1["data"]["disposition"], "handled");
    assert_eq!(facts[7].1["durationMs"], 0.0);
    assert!(facts.iter().all(|(_, p)| p["sessionId"] == "fidelity"));
    drop(facts);
    for (raw, expected) in [
        (r#"{"type":"agent_settled","aborted":true}"#, Some(true)),
        (r#"{"type":"agent_settled","aborted":false}"#, Some(false)),
        (r#"{"type":"agent_settled","aborted":"true"}"#, None),
        (r#"{"type":"agent_settled"}"#, None),
    ] {
        assert_eq!(
            handle_stdout_line(raw, &emitter, &mut tools, &mut edits),
            Some(expected == Some(true))
        );
        let facts = observed.lock().unwrap();
        assert_eq!(
            facts.last().unwrap().1.get("aborted").cloned(),
            expected.map(JsonValue::Bool)
        );
    }
}

#[test]
fn pi150_reused_content_index_never_inherits_interrupted_call_arguments() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "reuse".into(), 42);
    let mut tools = HashMap::new();
    let mut edits = HashMap::new();
    for (id, name, argument) in [
        ("old", "bash", "old arguments"),
        ("new", "read", "new arguments"),
    ] {
        let start = serde_json::json!({"type":"message_update","assistantMessageEvent":{"type":"toolcall_start","contentIndex":0,"id":id,"toolName":name}}).to_string();
        handle_stdout_line(&start, &emitter, &mut tools, &mut edits);
        assert_eq!(tools[&0].tool_call_id, id);
        assert_eq!(tools[&0].tool_name, name);
        assert!(tools[&0].args_json.is_empty());
        assert_eq!(tools[&0].last_emitted_len, None);
        let delta = serde_json::json!({"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":argument}}).to_string();
        handle_stdout_line(&delta, &emitter, &mut tools, &mut edits);
        handle_stdout_line(&start, &emitter, &mut tools, &mut edits);
        assert_eq!(tools[&0].args_json, argument);
        handle_stdout_line(
            r#"{"type":"agent_settled","aborted":true}"#,
            &emitter,
            &mut tools,
            &mut edits,
        );
    }
}

#[test]
fn pi150_invalid_duration_and_queue_compatibility_are_explicit() {
    for value in [
        serde_json::json!(null),
        serde_json::json!("1"),
        serde_json::json!(true),
        serde_json::json!(-1),
        serde_json::json!(1e100),
    ] {
        let raw = serde_json::json!({"type":"tool_execution_end", "durationMs":value});
        assert!(matches!(
            wire::map_raw_event(&raw.to_string()),
            PiRpcEvent::ToolResult {
                duration_ms: None,
                ..
            }
        ));
    }
    for raw in [
        r#"{"type":"queue_update","steeringQueue":[1],"followUps":[1,2]}"#,
        r#"{"type":"queue_update","steering":null,"steeringCount":1,"followUp":false,"followUpCount":2}"#,
    ] {
        assert!(matches!(
            wire::map_raw_event(raw),
            PiRpcEvent::QueueUpdate {
                steering_count: 1,
                follow_up_count: 2
            }
        ));
    }
    for raw in [
        r#"{"type":"queue_update"}"#,
        r#"{"type":"queue_update","steering":[],"followUp":[null]}"#,
    ] {
        assert!(matches!(wire::map_raw_event(raw), PiRpcEvent::Skipped(_)));
    }
    for (direct, expected) in [
        (
            serde_json::json!({"id":"native", "toolName":"bash"}),
            "native",
        ),
        (serde_json::json!({"id":"", "toolName":false}), "legacy"),
    ] {
        let mut nested = direct;
        nested["type"] = "toolcall_start".into();
        nested["contentIndex"] = 0.into();
        let raw = serde_json::json!({"type":"message_update", "assistantMessageEvent":nested,"message":{"content":[{"type":"toolCall","id":"legacy","name":"read"}]}});
        assert!(
            matches!(wire::map_raw_event(&raw.to_string()), PiRpcEvent::ToolCallStart { tool_call_id, .. } if tool_call_id == expected)
        );
    }
}

#[test]
fn session_stats_preserve_usage_identity_and_response_correlation() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "rpc-A".into(), 1);
    let captured = Arc::new(Mutex::new(Vec::new()));
    let events = captured.clone();
    app.listen("pi-rpc:response", move |event| {
        events
            .lock()
            .unwrap()
            .push(serde_json::from_str::<JsonValue>(event.payload()).unwrap());
    });
    for path in [Some("/fixture/A.jsonl"), None] {
        let data = serde_json::json!({
            "sessionId": "pi-A", "sessionFile": path,
            "tokens": {"input": 100, "output": 999, "cacheRead": 300,
                "cacheWrite": 100, "total": 1499},
            "cost": 0.03, "assistantMessages": 2,
            "contextUsage": {"percent": 10}
        });
        let raw = serde_json::json!({"type": "response", "id": "step-stats",
            "command": "get_session_stats", "success": true, "data": data});
        handle_stdout_line(
            &raw.to_string(),
            &emitter,
            &mut HashMap::new(),
            &mut HashMap::new(),
        );
        let events = captured.lock().unwrap();
        let response = events.last().unwrap();
        assert_eq!(response["sessionId"], "rpc-A");
        let mut expected = data;
        expected["sessionCompactionCount"] = JsonValue::Null;
        expected["sessionUserMessageCount"] = JsonValue::Null;
        assert_eq!(response["data"], expected);
        assert_eq!(response["responseId"], "step-stats");
        assert_eq!(response["success"], true);
    }
}

#[test]
fn session_stats_add_saved_compactions_without_transcript_bodies_or_identity_changes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("saved.jsonl");
    let original = concat!(
        "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}\n",
        "{\"type\":\"message\",\"id\":\"initial\",\"message\":{\"role\":\"user\",\"content\":\"secret initial\"}}\n",
        "{\"type\":\"message\",\"id\":\"image\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"image\",\"data\":\"private image\"}]}}\n",
        "{\"type\":\"compaction\",\"id\":\"a\",\"summary\":\"secret summary\",\"firstKeptEntryId\":\"m\",\"tokensBefore\":10}\n"
    );
    fs::write(&path, original).unwrap();
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "transport".into(), 1);
    let captured = Arc::new(Mutex::new(Vec::new()));
    let events = captured.clone();
    app.listen("pi-rpc:response", move |event| {
        events
            .lock()
            .unwrap()
            .push(serde_json::from_str::<JsonValue>(event.payload()).unwrap());
    });
    for (id, expected) in [("saved", Some(1)), ("foreign", None)] {
        emitter.emit_session_stats_response(
            Some(JsonValue::String("stats".into())),
            serde_json::json!({
                "sessionId": id, "sessionFile": path, "cost": 0.5, "assistantMessages": 4,
            }),
        );
        let events = captured.lock().unwrap();
        let response = events.last().unwrap();
        assert_eq!(response["sessionId"], "transport");
        assert_eq!(response["data"]["sessionId"], id);
        assert_eq!(
            response["data"]["sessionCompactionCount"],
            serde_json::json!(expected)
        );
        assert_eq!(
            response["data"]["sessionUserMessageCount"],
            serde_json::json!(expected.map(|_| 2))
        );
        assert!(!response.to_string().contains("secret initial"));
        assert!(!response.to_string().contains("private image"));
        assert_eq!(response["data"]["cost"], 0.5);
        assert_eq!(response["responseId"], "stats");
        assert!(!response.to_string().contains("secret summary"));
    }
    assert_eq!(fs::read_to_string(path).unwrap(), original);
}

#[test]
fn thinking_change_is_a_refresh_fact_not_skipped_or_terminal() {
    match wire::map_raw_event(r#"{"type":"thinking_level_changed","level":"max"}"#) {
        PiRpcEvent::Progress { event_type, .. } => assert_eq!(event_type, "thinking_level_changed"),
        event @ (PiRpcEvent::TextDelta(_)
        | PiRpcEvent::ThinkingDelta(_)
        | PiRpcEvent::ThinkingEnd
        | PiRpcEvent::MessageEnd { .. }
        | PiRpcEvent::AssistantBoundary { .. }
        | PiRpcEvent::ToolUse { .. }
        | PiRpcEvent::ToolResult { .. }
        | PiRpcEvent::ToolCallStart { .. }
        | PiRpcEvent::ToolCallDelta { .. }
        | PiRpcEvent::ToolCallEnd { .. }
        | PiRpcEvent::Question { .. }
        | PiRpcEvent::AgentStart
        | PiRpcEvent::AgentEnd { .. }
        | PiRpcEvent::AgentSettled { .. }
        | PiRpcEvent::TurnStart
        | PiRpcEvent::TurnEnd
        | PiRpcEvent::QueueUpdate { .. }
        | PiRpcEvent::ToolExecutionUpdate { .. }
        | PiRpcEvent::Response { .. }
        | PiRpcEvent::CompactionStart { .. }
        | PiRpcEvent::CompactionEnd { .. }
        | PiRpcEvent::Error { .. }
        | PiRpcEvent::Skipped(_)) => panic!("Unexpected thinking change event: {event:?}"),
    }
}

fn prepare_raw_driver(root: &Path) {
    let prepared = Command::new("python3")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("test-fixtures/pi_error_rpc_driver.py"))
        .arg("--prepare")
        .arg(root)
        .output()
        .unwrap();
    assert!(
        prepared.status.success(),
        "{}",
        String::from_utf8_lossy(&prepared.stderr)
    );
}

#[test]
fn prepared_driver_uses_preparation_interpreter_instead_of_child_python_path() {
    use std::os::unix::fs::PermissionsExt;
    let _env = crate::test_support::env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().join("scenario with 'quotes'");
    prepare_raw_driver(&root);
    let shim = root.join("bin/python3");
    fs::write(
        &shim,
        "#!/bin/sh\necho 'unavailable app-managed Python' >&2\nexit 127\n",
    )
    .unwrap();
    fs::set_permissions(&shim, fs::Permissions::from_mode(0o700)).unwrap();
    let output = Command::new(root.join("bin/pi"))
        .arg("--version")
        .env("PATH", root.join("bin"))
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "fixture launcher depended on child PATH: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(String::from_utf8(output.stdout).unwrap().trim(), "0.85.1");
}

fn assert_session_settlements(facts: &[(&str, JsonValue)], session_id: &str, expected: usize) {
    let facts: Vec<_> = facts
        .iter()
        .filter(|(_, value)| value["sessionId"] == session_id)
        .filter(|(name, value)| {
            !(*name == "pi-rpc:progress" && value["eventType"] == "response_measurement")
        })
        .collect();
    assert_eq!(
        facts
            .iter()
            .filter(|(name, _)| *name == "pi-rpc:done")
            .count(),
        expected
    );
    for (index, (name, _)) in facts.iter().enumerate() {
        if *name == "pi-rpc:done" {
            let (next_name, next_value) =
                facts.get(index + 1).expect("done must be followed by idle");
            assert_eq!(*next_name, "pi-rpc:status");
            assert_eq!(next_value["status"], "idle");
        }
    }
}

#[test]
fn session_settlement_assertions_preserve_order_across_interleaved_workers() {
    let done = ("pi-rpc:done", serde_json::json!({"sessionId":"story"}));
    let idle = (
        "pi-rpc:status",
        serde_json::json!({"sessionId":"story", "status":"idle"}),
    );
    let foreign_response = (
        "pi-rpc:response",
        serde_json::json!({"sessionId":"resumed", "success":true}),
    );
    let foreign_done = ("pi-rpc:done", serde_json::json!({"sessionId":"resumed"}));
    let measurement = (
        "pi-rpc:progress",
        serde_json::json!({"sessionId":"story", "eventType":"response_measurement"}),
    );
    let retry = (
        "pi-rpc:progress",
        serde_json::json!({"sessionId":"story", "eventType":"auto_retry_start"}),
    );
    let facts = [
        done.clone(),
        measurement.clone(),
        foreign_response,
        idle.clone(),
        foreign_done,
        done.clone(),
        idle.clone(),
    ];
    assert_session_settlements(&facts, "story", 2);
    for invalid in [
        vec![done.clone()],
        vec![idle.clone(), done.clone()],
        vec![done.clone(), done.clone(), idle.clone()],
        vec![done.clone(), measurement.clone()],
        vec![done.clone(), retry, idle.clone()],
        vec![
            done.clone(),
            ("pi-rpc:progress", serde_json::json!({"sessionId":"story"})),
            idle.clone(),
        ],
        vec![done.clone(), idle.clone(), done, measurement, idle],
    ] {
        assert!(
            std::panic::catch_unwind(|| { assert_session_settlements(&invalid, "story", 1) })
                .is_err()
        );
    }
}

#[cfg(test)]
type RpcEventReceiver = std::sync::mpsc::Receiver<(&'static str, JsonValue)>;
#[cfg(test)]
type CapturedRpcEvents = Arc<Mutex<Vec<(&'static str, JsonValue)>>>;

#[cfg(test)]
fn setup_rpc_story_listeners(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> (RpcEventReceiver, CapturedRpcEvents) {
    let (sender, receiver) = mpsc::channel();
    let captured = Arc::new(Mutex::new(Vec::new()));
    for name in [
        "pi-rpc:status",
        "pi-rpc:done",
        "pi-rpc:progress",
        "pi-rpc:tool-use",
        "pi-rpc:text",
        "pi-rpc:response",
    ] {
        let sender = sender.clone();
        let captured = captured.clone();
        app.listen(name, move |event| {
            let value: JsonValue = serde_json::from_str(event.payload()).unwrap();
            captured.lock().unwrap().push((name, value.clone()));
            sender.send((name, value)).unwrap();
        });
    }
    (receiver, captured)
}

#[test]
fn native_start_stream_recover_abort_close_story_preserves_resource_ownership() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    use crate::test_support::{env_guard, EnvVarGuard, IsolatedWorkspaceRootGuard};
    use std::os::fd::AsRawFd;
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().join("scenario");
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    prepare_raw_driver(&root);
    let workspace = root.join("workspace");
    let _roots = IsolatedWorkspaceRootGuard::set(&workspace, &root.join("home"));
    let _runtime = EnvVarGuard::set(
        "PIVAN_HARNESS_RUNTIME_ROOT",
        manifest.join("../tools/pivan-harness/runtime"),
    );
    let _source = EnvVarGuard::set("PIVAN_PI_RPC_SOURCE", "system");
    let _repositories = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.join("repositories"));
    let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", root.join("worktrees"));
    let _path = EnvVarGuard::set(
        "PATH",
        format!(
            "{}:{}",
            root.join("bin").display(),
            std::env::var("PATH").unwrap()
        ),
    );
    let authored = fs::read(workspace.join("AGENTS.md")).unwrap();
    let exclusive_available = || {
        let file = fs::File::open(&workspace).unwrap();
        unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) == 0 }
    };
    let app = mock_builder()
        .manage(RpcGlobalState::new())
        .manage(crate::session_id_ops::SessionIdState::default())
        .build(mock_context(noop_assets()))
        .unwrap();
    let state = app.state::<RpcGlobalState>();
    let start = |id: &str| {
        crate::transport::pi_rpc::pi_rpc_start_session_inner(
            id.into(),
            None,
            None,
            None,
            crate::transport::pi_rpc::StartAuthority::default(),
            None,
            None,
            false,
            None,
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
    };
    check_story_failed_start(&start, &state, &exclusive_available, &root);
    let (receiver, captured) = setup_rpc_story_listeners(&app);
    let wait = |stage: &str, predicate: &dyn Fn(&str, &JsonValue) -> bool| {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            let (name, value) = receiver
                .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
                .unwrap_or_else(|error| {
                    panic!(
                        "fixture event failed during {stage}: {error}; observed events: {:#?}",
                        captured.lock().unwrap()
                    )
                });
            if predicate(name, &value) {
                break;
            }
        }
    };
    let (numeric, pid, context) = rpc_story_session_phase(
        &app,
        &state,
        &start,
        &wait,
        &receiver,
        &captured,
        &root,
        &exclusive_available,
        &workspace,
    );
    rpc_story_finish_phase(
        &app,
        &state,
        &wait,
        &receiver,
        &captured,
        &exclusive_available,
        numeric,
        pid,
        &context,
        &authored,
        &root,
        &workspace,
    );
}

#[cfg(test)]
fn check_story_failed_start(
    start: &impl Fn(&str) -> Result<u32, String>,
    state: &RpcGlobalState,
    exclusive_available: &impl Fn() -> bool,
    root: &Path,
) {
    use crate::test_support::EnvVarGuard;
    let error = {
        let _invalid_runtime =
            EnvVarGuard::set("PIVAN_HARNESS_RUNTIME_ROOT", root.join("missing-runtime"));
        start("failed-start").unwrap_err()
    };
    assert!(error.contains("Incompatible Pivan harness"));
    let rejection: JsonValue =
        serde_json::from_str(error.strip_prefix("PIVAN_PRESPAWN_REJECTED:").unwrap()).unwrap();
    assert_eq!(rejection["schemaVersion"], 1);
    assert_eq!(rejection["sessionId"], "failed-start");
    assert!(state.0.lock().unwrap().is_empty());
    assert!(exclusive_available(), "failed preparation leaked admission");
    assert!(
        !root.join("last-session-path").exists(),
        "failure launched a child"
    );
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn rpc_story_session_phase(
    app: &tauri::App<tauri::test::MockRuntime>,
    state: &tauri::State<'_, RpcGlobalState>,
    start: &impl Fn(&str) -> Result<u32, String>,
    wait: &impl Fn(&str, &dyn Fn(&str, &JsonValue) -> bool),
    _receiver: &std::sync::mpsc::Receiver<(&'static str, JsonValue)>,
    _captured: &std::sync::Arc<std::sync::Mutex<Vec<(&'static str, JsonValue)>>>,
    root: &Path,
    exclusive_available: &impl Fn() -> bool,
    workspace: &Path,
) -> (u32, u32, std::path::PathBuf) {
    let numeric = start("story").unwrap();
    assert_eq!(state.tool_boundary_guard("story", None), Ok(true));
    crate::transport::pi_rpc::pi_rpc_send_raw_inner(
        "story".into(),
        r#"{"type":"get_state","id":"guard-first"}"#.into(),
        app.handle().clone(),
        app.state(),
    )
    .unwrap();
    wait("fresh startup", &|name, value| {
        name == "pi-rpc:response" && value["responseId"] == "guard-first"
    });
    assert_eq!(state.tool_boundary_guard("story", Some(false)), Ok(false));
    assert!(state.tool_boundary_guard("foreign", Some(false)).is_err());
    let resumed_path = root.join("resumed.jsonl");
    fs::write(&resumed_path, format!("{}\n", serde_json::json!({"type":"session", "version":3,"id":"resumed-fixture","cwd":workspace}))).unwrap();
    crate::transport::pi_rpc::pi_rpc_start_session_inner(
        "resumed".into(),
        None,
        Some(resumed_path.to_string_lossy().into_owned()),
        None,
        crate::transport::pi_rpc::StartAuthority::default(),
        None,
        None,
        false,
        None,
        app.handle().clone(),
        app.state(),
    )
    .unwrap();
    assert_eq!(state.tool_boundary_guard("resumed", None), Ok(true));
    let resumed_config = state
        .0
        .lock()
        .unwrap()
        .get("resumed")
        .unwrap()
        .tool_boundary_guard
        .as_ref()
        .unwrap()
        .lock()
        .unwrap()
        .config_path();
    let attached = recovery::attach(
        state,
        "story",
        fs::canonicalize(workspace).unwrap().to_str().unwrap(),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(
        serde_json::to_value(attached).unwrap()["toolBoundaryGuardEnabled"],
        false
    );
    assert_eq!(state.tool_boundary_guard("story", None), Ok(false));
    crate::transport::pi_rpc::pi_rpc_send_raw_inner(
        "resumed".into(),
        r#"{"type":"get_state","id":"guard-ready"}"#.into(),
        app.handle().clone(),
        app.state(),
    )
    .unwrap();
    wait("resumed startup", &|name, value| {
        name == "pi-rpc:response" && value["responseId"] == "guard-ready"
    });
    let processes: Vec<JsonValue> = fs::read_to_string(root.join("processes.jsonl"))
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(processes.len(), 2);
    for process in &processes {
        assert_eq!(
            process["startupGuard"],
            serde_json::json!({"schemaVersion":1,"enabled":true,"mode":"baseline"})
        );
    }
    assert_ne!(processes[0]["guardPath"], processes[1]["guardPath"]);
    crate::transport::pi_rpc::pi_rpc_close_session_inner(
        "resumed".into(),
        app.handle().clone(),
        app.state(),
    )
    .unwrap();
    assert!(!resumed_config.exists());
    assert!(state.tool_boundary_guard("resumed", Some(false)).is_err());
    assert_eq!(state.tool_boundary_guard("story", None), Ok(false));
    let (pid, context) = {
        let sessions = state.0.lock().unwrap();
        let handle = sessions.get("story").unwrap();
        assert!(handle.resource_lease.is_some());
        (handle.child_pid, handle.shell_context_path.clone().unwrap())
    };
    assert!(!exclusive_available());
    (numeric, pid, context)
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn rpc_story_finish_phase(
    app: &tauri::App<tauri::test::MockRuntime>,
    state: &tauri::State<'_, RpcGlobalState>,
    wait: &impl Fn(&str, &dyn Fn(&str, &JsonValue) -> bool),
    _receiver: &std::sync::mpsc::Receiver<(&'static str, JsonValue)>,
    captured: &std::sync::Arc<std::sync::Mutex<Vec<(&'static str, JsonValue)>>>,
    exclusive_available: &impl Fn() -> bool,
    numeric: u32,
    pid: u32,
    context: &Path,
    authored: &[u8],
    root: &Path,
    workspace: &Path,
) {
    crate::transport::pi_rpc::pi_rpc_send_input(
        "story".into(),
        "lifecycle".into(),
        None,
        None,
        None,
        None,
        app.state::<RpcGlobalState>(),
    )
    .unwrap();
    wait("initial retry", &|name, value| {
        name == "pi-rpc:progress" && value["eventType"] == "auto_retry_start"
    });
    {
        let facts = captured.lock().unwrap();
        assert!(facts.iter().any(|(name, _)| *name == "pi-rpc:tool-use"));
        assert!(facts.iter().any(|(name, _)| *name == "pi-rpc:text"));
        assert!(!facts
            .iter()
            .any(|(name, value)| *name == "pi-rpc:done" || value["status"] == "idle"));
    }
    crate::transport::pi_rpc::pi_rpc_send_raw_inner(
        "story".into(),
        r#"{"type":"prompt","message":"rejected","id":"active-rejection"}"#.into(),
        app.handle().clone(),
        app.state::<RpcGlobalState>(),
    )
    .unwrap();
    wait("active prompt rejection", &|name, value| {
        name == "pi-rpc:response"
            && value["responseId"] == "active-rejection"
            && value["success"] == false
    });
    fs::write(root.join("release-retry"), "release").unwrap();
    wait("recovery settlement", &|name, value| {
        name == "pi-rpc:status" && value["status"] == "idle"
    });
    assert!(
        !exclusive_available(),
        "idle session released admission early"
    );
    crate::transport::pi_rpc::pi_rpc_send_input(
        "story".into(),
        "hold".into(),
        None,
        None,
        None,
        None,
        app.state::<RpcGlobalState>(),
    )
    .unwrap();
    wait("held retry", &|name, value| {
        name == "pi-rpc:progress" && value["eventType"] == "auto_retry_start"
    });
    crate::transport::pi_rpc::pi_rpc_send_abort("story".into(), app.state::<RpcGlobalState>())
        .unwrap();
    wait("abort settlement", &|name, value| {
        name == "pi-rpc:status" && value["status"] == "idle"
    });
    crate::transport::pi_rpc::pi_rpc_close_session_inner(
        "story".into(),
        app.handle().clone(),
        app.state::<RpcGlobalState>(),
    )
    .unwrap();
    wait("close disconnect", &|name, value| {
        name == "pi-rpc:status" && value["status"] == "disconnected"
    });
    assert!(state.0.lock().unwrap().is_empty());
    assert!(!app
        .state::<crate::session_id_ops::SessionIdState>()
        .has_rpc_session(numeric));
    assert!(!context.exists());
    assert!(exclusive_available());
    let exited = (0..100).any(|_| {
        if Command::new("/bin/kill")
            .args(["-0", &pid.to_string()])
            .stderr(Stdio::null())
            .status()
            .unwrap()
            .success()
        {
            std::thread::sleep(Duration::from_millis(20));
            false
        } else {
            true
        }
    });
    assert!(exited);
    assert_eq!(fs::read(workspace.join("AGENTS.md")).unwrap(), authored);
    let session = fs::read_to_string(root.join("last-session-path")).unwrap();
    let before = fs::read(&session).unwrap();
    let history = crate::pi_history::load_session_activity(Path::new(&session), 120, None).unwrap();
    assert!(!serde_json::to_string(&history).unwrap().is_empty());
    assert_eq!(fs::read(&session).unwrap(), before);
    let facts = captured.lock().unwrap();
    assert_session_settlements(&facts, "story", 2);
    assert_session_settlements(&facts, "resumed", 0);
}

#[test]
fn raw_model_wait_boundaries_preserve_identity_and_order_without_settlement() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "wait-boundary".into(), 42);
    let observed = Arc::new(Mutex::new(Vec::new()));
    for name in [
        "pi-rpc:agent-start",
        "pi-rpc:progress",
        "pi-rpc:toolcall-update",
        "pi-rpc:done",
    ] {
        let observed = observed.clone();
        app.listen(name, move |event| {
            observed.lock().unwrap().push((
                name,
                serde_json::from_str::<JsonValue>(event.payload()).unwrap(),
            ));
        });
    }
    let mut tools = HashMap::new();
    let mut edits = HashMap::new();
    for record in [
        r#"{"type":"agent_start"}"#,
        r#"{"type":"turn_start"}"#,
        r#"{"type":"message_update","assistantMessageEvent":{"type":"thinking_start"}}"#,
        r#"{"type":"message_update","assistantMessageEvent":{"type":"text_start"}}"#,
        r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_start","contentIndex":0,"id":"call-a","toolName":"bash"}}"#,
    ] {
        assert_eq!(
            handle_stdout_line(record, &emitter, &mut tools, &mut edits),
            None
        );
    }
    let observed = observed.lock().unwrap();
    assert_eq!(observed.len(), 5);
    assert_eq!(observed[0].1["eventType"], "agent_start");
    assert_eq!(observed[1].1["eventType"], "turn_start");
    assert_eq!(observed[2].1["eventType"], "model_output_start");
    assert_eq!(observed[3].1["eventType"], "model_output_start");
    assert_eq!(observed[4].0, "pi-rpc:toolcall-update");
    assert_eq!(observed[4].1["id"], "call-a");
    assert_eq!(observed[4].1["input"], "");
    assert!(observed
        .iter()
        .all(|(_, value)| value["sessionId"] == "wait-boundary"));
}

#[test]
fn raw_lifecycle_keeps_acceptance_retry_and_compaction_nonterminal() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "lifecycle".into(), 42);
    let observed = Arc::new(Mutex::new(Vec::new()));
    for name in [
        "pi-rpc:agent-start",
        "pi-rpc:agent-end",
        "pi-rpc:done",
        "pi-rpc:status",
        "pi-rpc:response",
        "pi-rpc:compaction-end",
    ] {
        let observed = observed.clone();
        app.listen(name, move |event| {
            observed.lock().unwrap().push((
                name,
                serde_json::from_str::<JsonValue>(event.payload()).unwrap(),
            ))
        });
    }
    let mut tools = HashMap::new();
    let mut edits = HashMap::new();
    for record in [
        r#"{"type":"response","command":"prompt","id":"accepted","success":true}"#,
        r#"{"type":"agent_start"}"#,
        r#"{"type":"agent_end","willRetry":true}"#,
        r#"{"type":"response","command":"prompt","id":"rejected","success":false,"error":"already running"}"#,
        r#"{"type":"auto_retry_start","attempt":1,"maxAttempts":3,"delayMs":10}"#,
        r#"{"type":"auto_compaction_end","aborted":false,"willRetry":false}"#,
    ] {
        assert_eq!(
            handle_stdout_line(record, &emitter, &mut tools, &mut edits),
            None
        );
    }
    assert!(!observed
        .lock()
        .unwrap()
        .iter()
        .any(|(name, payload)| *name == "pi-rpc:done" || payload["status"] == "idle"));
    assert_eq!(
        handle_stdout_line(
            "{\"type\":\"agent_settled\"}\r\n",
            &emitter,
            &mut tools,
            &mut edits
        ),
        Some(false)
    );
    let observed = observed.lock().unwrap();
    assert_eq!(
        observed
            .iter()
            .filter(|(name, _)| *name == "pi-rpc:done")
            .count(),
        1
    );
    assert_eq!(observed[observed.len() - 2].0, "pi-rpc:done");
    assert_eq!(observed.last().unwrap().1["status"], "idle");
    let rejection = observed
        .iter()
        .find(|(_, payload)| payload["responseId"] == "rejected")
        .unwrap();
    assert_eq!(rejection.1["success"], false);
}

#[test]
fn lost_ui_resume_refuses_live_transcript_and_task_before_spawn_then_allows_dead_owner() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    use crate::test_support::{env_guard, EnvVarGuard, IsolatedWorkspaceRootGuard};
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().join("ownership-story");
    prepare_raw_driver(&root);
    let workspace = root.join("workspace");
    let _roots = IsolatedWorkspaceRootGuard::set(&workspace, &root.join("home"));
    let _runtime = EnvVarGuard::set(
        "PIVAN_HARNESS_RUNTIME_ROOT",
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime"),
    );
    let _source = EnvVarGuard::set("PIVAN_PI_RPC_SOURCE", "system");
    let _path = EnvVarGuard::set(
        "PATH",
        format!(
            "{}:{}",
            root.join("bin").display(),
            std::env::var("PATH").unwrap()
        ),
    );
    let app = mock_builder()
        .manage(RpcGlobalState::new())
        .manage(crate::session_id_ops::SessionIdState::default())
        .build(mock_context(noop_assets()))
        .unwrap();
    let session = root.join("owned.jsonl");
    let start = |id: &str, path: &Path, task: Option<&Path>| {
        crate::transport::pi_rpc::pi_rpc_start_session_inner(
            id.into(),
            None,
            Some(path.to_string_lossy().into_owned()),
            task.map(|path| PiRpcShellContextInput {
                task_path: Some(path.to_string_lossy().into_owned()),
                ..Default::default()
            }),
            crate::transport::pi_rpc::StartAuthority::default(),
            None,
            None,
            false,
            None,
            app.handle().clone(),
            app.state(),
        )
    };
    let (sender, receiver) = mpsc::channel();
    app.listen("pi-rpc:response", move |event| {
        let value: JsonValue = serde_json::from_str(event.payload()).unwrap();
        if value["command"] == "get_state" {
            let _sink_stopped_receiving = sender.send(value);
        }
    });
    let original = start("incumbent", &session, None).unwrap();
    let state = app.state::<RpcGlobalState>();
    state
        .0
        .lock()
        .unwrap()
        .get_mut("incumbent")
        .unwrap()
        .send_raw(r#"{"type":"get_state"}"#)
        .unwrap();
    receiver.recv_timeout(Duration::from_secs(10)).unwrap();
    let before = fs::read(&session).unwrap();
    let alias = root.join("alias.jsonl");
    std::os::unix::fs::symlink(&session, &alias).unwrap();
    assert!(start("resumed", &alias, None)
        .unwrap_err()
        .contains("already has"));
    assert!(app
        .state::<crate::session_id_ops::SessionIdState>()
        .has_rpc_session(original));
    assert!(!app
        .state::<crate::session_id_ops::SessionIdState>()
        .has_rpc_session(original + 1));
    assert_eq!(state.0.lock().unwrap().len(), 1);
    assert_eq!(fs::read(&session).unwrap(), before);
    check_refused_ownership_and_live_replacement(
        &app, state, &start, &root, &session, &before, &alias,
    );
}

#[cfg(test)]
fn check_refused_ownership_and_live_replacement(
    app: &tauri::App<tauri::test::MockRuntime>,
    state: tauri::State<'_, RpcGlobalState>,
    start: &impl Fn(&str, &Path, Option<&Path>) -> Result<u32, String>,
    root: &Path,
    session: &Path,
    before: &[u8],
    alias: &Path,
) {
    let task = root.join("task");
    fs::create_dir(&task).unwrap();
    state
        .0
        .lock()
        .unwrap()
        .get("incumbent")
        .unwrap()
        .ownership
        .as_ref()
        .unwrap()
        .task(&task)
        .unwrap();
    assert!(start(
        "kanban-resumed",
        &root.join("other-attempt.jsonl"),
        Some(&task)
    )
    .unwrap_err()
    .contains("already has"));
    assert!(
        !root.join("other-attempt.jsonl").exists(),
        "refusal must precede spawn"
    );
    start("unrelated", &root.join("unrelated.jsonl"), None).unwrap();
    assert!(state
        .0
        .lock()
        .unwrap()
        .get_mut("unrelated")
        .unwrap()
        .send_raw(&serde_json::json!({"type":"switch_session", "sessionPath":alias}).to_string())
        .unwrap_err()
        .contains("already has"));
    let pid = state.0.lock().unwrap().get("incumbent").unwrap().child_pid;
    crate::transport::pi_rpc::pi_rpc_close_session_inner(
        "incumbent".into(),
        app.handle().clone(),
        app.state(),
    )
    .unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    loop {
        let attempt = start("replacement", session, None);
        if attempt.is_ok() {
            break;
        }

        assert!(
            std::time::Instant::now() < deadline,
            "ownership did not release: {attempt:?}, pid={pid}"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(state.0.lock().unwrap().contains_key("unrelated"));
    assert_eq!(
        fs::read(session).unwrap(),
        before,
        "Resume must not rewrite retained history"
    );
    for id in ["replacement", "unrelated"] {
        crate::transport::pi_rpc::pi_rpc_close_session_inner(
            id.into(),
            app.handle().clone(),
            app.state(),
        )
        .unwrap();
    }
}

#[test]
fn duplicate_registration_stops_owned_child_and_preserves_original_handle() {
    let temporary = tempfile::tempdir().unwrap();
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let state = RpcGlobalState::new().0;
    let mut original = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    register_session_handle(
        "same",
        &state,
        original.stdin.take().unwrap(),
        original.id(),
        None,
    )
    .unwrap();
    let child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let pid = child.id();
    assert_eq!(
        pi_live::install(NativeInstallation {
            read_cwd: temporary.path().to_path_buf(),
            tool_boundary_guard: Arc::new(Mutex::new(
                crate::tool_boundary_guard::SessionToolBoundaryGuard::new(temporary.path())
                    .unwrap()
            )),
            recovery: Default::default(),
            child,
            app_handle: app.handle().clone(),
            state: state.clone(),
            numeric_id: 1,
            shell_context_path: None,
            ownership: None,
            session_id: "same".into(),
            session_prompt: None,
            pipes: None,
        }),
        Err("RPC session same is already registered".into())
    );
    assert_eq!(
        state.lock().unwrap().get("same").unwrap().child_pid,
        original.id()
    );
    assert_ne!(original.id(), pid);
    assert!(Command::new("/bin/kill")
        .args(["-0", &pid.to_string()])
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| !status.success()));
    remove_session_handle(&state, "same");
    stop_child(&mut original);
}

#[test]
fn unexpected_eof_reports_error_before_disconnect_and_removes_resources() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "eof".into(), 42);
    let statuses = Arc::new(Mutex::new(Vec::new()));
    let captured = statuses.clone();
    app.listen("pi-rpc:status", move |event| {
        captured.lock().unwrap().push(
            serde_json::from_str::<JsonValue>(event.payload()).unwrap()["status"]
                .as_str()
                .unwrap()
                .to_owned(),
        )
    });
    let state = RpcGlobalState::new().0;
    let mut child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let directory = tempfile::tempdir().unwrap();
    let context = directory.path().join("context.sh");
    fs::write(&context, "fixture").unwrap();
    register_session_handle(
        "eof",
        &state,
        child.stdin.take().unwrap(),
        child.id(),
        Some(context.clone()),
    )
    .unwrap();
    run_stdout_event_loop(&mut child, std::io::Cursor::new(""), emitter, state.clone());
    assert_eq!(
        *statuses.lock().unwrap(),
        ["connecting", "connected", "error", "disconnected"]
    );
    assert!(state.lock().unwrap().is_empty());
    assert!(!context.exists());
    assert!(child.try_wait().unwrap().is_some());
}

#[test]
fn confirmed_identity_change_renews_creator_delegation_once_per_generation() {
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    fs::write(workspace.join("README.md"), "Disposable delegation fixture").unwrap();
    fs::write(workspace.join("AGENTS.md"), "Disposable delegation fixture").unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    fs::create_dir_all(workspace.join("epics/E0005-test")).unwrap();
    let runtime = workspace.join("runtime");
    fs::create_dir(&runtime).unwrap();
    fs::write(
        runtime.join("task-start-protocol.json"),
        "{\"taskStart\":1}",
    )
    .unwrap();
    fs::write(
        runtime.join("task-create-session-protocol.json"),
        "{\"taskCreateSession\":1}",
    )
    .unwrap();
    let _guard = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    let _runtime = crate::test_support::EnvVarGuard::set("PIVAN_HARNESS_RUNTIME_ROOT", &runtime);
    let original = crate::task_start::Channel::provision(
        &workspace.join("channels"),
        &workspace,
        "caller",
        None,
        None,
        &runtime,
    )
    .unwrap()
    .unwrap();
    let original_dir = original.directory.clone();
    let original = Arc::new(Mutex::new(original));
    let state = RpcGlobalState::new().0;
    let mut child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    register_session_handle(
        "caller",
        &state,
        child.stdin.take().unwrap(),
        child.id(),
        None,
    )
    .unwrap();
    state
        .lock()
        .unwrap()
        .get_mut("caller")
        .unwrap()
        .start_channel = Some(original.clone());
    let send = |json: &str| {
        state
            .lock()
            .unwrap()
            .get_mut("caller")
            .unwrap()
            .send_raw(json)
            .unwrap()
    };
    let current = || {
        state.lock().unwrap()["caller"]
            .start_channel
            .clone()
            .unwrap()
    };
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let feed = |lines: &[serde_json::Value]| {
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        let mut stream = NativeLiveStream {
            child: &mut Command::new("/usr/bin/true").spawn().unwrap(),
            reader: measurement::ReceiptReader::new(std::io::Cursor::new(text), || 0),
            emitter: EventLoopEmitter::new(app.handle().clone(), "caller".into(), 1),
            state: state.clone(),
            line: String::new(),
            measurements: measurement_storage::StoredMeasurements::new(
                None,
                None,
                std::time::Instant::now(),
                |_| {},
            ),
            tool_call_acc: HashMap::new(),
            pending_file_edits: HashMap::new(),
        };
        while !matches!(stream.next().unwrap(), StreamItem::Eof) {}
    };
    let response = |command: &str, success: bool| serde_json::json!({"type":"response","command":command,"success":success,"data":{"cancelled":false}});
    check_identity_change_delegation(
        &send,
        &feed,
        &current,
        &original,
        &original_dir,
        state.clone(),
        &workspace,
        child,
        &response,
    );
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_identity_change_delegation(
    send: &impl Fn(&str),
    feed: &impl Fn(&[serde_json::Value]),
    current: &impl Fn() -> std::sync::Arc<std::sync::Mutex<crate::task_start::Channel>>,
    original: &std::sync::Arc<std::sync::Mutex<crate::task_start::Channel>>,
    original_dir: &Path,
    state: std::sync::Arc<
        std::sync::Mutex<std::collections::HashMap<String, crate::pi_rpc_ops::PiRpcSessionHandle>>,
    >,
    workspace: &Path,
    child: std::process::Child,
    response: &impl Fn(&str, bool) -> serde_json::Value,
) {
    send(r#"{"type":"session_branch","entryId":"e1"}"#);
    assert!(original.lock().unwrap().is_invalidated());
    assert!(Arc::ptr_eq(&current(), original));
    assert!(original_dir.join("create-revoked.json").is_file());
    feed(&[response("fork", false)]);
    assert!(Arc::ptr_eq(&current(), original));
    send(r#"{"type":"fork","entryId":"e2"}"#);
    send(r#"{"type":"new_session"}"#);
    feed(&[response("fork", true)]);
    assert!(Arc::ptr_eq(&current(), original), "stale confirmation");
    feed(&[response("new_session", true)]);
    let fresh = current();
    assert!(!Arc::ptr_eq(&fresh, original));
    let fresh_dir = fresh.lock().unwrap().directory.clone();
    assert!(!fresh.lock().unwrap().is_invalidated());
    let marker: serde_json::Value =
        serde_json::from_slice(&fs::read(original_dir.join("create-revoked.json")).unwrap())
            .unwrap();
    assert_eq!(marker["successor"], serde_json::json!(fresh_dir));
    feed(&[response("new_session", true)]);
    assert!(Arc::ptr_eq(&current(), &fresh));

    let old = "a".repeat(32);
    let new = "b".repeat(32);
    let request = |id: &str| {
        format!(r#"{{"version":1,"id":"{id}","input":{{"epicId":"E0005","idea":"x"}}}}"#)
    };
    fs::write(
        original_dir.join(format!("create-request-{old}.json")),
        request(&old),
    )
    .unwrap();
    fs::write(
        fresh_dir.join(format!("create-request-{new}.json")),
        request(&new),
    )
    .unwrap();
    let global = RpcGlobalState(state.clone());
    assert!(Arc::ptr_eq(
        &global.creator_channel("caller", &old).unwrap(),
        original
    ));
    assert!(Arc::ptr_eq(
        &global.creator_channel("caller", &new).unwrap(),
        &fresh
    ));
    assert!(global.creator_channel("caller", &"c".repeat(32)).is_err());
    assert_eq!(global.creator_channels().unwrap().len(), 2);
    let mut pending = Vec::new();
    for (_, channel) in global.creator_channels().unwrap() {
        pending.extend(
            channel
                .lock()
                .unwrap()
                .creator_pending(workspace)
                .unwrap()
                .as_array()
                .unwrap()
                .clone(),
        );
    }
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0]["id"], serde_json::json!(new));
    let outcome: serde_json::Value = serde_json::from_slice(
        &fs::read(original_dir.join(format!("create-outcome-{old}.json"))).unwrap(),
    )
    .unwrap();
    assert_eq!(outcome["status"], "rejected");
    assert!(!fresh_dir
        .join(format!("create-request-{old}.json"))
        .exists());
    drop(state.lock().unwrap().remove("caller"));
    let written = String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap();
    assert_eq!(
        written.matches("task-session-identity-").count(),
        2,
        "the refused and the confirmed change each re-read the conversation"
    );
}
