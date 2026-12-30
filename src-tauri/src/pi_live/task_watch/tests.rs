use super::*;
use crate::test_support::task_world::TaskWorld;
use pivan_domain::pi_live::task_watch::{delivery::delivery_input, turn::Input};
use serde_json::json;

pub(super) fn assist(handle: &mut crate::pi_rpc_ops::PiRpcSessionHandle, sid: &str) {
    handle.task_watch.display_type = Some(pivan_domain::pi_history::PiSessionDisplayType::Epic);
    handle.task_watch.grant = Some(pivan_domain::task_authority::CoordinatorGrant {
        session_id: sid.into(),
        grant_id: new_grant_id(),
        duty: false,
    });
}

pub(super) fn event(task: &str, role: Role, response: &str) -> IdleEvent {
    IdleEvent {
        version: 1,
        kind: "session.idle".into(),
        id: uuid::Uuid::new_v4().to_string(),
        time: now(),
        source: Source {
            task: task.into(),
            task_id: "T0001".into(),
            creator_request_id: None,
            session_id: "source".into(),
            role,
        },
        payload: Payload {
            lane: None,
            ended_with: "normal".into(),
            last_response: response.into(),
            truncated: false,
            transcript: "/history.jsonl".into(),
            recorded_facts: None,
        },
    }
}

#[test]
fn offline_events_survive_reopen_and_keep_latest_per_task_and_role() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let world = TaskWorld::new(&workspace);
    world.task("E0001-demo", "T0001-one", "🟡 In progress");
    let workspace = workspace.to_str().unwrap();
    let path = root.path().join("watches.json");
    let task = "epics/E0001-demo/T0001-one";
    store::update(&path, workspace, |w| {
        w.subscribe(task, "/watcher.jsonl")?;
        w.retain(
            "/stranger.jsonl",
            event(task, Role::Implementation, "not subscribed"),
        );
        w.retain("/watcher.jsonl", event(task, Role::Implementation, "old"));
        w.retain("/watcher.jsonl", event(task, Role::Planning, "plan"));
        w.retain(
            "/watcher.jsonl",
            event(task, Role::Implementation, "latest"),
        );
        Ok(())
    })
    .unwrap();
    let retained = store::read(&path, workspace, |w| {
        assert_eq!(w.subscribers(task).count(), 1);
        assert!(store::available(w, workspace, "/stranger.jsonl").is_empty());
        assert!(store::available(w, workspace, "/fork.jsonl").is_empty());
        store::available(w, workspace, "/watcher.jsonl")
    })
    .unwrap();
    assert_eq!(
        retained
            .iter()
            .map(|event| event.payload.last_response.as_str())
            .collect::<Vec<_>>(),
        ["latest", "plan"]
    );
    store::update(&path, workspace, |w| {
        w.acknowledge("/watcher.jsonl", &retained[..1]);
        assert_eq!(store::available(w, workspace, "/watcher.jsonl").len(), 1);
        assert!(w.unsubscribe(task, "/watcher.jsonl"));
        assert!(store::available(w, workspace, "/watcher.jsonl").is_empty());
        assert!(!w.contains(task, "/watcher.jsonl"));
        Ok(())
    })
    .unwrap();
}

#[test]
fn terminal_implementation_events_and_duty_items_share_saved_facts() {
    let root = tempfile::tempdir().unwrap();
    let world = TaskWorld::new(root.path());
    let task = "epics/E0001-demo/T0001-one";
    let folder = world.task("E0001-demo", "T0001-one", "✅ Done");
    let board = folder.join("kanban.json");
    std::fs::write(&board, json!({
        "schemaVersion": 1,
        "currentLane": "Review/PR",
        "repositories": [{"pullRequests": [{"number": 19, "state": "merged", "ci": "success"}]}],
    }).to_string()).unwrap();
    let binding = Binding {
        workspace: root.path().to_str().unwrap().into(),
        transcript: "/worker.jsonl".into(),
        store: root.path().join("watches.json"),
    };
    let event = |role| {
        let reply = "é".repeat(5000);
        let (ending, response) = run_turn(&mut Turn::default(), Input::Direct, &reply).unwrap();
        idle_event(
            &binding,
            task.into(),
            None,
            "worker",
            role,
            ending,
            response,
        )
    };
    let worker = event(Role::Implementation);
    assert_eq!(worker.payload.lane.as_deref(), Some("Review/PR"));
    assert!(worker.payload.truncated);
    let facts = worker.payload.recorded_facts.as_deref().unwrap();
    assert!(facts.contains("PR #19"));
    assert!(facts.contains("Friction: 0 total, 0 unprocessed"));
    let item = pivan_domain::duty::open_item(task, 1, "", "").unwrap();
    let listed = duty::task_item(&HashMap::new(), &binding.workspace, &item);
    assert_eq!(listed["recordedFacts"], facts);
    for role in [Role::Planning, Role::Review, Role::Friction] {
        let wire = serde_json::to_value(event(role)).unwrap();
        assert_eq!(wire["source"]["role"], role.label());
        assert!(wire["payload"].get("recordedFacts").is_none());
    }

    crate::test_support::task_world::write_status(&folder, "❌ Cancelled");
    std::fs::write(&board, "broken JSON").unwrap();
    std::fs::write(folder.join("friction.md"), [0xff]).unwrap();
    let cancelled = event(Role::Implementation).payload.recorded_facts.unwrap();
    assert!(cancelled.contains("PR records: unavailable"));
    assert!(cancelled.contains("Friction: unavailable"));
    assert_eq!(
        event(Role::Implementation)
            .payload
            .recorded_facts
            .as_deref(),
        Some(cancelled.as_str())
    );

    crate::test_support::task_world::write_status(&folder, "🟡 In progress");
    assert!(event(Role::Implementation).payload.recorded_facts.is_none());
}

