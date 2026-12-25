use super::*;
use crate::{
    pi_rpc_ops::{live_process::register_session_handle, RpcGlobalState},
    task_created, task_start,
};
use pivan_domain::pi_live::task_watch::coordinator_notice::GrantEnd;
use std::process::{Child, Command, Stdio};
use tauri::test::{mock_builder, mock_context, noop_assets};

fn launching_creator(workspace: &Path, request: &str, creator: &str) -> task_start::Channel {
    let runtime = workspace.join("runtime");
    fs::create_dir(&runtime).unwrap();
    for (name, value) in [
        ("task-start", json!({"taskStart":1})),
        ("task-create-session", json!({"taskCreateSession":1})),
    ] {
        write_json(&runtime.join(format!("{name}-protocol.json")), &value).unwrap();
    }
    let mut origin = task_start::Channel::provision(
        &workspace.join("start"),
        workspace,
        "caller",
        None,
        None,
        &runtime,
    )
    .unwrap()
    .unwrap();
    write_json(
        &origin
            .directory
            .join(format!("create-request-{request}.json")),
        &json!({
            "version":1, "id":request, "input":{"epicId":"E0001", "idea":"Fixture"},
        }),
    )
    .unwrap();
    assert_eq!(
        origin
            .creator_operation(workspace, request, "claim")
            .unwrap()["status"],
        "claimed"
    );
    origin
        .launch_creator(workspace, request, creator, || Ok(()))
        .unwrap();
    origin
}

fn register_fixture_session(state: &RpcGlobalState, id: &str) -> Child {
    let mut child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    register_session_handle(id, &state.0, child.stdin.take().unwrap(), child.id(), None).unwrap();
    child
}

fn bind_fixture_sessions<R: Runtime>(
    state: &RpcGlobalState,
    app: tauri::AppHandle<R>,
    binding: &Binding,
    origin: Arc<Mutex<task_start::Channel>>,
    creator: &str,
    request: &str,
) {
    let mut handles = state.0.lock().unwrap();
    let caller = handles.get_mut("caller").unwrap();
    caller.start_channel = Some(origin);
    caller.task_watch.binding = Some(binding.clone());
    caller.task_watch.coordinator = Some(super::super::coordinator::Control::new(
        app,
        "caller".into(),
    ));
    let workspace = Path::new(&binding.workspace);
    let target = handles.get_mut(creator).unwrap();
    target.task_created_channel = task_created::Channel::provision(
        &workspace.join("create"),
        &workspace.join("sessions"),
        workspace,
        creator,
        None,
    )
    .unwrap()
    .map(|channel| Arc::new(Mutex::new(channel)));
    target.task_watch.binding = Some(Binding {
        transcript: "/creator.jsonl".into(),
        ..binding.clone()
    });
    target.task_watch.creator_request_id = Some(request.into());
}

fn set_grant(state: &RpcGlobalState) {
    use super::super::coordinator::view_or_set;
    let view = view_or_set("caller", None, state).unwrap().unwrap();
    let change = serde_json::from_value(
        json!({"enabled":true,"revision":serde_json::to_value(view).unwrap()["revision"]}),
    )
    .unwrap();
    view_or_set("caller", Some(change), state).unwrap();
}

