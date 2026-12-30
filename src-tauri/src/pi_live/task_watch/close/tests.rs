use super::*;
use crate::pi_rpc_ops::{live_process::register_session_handle, RpcGlobalState};
use std::{
    fs,
    process::{Child, Command, Stdio},
};
use tauri::{
    test::{mock_builder, mock_context, noop_assets},
    Listener,
};

const TASK: &str = "epics/E0001-demo/T0001-one";

struct World {
    root: tempfile::TempDir,
    workspace: PathBuf,
    state: RpcGlobalState,
    binding: Binding,
    app: tauri::App<tauri::test::MockRuntime>,
    children: Vec<Child>,
}

impl World {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        fs::write(workspace.join("README.md"), "Fixture").unwrap();
        fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        crate::test_support::task_world::TaskWorld::new(&workspace).task(
            "E0001-demo",
            "T0001-one",
            "✅ Done",
        );
        let binding = Binding {
            workspace: workspace.to_str().unwrap().into(),
            transcript: "/caller.jsonl".into(),
            store: workspace.join("store.json"),
        };
        let mut world = Self {
            root,
            workspace,
            binding,
            state: RpcGlobalState::new(),
            app: mock_builder().build(mock_context(noop_assets())).unwrap(),
            children: Vec::new(),
        };
        world.session("caller", false);
        world.session("worker", true);
        world
    }

    fn session(&mut self, sid: &str, task: bool) {
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        register_session_handle(
            sid,
            &self.state.0,
            child.stdin.take().unwrap(),
            child.id(),
            None,
        )
        .unwrap();
        self.children.push(child);
        let mut handles = self.state.0.lock().unwrap();
        let handle = handles.get_mut(sid).unwrap();
        handle.task_watch.binding = Some(Binding {
            transcript: format!("/{sid}.jsonl"),
            ..self.binding.clone()
        });
        if task {
            handle.task_path = Some(self.workspace.join(TASK).to_str().unwrap().into());
        }
    }

    fn authorize(&self) {
        let mut handles = self.state.0.lock().unwrap();
        super::super::tests::assist(handles.get_mut("caller").unwrap(), "caller");
    }

    fn offer(&self) -> Result<Offer, String> {
        self.offer_to(Role::Implementation)
    }

    fn offer_to(&self, role: Role) -> Result<Offer, String> {
        prepare(
            &mut self.state.0.lock().unwrap(),
            "caller",
            &self.binding,
            Target::Helper {
                task: Some(TASK.into()),
                creator_request_id: None,
                role: Some(role),
            },
        )
    }

    fn watch(&self) {
        super::super::channel::subscribe(&self.binding, TASK).unwrap();
    }

    fn replaced(&self, transcript: Option<String>) -> Result<Offer, String> {
        prepare(
            &mut self.state.0.lock().unwrap(),
            "caller",
            &self.binding,
            Target::Replaced {
                task: TASK.into(),
                transcript,
            },
        )
    }

    fn worker_transcript(run: &str) -> String {
        format!("/kanban__workflow-{run}__attempt-1__E0001-demo__epic.md__T0001-one.jsonl")
    }

    fn link(&self, sid: &str, controls: Value) {
        let mut scheduler = controls;
        scheduler["piSession"] = json!(sid);
        scheduler["piSessionPath"] = json!(Self::worker_transcript(sid));
        write_json(
            &self.workspace.join(TASK).join("kanban.json"),
            &json!({"scheduler": scheduler}),
        )
        .unwrap();
    }

    fn pair(&mut self) {
        self.target(|worker| {
            worker.task_path = None;
            worker.task_watch.binding.as_mut().unwrap().transcript =
                Self::worker_transcript("worker");
        });
        self.session("follow-up", true);
        self.state
            .0
            .lock()
            .unwrap()
            .get_mut("follow-up")
            .unwrap()
            .task_watch
            .binding
            .as_mut()
            .unwrap()
            .transcript = Self::worker_transcript("follow-up");
        self.link("follow-up", json!({}));
    }

    fn acknowledge(&self, offer: &Offer, composer_has_input: bool) -> bool {
        permits(
            &mut self.state.0.lock().unwrap(),
            &offer.sid,
            &Reply {
                request_id: offer.id.clone(),
                composer_has_input,
            },
        )
    }

    fn target(&self, effect: impl FnOnce(&mut PiRpcSessionHandle)) {
        effect(self.state.0.lock().unwrap().get_mut("worker").unwrap());
    }

    fn observe(&self, value: Value) {
        self.target(|target| {
            target.notification.observe(&value);
            target
                .recovery
                .lock()
                .unwrap()
                .observe_with_measurement(value, 200, None);
        });
    }
}

