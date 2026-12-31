use super::*;
use crate::pi_rpc_ops::task_watch::coordinator::StartWatch;
use crate::task_start::CoordinatorAuthority;
use pivan_domain::task_authority::StartRequest;
use std::collections::BTreeSet;

const PLANNER: &str = "/planner.jsonl";
const NEXT: &str = "epics/E0001-demo/T0002-next";

fn packet(world: &World, task: &str, body: &str) -> PathBuf {
    let folder = world.workspace.join(task);
    fs::create_dir_all(&folder).unwrap();
    fs::write(
        folder.join("checklist.md"),
        format!("## Status: 🟡 Not started\n{body}\n"),
    )
    .unwrap();
    fs::write(
        folder.join("kanban.json"),
        br#"{"schemaVersion":1,"scheduler":null}"#,
    )
    .unwrap();
    folder
}

fn publish(world: &World, folder: &Path, creator: &str) {
    let task = folder
        .strip_prefix(&world.workspace)
        .unwrap()
        .to_str()
        .unwrap();
    let identity = crate::task_successor::directory_identity(folder).unwrap();
    store::update(&world.store(), &world.name, |w| {
        w.bind_creator(creator, task, &identity)
    })
    .unwrap();
}

fn launch_choice(world: &World, creator: &str, at: Option<i64>) {
    store::update(&world.store(), &world.name, |w| {
        w.record_creator_launch(creator, at)
    })
    .unwrap();
}

fn list_starts(world: &World) -> Value {
    list(
        &mut world.handles(),
        "duty",
        &world.store(),
        (Vec::new(), None),
    )
    .unwrap()["toStart"]
        .clone()
}

#[test]
fn duty_lists_only_current_unowned_finalized_autostart_and_watches_it() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    let folder = packet(&world, TASK, "**Task creation state:** finalized");
    let current = duty::on_since(&world.name).unwrap();
    launch_choice(&world, PLANNER, Some(current + 1));
    let off = packet(&world, NEXT, "**Task creation state:** finalized");
    launch_choice(&world, "/opt-out", None);
    publish(&world, &off, "/opt-out");
    let older = packet(
        &world,
        "epics/E0001-demo/T0003-old",
        "**Task creation state:** finalized",
    );
    launch_choice(&world, "/old", Some(current));
    publish(&world, &older, "/old");
    publish(&world, &folder, PLANNER);

    world.session("planner", false);
    let channel = crate::task_created::Channel::provision(
        &world.workspace.join("receipts"),
        &world.workspace.join("sessions"),
        &world.workspace,
        "guided-create-task-fixture",
        None,
    )
    .unwrap()
    .unwrap();
    world.on("planner", |handle| {
        handle.task_watch.display_type = Some(PiSessionDisplayType::Creator);
        handle.task_created_channel = Some(Arc::new(std::sync::Mutex::new(channel)));
        handle.notification.question = true;
    });
    assert_eq!(list_starts(&world), json!([]));
    world.on("planner", |handle| handle.notification.question = false);
    assert!(matches!(
        world.evaluate(),
        Reconsidered::Live { notified: true, .. }
    ));
    assert!(matches!(
        world.evaluate(),
        Reconsidered::Live {
            notified: false,
            ..
        }
    ));
    assert_eq!(
        list_starts(&world),
        json!([{"task":TASK,"path":folder,"plannerSessionPath":PLANNER}])
    );

    fs::write(
        folder.join("trace.md"),
        "### 2026-12-27 00:01\n\n- Start held: operator asked to wait.\n",
    )
    .unwrap();
    assert_eq!(list_starts(&world), json!([]));
    fs::write(folder.join("trace.md"), "").unwrap();
    world.coordinator();
    world.enable_coordinator();
    world.watch("coordinator");
    assert_eq!(list_starts(&world), json!([]));
    world.handles().remove("coordinator");
    assert_eq!(list_starts(&world).as_array().unwrap().len(), 1);

    fs::write(
        folder.join("kanban.json"),
        br#"{"schemaVersion":1,"historicalExecutionEvidence":[{}],"scheduler":null}"#,
    )
    .unwrap();
    assert_eq!(list_starts(&world), json!([]));
}