#[test]
fn lists_this_conversations_watches_and_whether_duty_is_on_here() {
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    world.task("E0001-demo", "T0001-one", "🟡 In progress");
    let other = tempfile::tempdir().unwrap();
    let other_path = other.path().canonicalize().unwrap();
    crate::test_support::task_world::TaskWorld::new(&other_path).epic("E0003-other");
    crate::duty::open_workspace(other_path.to_str().unwrap()).unwrap();
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    let task = "epics/E0001-demo/T0001-one";
    let stale = "epics/E0001-demo/T0002-missing";
    let request = "a".repeat(32);
    store::update(&binding.store, &binding.workspace, |w| {
        w.subscribe(task, &binding.transcript)?;
        w.subscribe(stale, &binding.transcript)?;
        w.delegate(
            "/creator".into(),
            binding.transcript.clone(),
            request.clone(),
            true,
        )?;
        w.delegate(
            "/opted-out".into(),
            binding.transcript.clone(),
            "b".repeat(32),
            false,
        )?;
        w.delegate(
            "/other-creator".into(),
            "/other.jsonl".into(),
            "c".repeat(32),
            true,
        )
    })
    .unwrap();
    let list = || {
        apply(&mut Default::default(), "caller", &binding, Request::List)
            .unwrap()
            .0
    };
    assert_eq!(list()["dutyOn"], false);
    crate::duty::open_workspace(&binding.workspace).unwrap();
    assert_eq!(
        list(),
        json!({"status":"ok", "dutyOn":true, "subscriptions":[
            {"task":task,"stale":false,"creator":false},
            {"task":stale,"stale":true,"creator":false},
            {"creatorRequestId":request,"creator":true}
        ]})
    );
    store::update(&binding.store, &binding.workspace, |w| {
        w.bind_creator("/creator", task, "published")
    })
    .unwrap();
    crate::duty::set_enabled(Some(&binding.workspace), false).unwrap();
    let updated = list();
    assert_eq!(updated["subscriptions"].as_array().unwrap().len(), 2);
    assert_eq!(updated["dutyOn"], false);
}

#[test]
fn live_creator_messages_follow_the_callers_grant_and_exact_request() {
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    fs::write(workspace.join("README.md"), "Fixture").unwrap();
    fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    crate::test_support::task_world::TaskWorld::new(&workspace).epic("E0001-demo");
    let state = RpcGlobalState::new();
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    let request = "a".repeat(32);
    let creator = format!("guided-create-task-request-{request}");
    let origin = Arc::new(Mutex::new(launching_creator(
        &workspace, &request, &creator,
    )));
    let children = ["caller", &creator].map(|id| register_fixture_session(&state, id));
    bind_fixture_sessions(
        &state,
        app.handle().clone(),
        &binding,
        origin.clone(),
        &creator,
        &request,
    );
    let message = || {
        Request::Message(Message {
            task: None,
            creator_request_id: Some(request.clone()),
            role: None,
            text: "Questionnaire answers:\nFixture".into(),
            selection: None,
            coordinator_grant_id: None,
        })
    };
    let with_binding =
        |binding: &Binding| apply(&mut state.0.lock().unwrap(), "caller", binding, message());
    assert_eq!(
        request_creator_close(&state, &binding, &request).0["reason"],
        "Coordinator mode is off"
    );
    set_grant(&state);
    assert!(with_binding(&binding).is_err(), "launch not yet confirmed");
    origin
        .lock()
        .unwrap()
        .creator_operation(&workspace, &request, "started")
        .unwrap();
    assert!(with_binding(&binding).is_err(), "no creator watch");
    store::update(&binding.store, &binding.workspace, |w| {
        w.delegate(
            "/creator.jsonl".into(),
            binding.transcript.clone(),
            request.clone(),
            true,
        )
    })
    .unwrap();
    assert!(with_binding(&Binding {
        transcript: "/other.jsonl".into(),
        ..binding.clone()
    })
    .is_err());
    state.0.lock().unwrap()["caller"]
        .task_watch
        .revoke_operator(GrantEnd::Stop);
    assert!(with_binding(&binding)
        .unwrap_err()
        .starts_with("Coordinator mode is off"));
    assert!(state.0.lock().unwrap()[&creator]
        .task_watch
        .queued
        .is_empty());
    set_grant(&state);
    assert_creator_delivery_routes(&state, &creator, &request, || with_binding(&binding));
    assert_creator_selection_is_bound(&state, app.handle().clone(), &binding, &request);
    assert_creator_close_routing(&state, &binding, &request, &creator);
    assert!(with_binding(&binding).is_err(), "closed creator");
    state.0.lock().unwrap().clear();
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
}