impl Drop for World {
    fn drop(&mut self) {
        self.state.0.lock().unwrap().clear();
        for child in &mut self.children {
            assert!(child.wait().unwrap().success());
        }
        assert!(self.root.path().exists());
    }
}

#[test]
fn checks_grant_scope_and_uniqueness_before_issuing_an_offer() {
    let _env = crate::test_support::env_guard();
    let mut world = World::new();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(
        &world.workspace.clone(),
        &world.workspace.clone(),
    );
    assert_eq!(
        world.offer().unwrap_err(),
        "Only an epic assistant can close other sessions."
    );
    world.authorize();
    assert!(world.offer().unwrap_err().contains("outside"));
    world.watch();
    world.session("duplicate", true);
    assert_eq!(
        world.offer().unwrap_err(),
        "More than one live session has that role"
    );
    assert_eq!(world.state.0.lock().unwrap().len(), 3);
}

#[test]
fn restored_worker_matches_the_exact_recorded_transcript_without_a_task_context() {
    let _env = crate::test_support::env_guard();
    let mut world = World::new();
    let _workspace =
        crate::test_support::IsolatedWorkspaceRootGuard::set(&world.workspace, &world.workspace);
    world.authorize();
    world.watch();
    world.target(|target| target.task_path = None);
    assert!(world.offer().unwrap_err().contains("No live session"));
    let metadata = world.workspace.join(TASK).join("kanban.json");
    super::super::channel::write_json(
        &metadata,
        &json!({"scheduler": {
            "piSession": "prior-worker cockpit:7", "piSessionPath": "/worker.jsonl"
        }}),
    )
    .unwrap();
    world.session("ordinary", false);
    assert_eq!(world.offer().unwrap().sid, "worker");
}

#[test]
fn refuses_each_native_mechanical_blocker_for_a_replaced_worker() {
    let _env = crate::test_support::env_guard();
    let mut world = World::new();
    let _workspace =
        crate::test_support::IsolatedWorkspaceRootGuard::set(&world.workspace, &world.workspace);
    world.authorize();
    world.watch();
    world.pair();
    let offer = || world.replaced(None);
    for (event, reason) in [
        (
            json!({"type":"agent_start"}),
            "The target has an active turn",
        ),
        (
            json!({"type":"tool_execution_start", "toolCallId":"tool"}),
            "The target has a running tool",
        ),
        (
            json!({"type":"compaction_start"}),
            "The target is compacting its context",
        ),
        (
            json!({"type":"extension_ui_request", "method":"input", "id":"q", "title":"Wait"}),
            "Session has a pending question",
        ),
        (
            json!({"type":"tool_execution_start", "toolCallId":"x".repeat(513)}),
            "The target's current activity could not be confirmed",
        ),
    ] {
        world.observe(event);
        assert_eq!(offer().unwrap_err(), reason);
        world.observe(json!({"type":"compaction_end"}));
        world.observe(json!({"type":"ui_prompt_end"}));
        world.observe(json!({"type":"agent_settled"}));
        world.target(|target| target.notification.question = false);
    }
    world.target(|target| target.task_watch.input_hold = InputHold::InitialPrompt);
    assert_eq!(offer().unwrap_err(), "Session has queued or unsent input");
    world.target(|target| {
        target.task_watch.input_hold = InputHold::None;
        target.task_watch.queued.push(Queued::Message {
            sender: "caller".into(),
            text: "Waiting".into(),
            duty: false,
            yields: false,
        });
    });
    assert_eq!(offer().unwrap_err(), "Session has queued or unsent input");
    world.target(|target| {
        target.task_watch.queued.clear();
        target.notification.notification_turn = true;
    });
    assert_eq!(
        offer().unwrap_err(),
        "Session has an undelivered watch delivery"
    );
    world.target(|target| {
        target.notification.notification_turn = false;
        assert!(target.task_watch.pending_close.is_none());
    });
    for flag in ["pauseRequested", "stopRequested"] {
        world.link("follow-up", json!({(flag): true}));
        assert!(offer().unwrap_err().contains("Stop/Pause"), "{flag}");
    }
    world.link("follow-up", json!({}));
    let offer = offer().unwrap();
    assert!(!world.acknowledge(&offer, true));
    assert_eq!(
        offer.result.try_recv().unwrap(),
        refused(Some("worker"), "Composer has unsent input")
    );
    assert_eq!(world.state.0.lock().unwrap().len(), 3);
}