#[test]
fn a_task_to_start_brings_its_chain_so_duty_can_approve_it() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.originate("duty");
    let current = duty::on_since(&world.name).unwrap();
    let root = packet(&world, TASK, "**Task creation state:** finalized");
    let member = packet(
        &world,
        NEXT,
        "Blocked by: E0001/T0001 — predecessor\n**Task creation state:** finalized",
    );
    fs::write(
        root.join("kanban.json"),
        format!(r#"{{"schemaVersion":1,"scheduler":null,"successor":"{NEXT}"}}"#),
    )
    .unwrap();
    let other = packet(
        &world,
        "epics/E0001-demo/T0003-other",
        "**Task creation state:** creating",
    );
    launch_choice(&world, PLANNER, Some(current + 1));
    publish(&world, &root, PLANNER);
    assert_eq!(list_starts(&world).as_array().unwrap().len(), 1);
    assert!(world.watches("duty", NEXT));

    let channel = world.on("duty", |handle| handle.start_channel.clone().unwrap());
    let watch = StartWatch::for_channel(&world.state, "duty", &channel).unwrap();
    let node = |path: &Path| {
        json!({
            "taskPath": path, "identity": crate::task_successor::directory_identity(path).unwrap()
        })
    };
    let mut request: StartRequest = serde_json::from_value(json!({
        "taskStart": 1, "id": "b".repeat(64), "coordinatorGrantId": world.grant_id("duty"),
        "target": root, "targetIdentity": crate::task_successor::directory_identity(&root).unwrap(),
        "action": "approve-chain", "snapshot": [node(&root), node(&member)]
    }))
    .unwrap();
    watch.authorize(&request).unwrap();
    request.snapshot[1].task_path = other.to_str().unwrap().into();
    assert!(watch.authorize(&request).is_err());
}

const CALLER: &str = "/caller.jsonl";

fn delegated(world: &mut World, caller: &str, autostart: bool) {
    world.duty();
    let folder = packet(world, NEXT, "**Task creation state:** finalized");
    let since = duty::on_since(&world.name).unwrap();
    store::update(&world.store(), &world.name, |w| {
        w.delegate(PLANNER.into(), caller.into(), "a".repeat(32), true)
    })
    .unwrap();
    launch_choice(world, PLANNER, autostart.then_some(since + 1));
    publish(world, &folder, PLANNER);
    for sid in ["caller", "worker", "reviewer"] {
        world.session(sid, false);
    }
    for sid in ["worker", "reviewer"] {
        world.on(sid, |handle| {
            handle.task_path = Some(folder.to_str().unwrap().into())
        });
    }
    world.on("reviewer", |handle| {
        handle.task_watch.display_type = Some(PiSessionDisplayType::Reviewer)
    });
}

fn duty_coordinator(world: &World) -> Value {
    let relations = super::super::super::relations::read_from(
        &world.store(),
        &world.workspace,
        &world.handles(),
    )
    .unwrap();
    serde_json::to_value(relations).unwrap()["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["task"] == NEXT)
        .unwrap()["dutyCoordinator"]
        .clone()
}

fn hand_to_duty(world: &World) {
    store::update(&world.store(), &world.name, |w| {
        w.subscribe(NEXT, "/duty.jsonl")
    })
    .unwrap();
}

fn subscribe(world: &World, subscriber: &str) {
    store::update(&world.store(), &world.name, |w| {
        w.subscribe(NEXT, subscriber)
    })
    .unwrap();
}

fn heard(world: &World, source: &str) -> BTreeSet<&'static str> {
    use pivan_domain::pi_live::task_watch::turn::Input;
    let pid = world.on(source, |handle| {
        for event in [
            json!({"type":"agent_start"}),
            json!({"type":"message_end","message":{"role":"assistant","content":"Report"}}),
        ] {
            handle.task_watch.turn.observe(&event, Input::Direct);
        }
        handle.child_pid
    });
    crate::pi_rpc_ops::task_watch::route_idle(
        &world.state.0,
        source,
        pid,
        pivan_application::pi_live::Settlement::Stop,
    )
    .unwrap();
    let mut told = BTreeSet::new();
    for sid in ["caller", "duty"] {
        let transcript = format!("/{sid}.jsonl");
        if let Some(handle) = world.handles().get_mut(sid) {
            for queued in std::mem::take(&mut handle.task_watch.queued) {
                if matches!(queued, Queued::Event(_)) {
                    told.insert(sid);
                }
            }
        }
        store::update(&world.store(), &world.name, |w| {
            let pending = w.pending(&transcript).to_vec();
            if !pending.is_empty() {
                told.insert(sid);
                w.acknowledge(&transcript, &pending);
            }
            Ok(())
        })
        .unwrap();
    }
    told
}

fn planner_on_published_task(world: &mut World) {
    world.session("planner", false);
    let folder = world.workspace.join(NEXT);
    world.on("planner", |handle| {
        handle.task_path = Some(folder.to_str().unwrap().into())
    });
}