fn assert_creator_delivery_routes(
    state: &RpcGlobalState,
    creator: &str,
    request: &str,
    send: impl Fn() -> Result<(Value, Option<FollowUp>), String>,
) {
    for (busy, route) in [(false, "prompt"), (true, "steer")] {
        state
            .0
            .lock()
            .unwrap()
            .get_mut(creator)
            .unwrap()
            .notification
            .busy = busy;
        let (receipt, wake) = send().unwrap();
        assert!(matches!(wake, Some(FollowUp::Deliver(target)) if target == creator));
        assert_eq!(receipt["creatorRequestId"], request);
        assert_eq!(receipt["delivery"], "queued");
        assert_eq!(receipt["route"], route);
        let mut handles = state.0.lock().unwrap();
        let handle = handles.get_mut(creator).unwrap();
        handle.notification.busy = false;
        let queued = handle.task_watch.queued.pop().unwrap();
        assert!(
            matches!(queued, Queued::Message { sender, text, duty: false } if sender == "caller" && text.starts_with("Questionnaire answers:"))
        );
    }
}

fn request_creator_close(
    state: &RpcGlobalState,
    binding: &Binding,
    request: &str,
) -> (Value, Option<FollowUp>) {
    apply(
        &mut state.0.lock().unwrap(),
        "caller",
        binding,
        Request::Close {
            task: None,
            creator_request_id: Some(request.into()),
            role: None,
        },
    )
    .unwrap()
}

fn assert_creator_close_routing(
    state: &RpcGlobalState,
    binding: &Binding,
    request: &str,
    creator: &str,
) {
    set_grant(state);
    assert!(matches!(
        request_creator_close(state, binding, request).1,
        Some(FollowUp::Close(_))
    ));
    state.0.lock().unwrap().remove(creator);
    assert_eq!(
        request_creator_close(state, binding, request).0["status"],
        "refused"
    );
}

fn assert_creator_selection_is_bound<R: Runtime>(
    state: &RpcGlobalState,
    app: tauri::AppHandle<R>,
    binding: &Binding,
    request: &str,
) {
    let mut handles = state.0.lock().unwrap();
    let grant = handles
        .get("caller")
        .unwrap()
        .task_watch
        .coordinator
        .as_ref()
        .unwrap()
        .grant()
        .unwrap();
    let message = Message {
        task: None,
        creator_request_id: Some(request.into()),
        role: Some(Role::Planning),
        text: "Direction after selection".into(),
        selection: Some(serde_json::from_value(json!({"thinkingLevel":"off"})).unwrap()),
        coordinator_grant_id: Some(grant.grant_id),
    };
    let choice = message.selection.as_ref().unwrap();
    let attempt = super::super::selection::Attempt::reserve(
        &mut handles,
        "caller",
        binding.clone(),
        &message,
        choice,
    )
    .unwrap();
    handles
        .get("caller")
        .unwrap()
        .task_watch
        .revoke_operator(GrantEnd::Stop);
    drop(handles);
    let reply = attempt.run(
        &state.0,
        &EventLoopEmitter::new(app, "caller".into(), 1),
        &message,
        choice,
    );
    assert_eq!(reply["delivery"], "withheld");
}

fn obstruct_fixture(state: &RpcGlobalState, flag: &str) {
    let mut handles = state.0.lock().unwrap();
    let target = handles.get_mut("worker").unwrap();
    target.notification.busy = flag == "busy";
    target
        .notification
        .command(&json!({"type":"extension_ui_response", "id":"q"}));
    target.task_watch.queued.clear();
    if flag == "queued" {
        target.task_watch.enqueue(Queued::Message {
            sender: "caller".into(),
            text: "Already queued".into(),
            duty: false,
        });
    }
    let mut live = target.recovery.lock().unwrap();
    for kind in ["ui_prompt_end", "agent_settled", "compaction_end"] {
        live.observe_with_measurement(json!({"type":kind}), 0, None);
    }
    let event = match flag {
        "question" => {
            json!({"type":"extension_ui_request", "method":"input", "id":"q", "title":"Wait"})
        }
        "ui-prompt" => json!({"type":"ui_prompt_start"}),
        "compacting" => json!({"type":"compaction_start"}),
        "tool" => json!({"type":"tool_execution_start", "toolCallId":"tool"}),
        "unconfirmed" => json!({"type":"tool_execution_start", "toolCallId":"x".repeat(513)}),
        _ => return,
    };
    target.notification.observe(&event);
    live.observe_with_measurement(event, 0, None);
    if flag == "ui-prompt" {
        live.observe_with_measurement(json!({"type":"agent_settled"}), 0, None);
    }
}