#[test]
fn revalidates_on_acknowledgement_and_expires_without_closing() {
    let _env = crate::test_support::env_guard();
    let world = World::new();
    let _workspace =
        crate::test_support::IsolatedWorkspaceRootGuard::set(&world.workspace, &world.workspace);
    world.authorize();
    world.watch();
    let answer = |offer: &Offer, composer_has_input| {
        permits(
            &mut world.state.0.lock().unwrap(),
            "worker",
            &Reply {
                request_id: offer.id.clone(),
                composer_has_input,
            },
        )
    };
    let offer = world.offer().unwrap();
    assert!(!answer(&offer, true));
    assert_eq!(
        offer.result.try_recv().unwrap(),
        refused(Some("worker"), "Composer has unsent input")
    );
    assert!(!answer(&offer, false));
    let offer = world.offer().unwrap();
    world.observe(json!({"type":"agent_start"}));
    assert!(!answer(&offer, false));
    assert_eq!(
        offer.result.try_recv().unwrap()["reason"],
        "The target has an active turn"
    );
    world.observe(json!({"type":"agent_settled"}));
    let offer = world.offer().unwrap();
    world.target(|target| {
        target.task_watch.pending_close.as_mut().unwrap().deadline = Instant::now()
    });
    assert!(!answer(&offer, false));
    assert_eq!(
        offer.unconfirmed(&Arc::downgrade(&world.state.0))["status"],
        "unknown"
    );
    assert!(world.state.0.lock().unwrap().contains_key("worker"));
}

#[test]
fn closes_after_a_questionnaire_reply_and_confirms_only_after_registry_removal() {
    let _env = crate::test_support::env_guard();
    let world = World::new();
    let _workspace =
        crate::test_support::IsolatedWorkspaceRootGuard::set(&world.workspace, &world.workspace);
    world.authorize();
    world.watch();
    world.observe(json!({"type":"agent_start"}));
    world.observe(json!({"type":"message_end", "message":{"role":"assistant",
        "content":[{"type":"text", "text":"{\"type\":\"pivan-questionnaire\"}"}]}}));
    world.observe(json!({"type":"agent_settled"}));
    world.observe(json!({"type":"ui_prompt_start"}));
    assert_eq!(
        world.offer().unwrap_err(),
        "The target has an unanswered question"
    );
    world.observe(json!({"type":"ui_prompt_end"}));
    let emitter = EventLoopEmitter::new(world.app.handle().clone(), "caller".into(), 1);
    let (send, receive) = mpsc::channel();
    let _listener = world.app.listen("pi-rpc:close-requested", move |event| {
        send.send(event.payload().to_owned()).unwrap()
    });
    let offer = world.offer().unwrap();
    let reply = Reply {
        request_id: offer.id.clone(),
        composer_has_input: false,
    };
    let outcome = world.workspace.join("outcome.json");
    offer.dispatch(&world.state.0, &emitter, outcome.clone());
    let event: Value =
        serde_json::from_str(&receive.recv_timeout(Duration::from_secs(2)).unwrap()).unwrap();
    assert_eq!(
        event,
        json!({"sessionId":"worker", "requestId":reply.request_id, "fallbackSessionId":"caller"})
    );
    assert!(receive.try_recv().is_err());
    assert!(!outcome.exists());
    assert!(world.offer().unwrap_err().contains("already pending"));
    let removed = {
        let mut handles = world.state.0.lock().unwrap();
        assert!(permits(&mut handles, "worker", &reply));
        assert!(!outcome.exists());
        handles.remove("worker").unwrap()
    };
    confirm_removed(removed, "worker");
    let deadline = Instant::now() + Duration::from_secs(2);
    while !outcome.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(
        super::super::channel::read_json(&outcome, 4096).unwrap(),
        closed("worker")
    );
    assert!(super::super::permission::in_scope(&world.binding, TASK).unwrap());
}

#[test]
fn replaced_never_falls_back_to_the_current_worker_or_an_unrelated_transcript() {
    let _env = crate::test_support::env_guard();
    let mut world = World::new();
    let _workspace =
        crate::test_support::IsolatedWorkspaceRootGuard::set(&world.workspace, &world.workspace);
    world.target(|worker| {
        worker.task_watch.binding.as_mut().unwrap().transcript = World::worker_transcript("worker");
    });
    world.link("worker", json!({}));
    assert!(world
        .replaced(None)
        .unwrap_err()
        .contains("Only an epic assistant"));
    world.authorize();
    assert!(world.replaced(None).unwrap_err().contains("outside"));
    world.watch();
    assert!(world
        .replaced(None)
        .unwrap_err()
        .contains("No live replaced worker"));
    world.pair();
    world.session("unrelated", false);
    world.link("worker", json!({}));
    assert!(world
        .replaced(None)
        .unwrap_err()
        .contains("No live follow-up"));
    world.link("follow-up", json!({}));
    world.session("duplicate", true);
    assert!(world
        .replaced(None)
        .unwrap_err()
        .contains("More than one live implementation"));
    drop(world.state.0.lock().unwrap().remove("duplicate").unwrap());
    assert!(world
        .replaced(Some(World::worker_transcript("follow-up")))
        .unwrap_err()
        .contains("No live replaced worker"));
    assert_eq!(world.offer().unwrap().sid, "follow-up");
    let offer = world.replaced(None).unwrap();
    assert_eq!(offer.sid, "worker");
    let mut handles = world.state.0.lock().unwrap();
    drop(handles.remove("follow-up").unwrap());
    drop(handles);
    assert!(!world.acknowledge(&offer, false));
    assert!(offer.result.try_recv().unwrap()["reason"]
        .as_str()
        .unwrap()
        .contains("No live follow-up"));
    assert!(world.state.0.lock().unwrap().contains_key("worker"));
}

