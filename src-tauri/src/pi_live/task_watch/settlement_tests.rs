use super::*;
use crate::{
    pi_rpc_ops::live_process::{register_session_handle, run_stdout_event_loop},
    task_start, task_successor,
    test_support::task_world::{kanban, write_kanban, write_status, TaskWorld},
};
use pivan_domain::task::metadata::{KanbanMetadata, KanbanScheduler};
use std::{
    collections::HashMap,
    fs,
    process::{Command, Stdio},
    sync::Mutex,
};
use tauri::test::{mock_builder, mock_context, noop_assets};

#[test]
fn coordinator_choice_holds_delivery_until_the_exact_session_is_released() {
    let state = crate::pi_rpc_ops::RpcGlobalState::new();
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let mut child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let sid = "selected-worker";
    register_session_handle(sid, &state.0, child.stdin.take().unwrap(), child.id(), None).unwrap();
    {
        let mut handles = state.0.lock().unwrap();
        let handle = handles.get_mut(sid).unwrap();
        handle.task_watch.input_hold = InputHold::CoordinatorSelection;
        handle.task_watch.binding = Some(super::super::Binding {
            workspace: "/fixture".into(),
            transcript: "/exact.jsonl".into(),
            store: "/unused".into(),
        });
        assert!(blocked(handle));
    }
    super::super::release_coordinator_selection(
        app.handle().clone(),
        &state.0,
        sid,
        "/other.jsonl",
    );
    assert!(blocked(&state.0.lock().unwrap()[sid]));
    super::super::release_coordinator_selection(
        app.handle().clone(),
        &state.0,
        sid,
        "/exact.jsonl",
    );
    assert!(!blocked(&state.0.lock().unwrap()[sid]));
    state.0.lock().unwrap().remove(sid);
    assert!(child.wait().unwrap().success());
}

#[test]
fn finalize_during_a_message_turn_settles_start_and_legacy_successor_channels() {
    for (legacy, entries, expect_release) in [
        (false, watch_event(), false),
        (true, watch_event(), false),
        (false, message(), true),
        (true, message(), true),
    ] {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let world = TaskWorld::new(&workspace);
        let task = world.task("E0001-demo", "T0001-first", "🟡 Not started");
        let next = world.task("E0001-demo", "T0002-next", "🟡 Not started");
        let path = task.to_str().unwrap();
        let sid = "worker";
        let history = "/history.jsonl";
        let card = preflight(&task, next.strip_prefix(&workspace).unwrap(), sid, history);
        let snapshot = task_successor::chain_snapshot(&workspace, path).unwrap();
        task_successor::approve_chain(&workspace, &snapshot).unwrap();
        let ledger = workspace.join(".pivan/task-successors/ledger.json");
        let read_ledger = || serde_json::from_slice::<Value>(&fs::read(&ledger).unwrap()).unwrap();
        if legacy {
            let mut value = read_ledger();
            value["edges"][0]["declared"] = json!(false);
            fs::write(&ledger, value.to_string()).unwrap();
        }
        let runtime = workspace.join("runtime");
        fs::create_dir(&runtime).unwrap();
        fs::write(
            runtime.join("task-start-protocol.json"),
            r#"{"taskStart":1}"#,
        )
        .unwrap();
        fs::write(
            runtime.join("task-successor-protocol.json"),
            r#"{"taskSuccessor":1}"#,
        )
        .unwrap();
        let start = task_start::Channel::provision(
            &workspace.join("channels"),
            &workspace,
            sid,
            Some(path),
            Some(history),
            &runtime,
        )
        .unwrap()
        .unwrap();
        let successor =
            task_successor::provision(&workspace, path, sid, history, &runtime).unwrap();
        assert_eq!(successor.is_some(), legacy);
        let state = Arc::new(Mutex::new(HashMap::new()));
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        register_session_handle(sid, &state, child.stdin.take().unwrap(), child.id(), None)
            .unwrap();
        let prompt = {
            let mut handles = state.lock().unwrap();
            let handle = handles.get_mut(sid).unwrap();
            handle.task_path = Some(path.into());
            handle.successor_channel = successor.clone();
            handle.task_watch.queued = entries;
            send(handle, Vec::new(), false).unwrap();
            handle.start_channel = Some(Arc::new(Mutex::new(start)));
            handle.task_watch.delivery.as_ref().unwrap().prompt.clone()
        };
        let start = state.lock().unwrap()[sid].start_channel.clone().unwrap();
        complete(
            &task,
            card,
            &start.lock().unwrap().directory,
            successor.as_deref(),
        );
        let lines = [
            json!({"type":"agent_start"}),
            json!({"type":"message_start","message":{"role":"user","content":prompt}}),
            json!({"type":"agent_settled","aborted":false}),
        ];
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        let emitter = EventLoopEmitter::new(app.handle().clone(), sid.into(), 1);
        let stdout: String = lines.iter().map(|line| format!("{line}\n")).collect();
        run_stdout_event_loop(&mut child, std::io::Cursor::new(stdout), emitter, state);
        let result = read_ledger();
        assert_eq!(
            result["runs"][0]["released"] == true,
            expect_release,
            "legacy={legacy}"
        );
        if expect_release {
            assert_eq!(
                result["runs"][0]["binding"]["successor"],
                next.to_str().unwrap()
            );
        }
    }
}

fn preflight(task: &Path, next: &Path, sid: &str, history: &str) -> KanbanMetadata {
    let mut card = kanban("Coding", "Running");
    card.successor = Some(next.to_str().unwrap().into());
    card.scheduler = Some(KanbanScheduler {
        run_id: Some("fixture-run".into()),
        run_state: Some("preflight".into()),
        pi_session: Some(sid.into()),
        pi_session_path: Some(history.into()),
        ..Default::default()
    });
    write_kanban(task, &card);
    card
}

fn complete(task: &Path, mut card: KanbanMetadata, start: &Path, successor: Option<&Path>) {
    card.current_lane = Some("Done".into());
    card.substate = Some("Complete".into());
    card.scheduler.as_mut().unwrap().run_state = Some("succeeded".into());
    write_kanban(task, &card);
    write_status(task, "✅ Done");
    fs::copy(
        start.join("start-context.json"),
        start.join("start-completion.json"),
    )
    .unwrap();
    if let Some(channel) = successor {
        fs::copy(
            channel.join("context.json"),
            channel.join("completion.json"),
        )
        .unwrap();
    }
}

fn watch_event() -> Vec<Queued> {
    vec![Queued::Event(Box::new(super::super::tests::event(
        "epics/E0001-demo/T0003-watched",
        super::super::Role::Implementation,
        "Finished",
    )))]
}

fn message() -> Vec<Queued> {
    vec![Queued::Message {
        sender: "caller".into(),
        text: "Finalize".into(),
        duty: false,
        yields: false,
    }]
}