fn bind_selection_worker<R: Runtime>(
    state: &RpcGlobalState,
    app: tauri::AppHandle<R>,
    binding: &Binding,
    task: &Path,
) {
    let mut handles = state.0.lock().unwrap();
    let caller = handles.get_mut("caller").unwrap();
    caller.task_watch.binding = Some(binding.clone());
    caller.task_watch.coordinator = Some(super::super::coordinator::Control::new(
        app,
        "caller".into(),
    ));
    let worker = handles.get_mut("worker").unwrap();
    worker.task_path = Some(task.to_str().unwrap().into());
    worker.task_watch.binding = Some(Binding {
        transcript: "/target.jsonl".into(),
        ..binding.clone()
    });
}

fn plain_task_message(
    state: &RpcGlobalState,
    binding: &Binding,
    task: &str,
    role: Option<Role>,
) -> Result<(Value, Option<FollowUp>), String> {
    apply(
        &mut state.0.lock().unwrap(),
        "caller",
        binding,
        Request::Message(Message {
            task: Some(task.into()),
            creator_request_id: None,
            role,
            text: "Fixture decision".into(),
            selection: None,
            coordinator_grant_id: None,
        }),
    )
}

fn assert_watched_task_refuses_without_grant(
    state: &RpcGlobalState,
    binding: &Binding,
    task: &str,
) {
    subscribe(binding, task).unwrap();
    for role in [None, Some(Role::Implementation)] {
        assert!(plain_task_message(state, binding, task, role)
            .unwrap_err()
            .starts_with("Coordinator mode is off"));
    }
    let reference = task_reference(Path::new(&binding.workspace), task, true).unwrap();
    store::update(&binding.store, &binding.workspace, |w| {
        Ok(w.unsubscribe(&reference, &binding.transcript))
    })
    .unwrap();
}