fn run_turn(turn: &mut Turn, input: Input, text: &str) -> Option<(&'static str, turn::Response)> {
    turn.observe(&json!({"type":"agent_start"}), Input::Direct);
    turn.observe(
        &json!({"type":"message_start","message":{"role":"user"}}),
        input,
    );
    turn.observe(&json!({"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":text}]}}), Input::Direct);
    turn.settle(false)
}

#[test]
fn mutual_watch_stops_after_real_input_and_one_delivery() {
    let mut a = Turn::default();
    let mut b = Turn::default();
    assert!(run_turn(&mut a, Input::Direct, "real operator activity").is_some());
    assert!(run_turn(&mut b, Input::WatchEvents, "answer to A's event").is_none());
    assert!(a.settle(false).is_none());
    assert!(run_turn(&mut b, Input::Direct, "new real activity").is_some());
    assert!(run_turn(&mut a, Input::WatchEvents, "answer to B's event").is_none());
}

#[test]
fn a_message_gets_a_reply_but_the_reply_event_does_not_bounce() {
    let mut worker = Turn::default();
    let mut coordinator = Turn::default();
    let (ending, reply) = run_turn(&mut worker, Input::TaskMessage, "Questionnaire").unwrap();
    assert_eq!(ending, "normal");
    assert_eq!(reply.text, "Questionnaire");
    assert!(run_turn(&mut coordinator, Input::WatchEvents, "Planning next action").is_none());
}

#[test]
fn messages_and_mixed_deliveries_report_normal_error_and_stop() {
    for mixed in [false, true] {
        let mut entries = vec![Queued::Message {
            sender: "caller".into(),
            text: "Next step".into(),
            duty: false,
            yields: false,
        }];
        if mixed {
            entries.push(Queued::Event(Box::new(event(
                "task",
                Role::Planning,
                "plan",
            ))));
        }
        for ending in ["normal", "error", "stop"] {
            let mut turn = Turn::default();
            turn.observe(
                &json!({"type":"message_start","message":{"role":"user"}}),
                delivery_input(&entries),
            );
            turn.observe(
                &json!({"type":"message_end","message":{"role":"assistant","content":"worker reply"}}),
                Input::Direct,
            );
            if ending == "error" {
                turn.observe(&json!({"type":"error"}), Input::Direct);
            }
            assert!(turn.injected(), "clear the injected turn's busy state");
            assert!(!turn.event_only(), "allow Start and successor settlement");
            let (actual, reply) = turn.settle(ending == "stop").unwrap();
            assert_eq!(actual, ending);
            assert_eq!(reply.text, "worker reply");
        }
    }
}