#[test]
fn only_duty_hears_of_an_autostart_ticket_while_it_has_it() {
    let _env = env_guard();
    let mut world = World::new();
    delegated(&mut world, CALLER, true);
    planner_on_published_task(&mut world);
    assert_eq!(heard(&world, "planner"), BTreeSet::from(["caller"]));
    assert!(duty_coordinator(&world).is_null());

    hand_to_duty(&world);
    assert_eq!(duty_coordinator(&world), "/duty.jsonl");
    for source in ["planner", "worker", "reviewer"] {
        assert_eq!(heard(&world, source), BTreeSet::from(["duty"]), "{source}");
    }
    world.switch(false);
    assert_eq!(heard(&world, "worker"), BTreeSet::from(["duty"]));
    assert_eq!(duty_coordinator(&world), "/duty.jsonl");
    world.handles().remove("caller");
    assert_eq!(heard(&world, "worker"), BTreeSet::from(["duty"]));

    store::update(&world.store(), &world.name, |w| {
        assert!(w.unsubscribe(NEXT, "/duty.jsonl"));
        Ok(())
    })
    .unwrap();
    assert_eq!(heard(&world, "worker"), BTreeSet::from(["caller"]));
    assert!(duty_coordinator(&world).is_null());

    hand_to_duty(&world);
    world.handles().remove("duty");
    assert_eq!(heard(&world, "worker"), BTreeSet::from(["caller", "duty"]));
    assert!(duty_coordinator(&world).is_null());
}

#[test]
fn a_report_already_waiting_for_the_creating_session_stays_when_duty_takes_over() {
    let _env = env_guard();
    let mut world = World::new();
    delegated(&mut world, CALLER, true);
    world.handles().remove("caller");
    let pid = world.on("worker", |handle| {
        use pivan_domain::pi_live::task_watch::turn::Input;
        handle
            .task_watch
            .turn
            .observe(&json!({"type":"agent_start"}), Input::Direct);
        handle.child_pid
    });
    crate::pi_rpc_ops::task_watch::route_idle(
        &world.state.0,
        "worker",
        pid,
        pivan_application::pi_live::Settlement::Stop,
    )
    .unwrap();
    hand_to_duty(&world);
    let waiting =
        || store::read(&world.store(), &world.name, |w| w.pending(CALLER).to_vec()).unwrap();
    assert_eq!(waiting().len(), 1);
    let id = waiting()[0].id.clone();
    let reviewer = world.on("reviewer", |handle| {
        use pivan_domain::pi_live::task_watch::turn::Input;
        handle
            .task_watch
            .turn
            .observe(&json!({"type":"agent_start"}), Input::Direct);
        handle.child_pid
    });
    crate::pi_rpc_ops::task_watch::route_idle(
        &world.state.0,
        "reviewer",
        reviewer,
        pivan_application::pi_live::Settlement::Stop,
    )
    .unwrap();
    assert_eq!(
        waiting().iter().map(|event| &event.id).collect::<Vec<_>>(),
        [&id]
    );
}

#[test]
fn a_ticket_without_autostart_reports_to_both() {
    let _env = env_guard();
    let mut world = World::new();
    delegated(&mut world, CALLER, false);
    hand_to_duty(&world);
    assert_eq!(heard(&world, "worker"), BTreeSet::from(["caller", "duty"]));
    assert!(duty_coordinator(&world).is_null());
}

#[test]
fn a_session_that_subscribed_itself_keeps_its_reports() {
    let _env = env_guard();
    let mut world = World::new();
    delegated(&mut world, CALLER, true);
    hand_to_duty(&world);
    assert_eq!(duty_coordinator(&world), "/duty.jsonl");
    subscribe(&world, CALLER);
    assert_eq!(heard(&world, "worker"), BTreeSet::from(["caller", "duty"]));
    assert!(duty_coordinator(&world).is_null());
}

#[test]
fn an_epic_assistant_keeps_its_reports_with_its_tab_open_or_closed() {
    let _env = env_guard();
    let mut world = World::new();
    let _home = crate::test_support::HomeGuard::set(&world.workspace);
    let transcript = world.workspace.join("assistant.jsonl");
    let header = json!({"type":"session", "id":"assistant", "cwd":world.workspace});
    fs::write(&transcript, format!("{header}\n")).unwrap();
    let transcript = transcript.to_str().unwrap().to_owned();
    let mut grouping = crate::pi_session_grouping::LiveGrouping::default();
    grouping.display_type(Some(PiSessionDisplayType::Epic));
    grouping.observe(&world.name, &transcript).unwrap();
    delegated(&mut world, &transcript, true);
    world.on("caller", |handle| {
        handle.task_watch.binding.as_mut().unwrap().transcript = transcript.clone();
        handle.task_watch.display_type = Some(PiSessionDisplayType::Epic);
    });
    hand_to_duty(&world);
    assert_eq!(heard(&world, "worker"), BTreeSet::from(["caller", "duty"]));
    assert!(duty_coordinator(&world).is_null());

    world.handles().remove("caller");
    assert!(duty_coordinator(&world).is_null());
    heard(&world, "worker");
    let pending = store::read(&world.store(), &world.name, |w| {
        w.pending(&transcript).len()
    });
    assert_eq!(pending.unwrap(), 1);
}