#[test]
fn idle_selection_rechecks_grant_scope_and_busy_target_before_use() {
    use super::super::{selection::Attempt, InputHold};
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    fs::write(workspace.join("README.md"), "Fixture").unwrap();
    fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    let task = world.task("E0001-demo", "T0001-one", "🟡 In progress");
    let state = RpcGlobalState::new();
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let children = ["caller", "worker"].map(|sid| register_fixture_session(&state, sid));
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    bind_selection_worker(&state, app.handle().clone(), &binding, &task);
    let mut message = Message {
        task: Some(task.to_str().unwrap().into()),
        creator_request_id: None,
        role: Some(Role::Implementation),
        text: "Direction".into(),
        selection: Some(serde_json::from_value(json!({"thinkingLevel":"high"})).unwrap()),
        coordinator_grant_id: Some("wrong".into()),
    };
    let reserve = |message: &Message| {
        Attempt::reserve(
            &mut state.0.lock().unwrap(),
            "caller",
            binding.clone(),
            message,
            message.selection.as_ref().unwrap(),
        )
    };
    let plain = || plain_task_message(&state, &binding, task.to_str().unwrap(), None);
    assert_watched_task_refuses_without_grant(&state, &binding, task.to_str().unwrap());
    assert!(reserve(&message)
        .err()
        .unwrap()
        .starts_with("Coordinator mode is off"));
    {
        let handles = state.0.lock().unwrap();
        assert!(handles["worker"].task_watch.queued.is_empty());
        assert!(handles["worker"].task_watch.input_hold == InputHold::None);
    }
    set_grant(&state);
    message.coordinator_grant_id = state.0.lock().unwrap()["caller"]
        .task_watch
        .coordinator
        .as_ref()
        .unwrap()
        .grant()
        .map(|grant| grant.grant_id);
    assert!(plain().unwrap_err().contains("outside this coordinator"));
    assert!(reserve(&message).is_err(), "out of scope");
    subscribe(&binding, task.to_str().unwrap()).unwrap();
    assert_eq!(plain().unwrap().0["delivery"], "queued");
    obstruct_fixture(&state, "none");
    fs::write(
        task.join("kanban.json"),
        br#"{"scheduler":{"pauseRequested":true}}"#,
    )
    .unwrap();
    assert!(reserve(&message).is_err(), "Pause holds");
    fs::write(task.join("kanban.json"), br#"{"scheduler":{}}"#).unwrap();
    assert_selection_obstructions(&state, || reserve(&message));
    let attempt = reserve(&message).expect("settled scoped session reserves selection");
    assert!(
        reserve(&message).is_err(),
        "a competing switch cannot reserve the inbox"
    );
    state.0.lock().unwrap()["caller"]
        .task_watch
        .revoke_operator(GrantEnd::Stop);
    let emitter = EventLoopEmitter::new(app.handle().clone(), "caller".into(), 1);
    let receipt = attempt.run(
        &state.0,
        &emitter,
        &message,
        message.selection.as_ref().unwrap(),
    );
    assert_eq!(receipt["status"], "rejected");
    assert_eq!(receipt["delivery"], "withheld");
    let mut handles = state.0.lock().unwrap();
    assert!(handles["worker"].task_watch.queued.is_empty());
    assert!(handles["worker"].task_watch.input_hold == InputHold::None);
    handles.clear();
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
}

fn assert_selection_obstructions(
    state: &RpcGlobalState,
    reserve: impl Fn() -> Result<super::super::selection::Attempt, String>,
) {
    for (flag, reason) in [
        ("busy", "The target has an active turn"),
        ("question", "The target has an unanswered question"),
        ("ui-prompt", "The target has an unanswered question"),
        ("queued", "The target has pending session input"),
        ("compacting", "The target is compacting its context"),
        ("tool", "The target has a running tool"),
        (
            "unconfirmed",
            "The target's current activity could not be confirmed",
        ),
    ] {
        obstruct_fixture(state, flag);
        assert_eq!(reserve().err().as_deref(), Some(reason), "{flag}");
    }
    obstruct_fixture(state, "none");
}

fn register_settings_session<R: Runtime>(
    app: tauri::AppHandle<R>,
    id: &'static str,
    transcript: &'static str,
) -> (Child, std::sync::mpsc::Receiver<Value>) {
    use std::io::{BufRead, BufReader};
    use tauri::Manager;
    let mut child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let requests = BufReader::new(child.stdout.take().unwrap());
    register_session_handle(
        id,
        &app.state::<RpcGlobalState>().0,
        child.stdin.take().unwrap(),
        child.id(),
        None,
    )
    .unwrap();
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut model = json!({"provider":"fixture", "id":"original"});
        let mut level = json!("off");
        for line in requests.lines() {
            let request: Value = serde_json::from_str(&line.unwrap()).unwrap();
            let data = match request["type"].as_str().unwrap() {
                "get_state" => json!({"sessionFile":transcript, "isStreaming":false,
                    "isCompacting":false, "pendingMessageCount":0, "model":model,
                    "thinkingLevel":level}),
                "get_available_models" => json!({"models":[{"provider":"fixture", "id":"target"}]}),
                "get_available_thinking_levels" => json!({"levels":["off", "high"]}),
                "set_model" => {
                    model = json!({"provider":request["provider"], "id":request["modelId"]});
                    json!({})
                }
                "set_thinking_level" => {
                    level = request["level"].clone();
                    json!({})
                }
                _ => json!({}),
            };
            app.state::<RpcGlobalState>()
                .0
                .lock()
                .unwrap()
                .get_mut(id)
                .unwrap()
                .notification
                .observe(&json!({"type":"response", "id":request["id"],
                    "command":request["type"], "success":true, "data":data}));
            if sender.send(request).is_err() {
                break;
            }
        }
    });
    (child, receiver)
}