#[test]
fn idle_reports_the_latest_steer_reply_not_a_follow_up_reply() {
    let binding = Binding {
        workspace: String::new(),
        transcript: "/worker.jsonl".into(),
        store: PathBuf::new(),
    };
    for (case, tools, inputs, expected) in [
        (
            "mid-run steer",
            true,
            &[Input::TaskMessage][..],
            "message reply",
        ),
        (
            "last-turn steer",
            false,
            &[Input::TaskMessage][..],
            "message reply",
        ),
        (
            "steer then event follow-up",
            true,
            &[Input::TaskMessage, Input::WatchEvents][..],
            "message reply",
        ),
        (
            "watch follow-up only",
            false,
            &[Input::WatchEvents][..],
            "original reply",
        ),
    ] {
        let mut turn = Turn::default();
        let user = json!({"type":"message_start","message":{"role":"user"}});
        turn.observe(&json!({"type":"agent_start"}), Input::Direct);
        turn.observe(&user, Input::Direct);
        let tool_results = if tools {
            json!([{"role":"toolResult"}])
        } else {
            json!([])
        };
        turn.observe(
            &json!({"type":"turn_end","message":{"role":"assistant","content":"original reply"},"toolResults":tool_results}),
            Input::Direct,
        );
        let mut last_assistant = json!(null);
        for &input in inputs {
            turn.observe(&json!({"type":"turn_start"}), Input::Direct);
            turn.observe(&user, input);
            let reply = if input == Input::TaskMessage {
                "message reply"
            } else {
                "watch reply"
            };
            last_assistant = json!({"role":"assistant","content":reply});
            turn.observe(
                &json!({"type":"turn_end","message":last_assistant}),
                Input::Direct,
            );
        }
        turn.observe(
            &json!({"type":"agent_end","messages":[last_assistant]}),
            Input::Direct,
        );
        assert!(turn.injected(), "{case}");
        let (ending, response) = turn.settle(false).expect(case);
        let idle = idle_event(
            &binding,
            String::new(),
            None,
            "worker",
            Role::Implementation,
            ending,
            response,
        );
        assert_eq!(idle.kind, "session.idle", "{case}");
        assert_eq!(idle.payload.last_response, expected, "{case}");
        assert!(turn.settle(false).is_none(), "{case}");
    }
}

#[test]
fn response_is_unchanged_except_for_utf8_cap_and_uses_settlement_facts() {
    let mut turn = Turn::default();
    let text = format!("  Stop?\n{}", "🍏".repeat(3000));
    let (ended, response) = run_turn(&mut turn, Input::Direct, &text).unwrap();
    assert_eq!(ended, "normal");
    assert!(response.truncated);
    assert!(text.starts_with(&response.text));
    assert!(response.text.len() <= 8192);
    turn.observe(&json!({"type":"agent_start"}), Input::Direct);
    turn.observe(&json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","content":"partial  "}}), Input::Direct);
    let (ended, response) = turn.settle(false).unwrap();
    assert_eq!(ended, "error");
    assert_eq!(response.text, "partial  ");
}

#[test]
fn delegated_watch_binds_to_the_published_task_without_watching_other_creators() {
    let mut watches = pivan_domain::pi_live::task_watch::Watches::default();
    let task = "epics/E0001-demo/T0001-one";
    let request = "a".repeat(32);
    watches
        .delegate("/creator".into(), "/caller".into(), request.clone(), true)
        .unwrap();
    assert_eq!(
        watches.creator_watch("/creator"),
        Some((request.as_str(), "/caller"))
    );
    let binding = Binding {
        workspace: String::new(),
        transcript: "/creator".into(),
        store: PathBuf::new(),
    };
    let question = idle_event(
        &binding,
        String::new(),
        Some(request.clone()),
        "creator",
        Role::Planning,
        "normal",
        turn::Response::default(),
    );
    let source = serde_json::to_value(&question.source).unwrap();
    assert_eq!(source["task"], "");
    assert_eq!(source["taskId"], "");
    assert_eq!(source["creatorRequestId"], request);
    watches.retain("/stranger", question.clone());
    watches.retain("/caller", question);
    assert!(watches.pending("/stranger").is_empty());
    assert_eq!(watches.pending("/caller").len(), 1);
    watches
        .bind_creator("/other", "epics/E0001-demo/T0099-other", "identity")
        .unwrap();
    assert!(!watches.contains(task, "/caller"));
    watches.bind_creator("/creator", task, "identity").unwrap();
    assert!(watches.creator_watch("/creator").is_none());
    assert!(watches.pending("/caller").is_empty());
    assert_eq!(watches.subscribers(task).count(), 1);
    assert!(watches.contains(task, "/caller"));
    watches.unsubscribe(task, "/caller");
    watches.bind_creator("/creator", task, "identity").unwrap();
    assert!(!watches.contains(task, "/caller"));
    assert!(watches.created(task, "/caller", "identity"));
    assert!(!watches.created(task, "/caller", "replacement"));
}

#[test]
fn no_subscribe_keeps_created_scope_without_adding_a_watch() {
    let mut watches = pivan_domain::pi_live::task_watch::Watches::default();
    let task = "epics/E0001-demo/T0001-one";
    watches
        .delegate("/creator".into(), "/caller".into(), "a".repeat(32), false)
        .unwrap();
    assert!(watches.creator_watch("/creator").is_none());
    watches.bind_creator("/creator", task, "identity").unwrap();
    assert!(watches.created(task, "/caller", "identity"));
    assert!(!watches.created(task, "/other", "identity"));
    assert!(!watches.contains(task, "/caller"));
}