#[test]
fn duty_must_have_started_the_follow_up_and_closes_only_the_reviewed_transcript() {
    let _env = crate::test_support::env_guard();
    let mut world = World::new();
    let _workspace =
        crate::test_support::IsolatedWorkspaceRootGuard::set(&world.workspace, &world.workspace);
    world.pair();
    world.session("older", false);
    crate::duty::open_workspace(&world.binding.workspace).unwrap();
    let slots = Arc::<crate::duty::Slots>::default();
    assert!(slots.request(&world.binding.workspace, "E0001"));
    let lease = slots.admit(&world.binding.workspace, "E0001").unwrap();
    {
        let mut handles = world.state.0.lock().unwrap();
        let older = handles.get_mut("older").unwrap();
        older.task_watch.binding.as_mut().unwrap().transcript = World::worker_transcript("older");
        older.notification.question = true;
        super::super::duty::attach(&mut handles, "caller", lease, Vec::new(), Vec::new());
    }
    let exact = || world.replaced(Some(World::worker_transcript("worker")));
    assert!(exact().unwrap_err().contains("this Duty session started"));
    super::super::duty::record_started(&mut world.state.0.lock().unwrap(), "caller", "follow-up");
    assert!(world
        .offer()
        .unwrap_err()
        .contains("closes only its reviewers"));
    let ambiguous = world.replaced(None).unwrap_err();
    assert!(
        ambiguous.contains("--transcript")
            && ambiguous.contains(&World::worker_transcript("older"))
    );
    let offer = exact().unwrap();
    assert_eq!(offer.sid, "worker");
    assert!(world.acknowledge(&offer, false));
    let mut handles = world.state.0.lock().unwrap();
    confirm_removed(handles.remove("worker").unwrap(), "worker");
    assert_eq!(offer.result.try_recv().unwrap(), closed("worker"));
    assert!(handles["follow-up"].task_path.is_some());
    assert!(handles.contains_key("older"));
}

#[test]
fn a_grant_ending_between_offer_and_acknowledgement_refuses_the_close() {
    let _env = crate::test_support::env_guard();
    let world = World::new();
    let _workspace =
        crate::test_support::IsolatedWorkspaceRootGuard::set(&world.workspace, &world.workspace);
    let answer = |offer: &Offer, refusal: &str| {
        let reply = Reply {
            request_id: offer.id.clone(),
            composer_has_input: false,
        };
        assert!(!permits(
            &mut world.state.0.lock().unwrap(),
            "worker",
            &reply
        ));
        assert_eq!(
            offer.result.try_recv().unwrap(),
            refused(Some("worker"), refusal)
        );
    };
    world.authorize();
    world.watch();
    let offer = world.offer().unwrap();
    world.authorize();
    answer(
        &offer,
        "This session's conversation changed; nothing was closed",
    );

    crate::duty::open_workspace(&world.binding.workspace).unwrap();
    let slots = Arc::<crate::duty::Slots>::default();
    assert!(slots.request(&world.binding.workspace, "E0001"));
    let lease = slots.admit(&world.binding.workspace, "E0001").unwrap();
    let closed_at = chrono::Utc::now() + chrono::Duration::seconds(5);
    fs::write(
        world.workspace.join(TASK).join("checklist.md"),
        format!(
            "## Status: ✅ Done\n**Closed at:** {}\n",
            closed_at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
        ),
    )
    .unwrap();
    world
        .state
        .0
        .lock()
        .unwrap()
        .get_mut("caller")
        .unwrap()
        .task_watch
        .display_type = None;
    super::super::duty::attach(
        &mut world.state.0.lock().unwrap(),
        "caller",
        lease,
        Vec::new(),
        Vec::new(),
    );
    world.target(|target| {
        target.task_watch.display_type =
            Some(pivan_domain::pi_history::PiSessionDisplayType::Reviewer)
    });
    super::super::duty::record_started(&mut world.state.0.lock().unwrap(), "caller", "worker");
    let offer = world.offer_to(Role::Review).unwrap();
    crate::duty::set_enabled(Some(&world.binding.workspace), false).unwrap();
    answer(
        &offer,
        "Duty is off for this epic or this session was stopped. Nothing was closed.",
    );
}