fn switch_message(state: &RpcGlobalState, task: &Path) -> Message {
    let grant = state.0.lock().unwrap()["caller"]
        .task_watch
        .coordinator
        .as_ref()
        .unwrap()
        .grant()
        .unwrap();
    Message {
        task: Some(task.to_str().unwrap().into()),
        creator_request_id: None,
        role: Some(Role::Implementation),
        text: "Direction after selection".into(),
        selection: Some(
            serde_json::from_value(
                json!({"model":{"provider":"fixture", "id":"target"}, "thinkingLevel":"high"}),
            )
            .unwrap(),
        ),
        coordinator_grant_id: Some(grant.grant_id),
    }
}

#[test]
fn a_confirmed_switch_delivers_the_message_after_a_questionnaire_reply() {
    use super::super::selection::Attempt;
    use tauri::Manager;
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    fs::write(workspace.join("README.md"), "Fixture").unwrap();
    fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    let task = world.task("E0001-demo", "T0001-one", "🟡 In progress");
    fs::write(task.join("kanban.json"), br#"{"scheduler":{}}"#).unwrap();
    let app = mock_builder()
        .manage(RpcGlobalState::new())
        .build(mock_context(noop_assets()))
        .unwrap();
    let state = app.state::<RpcGlobalState>();
    let mut caller = register_fixture_session(&state, "caller");
    let (mut worker, requests) =
        register_settings_session(app.handle().clone(), "worker", "/target.jsonl");
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    bind_selection_worker(&state, app.handle().clone(), &binding, &task);
    set_grant(&state);
    subscribe(&binding, task.to_str().unwrap()).unwrap();
    let message = switch_message(&state, &task);
    let choice = message.selection.as_ref().unwrap();
    let reserve = || {
        Attempt::reserve(
            &mut state.0.lock().unwrap(),
            "caller",
            binding.clone(),
            &message,
            choice,
        )
    };
    {
        let mut handles = state.0.lock().unwrap();
        let worker = handles.get_mut("worker").unwrap();
        for event in [
            json!({"type":"agent_start"}),
            json!({"type":"message_end", "message":{"role":"assistant",
                "content":[{"type":"text", "text":"{\"type\":\"pivan-questionnaire\"}"}]}}),
            json!({"type":"agent_settled"}),
        ] {
            worker.notification.observe(&event);
            worker
                .recovery
                .lock()
                .unwrap()
                .observe_with_measurement(event, 0, None);
        }
    }
    let receipt = reserve().unwrap().run(
        &state.0,
        &EventLoopEmitter::new(app.handle().clone(), "caller".into(), 1),
        &message,
        choice,
    );
    assert_eq!(receipt["delivery"], "queued", "{receipt}");
    assert_eq!(
        receipt["applied"],
        json!({"model":"fixture/target", "thinkingLevel":"high"})
    );
    let prompt = loop {
        let request = requests
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        if request["type"] == "prompt" {
            break request;
        }
    };
    assert!(prompt["message"]
        .as_str()
        .unwrap()
        .contains("Direction after selection"));
    state.0.lock().unwrap().clear();
    for child in [&mut caller, &mut worker] {
        assert!(child.wait().unwrap().success());
    }
}

#[test]
fn notify_uses_caller_defaults_and_rejects_unknown_targets_without_a_grant() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    let task_path = world.task("E0001-demo", "T0001-one", "🟡 In progress");
    let helper_task = world.task("E0001-demo", "T0002-two", "🟡 In progress");
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    let state = RpcGlobalState::new();
    let mut caller = register_fixture_session(&state, "caller");
    let mut helper = register_fixture_session(&state, "helper");
    let mut handles = state.0.lock().unwrap();
    handles.get_mut("helper").unwrap().task_watch.binding = Some(Binding {
        transcript: "/helper.jsonl".into(),
        ..binding.clone()
    });
    let origin = handles.get_mut("caller").unwrap();
    origin.task_watch.binding = Some(binding.clone());
    origin.task_path = Some(task_path.to_str().unwrap().into());

    let route = |handles: &mut Handles, task: Option<&str>, session: Option<&str>| {
        apply(
            handles,
            "caller",
            &binding,
            Request::Notify {
                task: task.map(str::to_owned),
                session: session.map(str::to_owned),
                text: "Fixture reason".into(),
            },
        )
    };
    let Some(FollowUp::Notify(notice)) = route(&mut handles, None, None).unwrap().1 else {
        panic!("expected one notification");
    };
    assert_eq!(notice.target.session_id, "caller");
    assert_eq!(
        notice.target.task.as_deref(),
        Some("epics/E0001-demo/T0001-one")
    );
    let Some(FollowUp::Notify(notice)) = route(&mut handles, None, Some("helper")).unwrap().1
    else {
        panic!("expected one notification to the explicit session");
    };
    assert_eq!(notice.target.session_id, "helper");
    assert!(
        notice.target.task.is_none(),
        "do not borrow the caller's task"
    );
    handles.get_mut("helper").unwrap().task_path = Some(helper_task.to_str().unwrap().into());
    for (task, expected) in [
        (None, "epics/E0001-demo/T0002-two"),
        (task_path.to_str(), "epics/E0001-demo/T0001-one"),
    ] {
        let Some(FollowUp::Notify(notice)) = route(&mut handles, task, Some("helper")).unwrap().1
        else {
            panic!("expected one notification to the explicit session");
        };
        assert_eq!(notice.target.task.as_deref(), Some(expected));
    }
    assert!(route(&mut handles, None, Some("missing")).is_err());
    assert!(route(&mut handles, Some("epics/E0001-demo/T0003-missing"), None).is_err());
    handles.clear();
    assert!(caller.wait().unwrap().success());
    assert!(helper.wait().unwrap().success());
}

