use super::*;
use crate::{
    pi_rpc_ops::{live_process::register_session_handle, RpcGlobalState},
    task_created, task_start,
};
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
fn lists_only_this_conversations_task_and_creator_watches() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    world.task("E0001-demo", "T0001-one", "🟡 In progress");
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
    assert_eq!(
        list(),
        json!({"status":"ok", "subscriptions":[
            {"task":task,"stale":false,"creator":false},
            {"task":stale,"stale":true,"creator":false},
            {"creatorRequestId":request,"creator":true}
        ]})
    );
    store::update(&binding.store, &binding.workspace, |w| {
        w.bind_creator("/creator", task, "published")
    })
    .unwrap();
    assert_eq!(list()["subscriptions"].as_array().unwrap().len(), 2);
}

#[test]
fn message_checks_subscription_before_looking_for_a_live_target() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    world.task("E0001-demo", "T0001-one", "🟡 In progress");
    let binding = Binding {
        workspace: workspace.to_str().unwrap().into(),
        transcript: "/caller.jsonl".into(),
        store: workspace.join("store.json"),
    };
    let task = "epics/E0001-demo/T0001-one";
    let mut handles = std::collections::HashMap::new();
    let message = || Request::Message {
        task: Some(task.into()),
        creator_request_id: None,
        role: None,
        text: "Direction".into(),
    };
    assert!(apply(&mut handles, "caller", &binding, message())
        .unwrap_err()
        .contains("not subscribed"));
    subscribe(&binding, task).unwrap();
    assert!(apply(&mut handles, "caller", &binding, message())
        .unwrap_err()
        .contains("No live session"));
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
    let message = || Request::Message {
        task: None,
        creator_request_id: Some(request.clone()),
        role: None,
        text: "Questionnaire answers:\nFixture".into(),
    };
    let with_binding =
        |binding: &Binding| apply(&mut state.0.lock().unwrap(), "caller", binding, message());
    assert!(with_binding(&binding).is_err(), "launch not yet confirmed");
    origin
        .lock()
        .unwrap()
        .creator_operation(&workspace, &request, "started")
        .unwrap();
    assert!(with_binding(&binding).is_err(), "no creator watch");
    let try_close = || {
        apply(
            &mut state.0.lock().unwrap(),
            "caller",
            &binding,
            Request::Close {
                task: None,
                creator_request_id: Some(request.clone()),
                role: None,
            },
        )
        .unwrap()
    };
    assert_eq!(try_close().0["reason"], "Act as operator is off");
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
    for decision in [false, true] {
        if decision {
            set_grant(&state);
        }
        let (receipt, wake) = with_binding(&binding).unwrap();
        assert!(matches!(wake, Some(FollowUp::Deliver(target)) if target == creator));
        assert_eq!(receipt["creatorRequestId"], request);
        let queued = state
            .0
            .lock()
            .unwrap()
            .get_mut(&creator)
            .unwrap()
            .task_watch
            .queued
            .pop()
            .unwrap();
        assert!(
            matches!(queued, Queued::Message { sender, text, decision: actual } if sender == "caller" && text.starts_with("Questionnaire answers:") && actual == decision)
        );
    }
    assert!(matches!(try_close().1, Some(FollowUp::Close(_))));
    state.0.lock().unwrap().remove(&creator);
    assert_eq!(try_close().0["status"], "refused");
    assert!(with_binding(&binding).is_err(), "closed creator");
    state.0.lock().unwrap().clear();
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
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