#[test]
fn exact_target_selection_checks_role_and_rejects_ambiguity() {
    let candidates = [("create", Role::Planning), ("run", Role::Implementation)];
    assert!(select_target(candidates.into_iter(), None)
        .unwrap_err()
        .contains("--role"));
    assert_eq!(
        select_target(candidates.into_iter(), Some(Role::Planning)).unwrap(),
        "create"
    );
    assert_eq!(
        select_target(candidates.into_iter(), Some(Role::Implementation)).unwrap(),
        "run"
    );
    assert_eq!(
        select_target(candidates[1..].iter().copied(), None).unwrap(),
        "run"
    );
    assert!(
        select_target(candidates[..1].iter().copied(), Some(Role::Implementation))
            .unwrap_err()
            .contains("No live session")
    );
    assert!(select_target(
        [candidates[1], candidates[1]].into_iter(),
        Some(Role::Implementation)
    )
    .is_err());
}

#[test]
fn a_reviewer_is_addressed_by_its_own_role_and_never_blocks_the_worker() {
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    fs::write(workspace.join("README.md"), "Fixture").unwrap();
    fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    let task_path = world.task("E0001-demo", "T0001-one", "✅ Done");
    let task_path = task_path.to_str().unwrap();
    let task = "epics/E0001-demo/T0001-one";
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    subscribe(&binding, task).unwrap();
    let state = RpcGlobalState::new();
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let mut children =
        ["caller", "worker", "reviewer"].map(|id| register_fixture_session(&state, id));
    {
        let mut handles = state.0.lock().unwrap();
        for id in ["caller", "worker", "reviewer"] {
            let handle = handles.get_mut(id).unwrap();
            handle.task_watch.binding = Some(Binding {
                transcript: format!("/{id}.jsonl"),
                ..binding.clone()
            });
            handle.task_path = (id != "caller").then(|| task_path.to_owned());
            handle.task_watch.display_type = (id == "reviewer")
                .then_some(pivan_domain::pi_history::PiSessionDisplayType::Reviewer);
        }
        let caller = handles.get_mut("caller").unwrap();
        caller.task_watch.binding = Some(binding.clone());
        caller.task_watch.coordinator = Some(super::super::coordinator::Control::new(
            app.handle().clone(),
            "caller".into(),
        ));
    }
    set_grant(&state);
    let handles = state.0.lock().unwrap();
    let target = |role| on_task(&handles, &binding, task, role, None, |_| true).map(str::to_owned);
    assert_eq!(target(Some(Role::Review)).unwrap(), "reviewer");
    assert_eq!(target(Some(Role::Implementation)).unwrap(), "worker");
    assert!(target(None)
        .unwrap_err()
        .contains("implementation or review"));
    assert_eq!(handles["reviewer"].watch_role(), Role::Review);
    drop(handles);

    let close = Request::Close {
        task: Some(task.into()),
        creator_request_id: None,
        role: Some(Role::Review),
    };
    apply(&mut state.0.lock().unwrap(), "caller", &binding, close).unwrap();
    assert!(state.0.lock().unwrap()["reviewer"]
        .task_watch
        .pending_close
        .is_some());

    use crate::pi_rpc_ops::session_launch::check_task_is_free;
    assert!(check_task_is_free(&state.0, task_path, true)
        .unwrap_err()
        .contains("already open"));
    assert!(check_task_is_free(&state.0, task_path, false).is_err());
    state.0.lock().unwrap().remove("worker");
    check_task_is_free(&state.0, task_path, false).unwrap();
    state.0.lock().unwrap().clear();
    for child in &mut children {
        assert!(child.wait().unwrap().success());
    }
}

fn put_caller_on_duty(state: &RpcGlobalState, workspace: &str) {
    crate::duty::open_workspace(workspace).unwrap();
    let slots = Arc::<crate::duty::Slots>::default();
    assert!(slots.request(workspace, "E0001"));
    let lease = slots.admit(workspace, "E0001").unwrap();
    super::super::duty::attach(
        &mut state.0.lock().unwrap(),
        "caller",
        lease,
        Vec::new(),
        Vec::new(),
    );
}

#[test]
fn a_duty_session_reaches_a_creator_only_while_it_started_it_and_duty_is_on() {
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    fs::write(workspace.join("README.md"), "Fixture").unwrap();
    fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    crate::test_support::task_world::TaskWorld::new(&workspace).epic("E0001-demo");
    let state = RpcGlobalState::new();
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    let request = "a".repeat(32);
    let creator = format!("guided-create-task-request-{request}");
    let origin = Arc::new(Mutex::new(launching_creator(
        &workspace, &request, &creator,
    )));
    let children = ["caller", &creator].map(|id| register_fixture_session(&state, id));
    bind_fixture_sessions(
        &state,
        app.handle().clone(),
        &binding,
        origin.clone(),
        &creator,
        &request,
    );
    origin
        .lock()
        .unwrap()
        .creator_operation(&workspace, &request, "started")
        .unwrap();
    store::update(&binding.store, &binding.workspace, |w| {
        w.delegate(
            "/creator.jsonl".into(),
            binding.transcript.clone(),
            request.clone(),
            true,
        )
    })
    .unwrap();
    put_caller_on_duty(&state, &binding.workspace);
    let send = || {
        apply(
            &mut state.0.lock().unwrap(),
            "caller",
            &binding,
            Request::Message(Message {
                task: None,
                creator_request_id: Some(request.clone()),
                role: None,
                text: "Fixture decision".into(),
                selection: None,
                coordinator_grant_id: None,
            }),
        )
    };
    let close = || request_creator_close(&state, &binding, &request);
    assert_eq!(
        send().unwrap_err(),
        "A duty session only messages sessions it started. No message was sent."
    );
    assert_eq!(
        close().0["reason"],
        "A duty session closes only its reviewers and creators, and the original worker of an open item"
    );
    super::super::duty::record_started(&mut state.0.lock().unwrap(), "caller", &creator);
    assert_eq!(send().unwrap().0["delivery"], "queued");
    let queued = state
        .0
        .lock()
        .unwrap()
        .get_mut(&creator)
        .unwrap()
        .task_watch
        .queued
        .pop();
    assert!(matches!(
        queued,
        Some(Queued::Message { sender, duty: true, .. }) if sender == "caller"
    ));
    assert!(matches!(close().1, Some(FollowUp::Close(_))));
    crate::duty::set_enabled(Some(&binding.workspace), false).unwrap();
    assert_eq!(
        send().unwrap_err(),
        "Duty is off for this epic or this session was stopped. No message was sent."
    );
    assert_eq!(close().0["reason"], "Coordinator mode is off");
    state.0.lock().unwrap().clear();
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
}
