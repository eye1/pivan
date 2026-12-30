use super::*;
use crate::test_support::task_world::{kanban, write_kanban};
use pivan_domain::pi_live::task_watch::Role;
use serde_json::Value;
use std::os::unix::fs::PermissionsExt;

const NAMED: &str = "epics/E0001-demo/T0002-named";
const OTHER: &str = "epics/E0002-other/T0001-one";

fn world() -> World {
    let mut world = World::new();
    let tasks = TaskWorld::new(&world.workspace);
    for (epic, name) in [("E0001-demo", "T0002-named"), ("E0002-other", "T0001-one")] {
        write_kanban(
            &tasks.task(epic, name, "🟡 Not started"),
            &kanban("Intake", "Ready"),
        );
    }
    let mut done = serde_json::to_value(kanban("Done", "Complete")).unwrap();
    done["scheduler"] = json!({"runState":"succeeded"});
    fs::write(
        world.workspace.join(TASK).join("kanban.json"),
        serde_json::to_vec(&done).unwrap(),
    )
    .unwrap();
    let bin = world.workspace.join(".test-bin");
    fs::create_dir(&bin).unwrap();
    let verifier = bin.join("pivan-harness");
    fs::write(&verifier, "#!/usr/bin/env python3\nimport json,sys\nr=json.load(sys.stdin)\nprint(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result={'digest':'a'*64},effects=[],error=None)))\n").unwrap();
    fs::set_permissions(verifier, fs::Permissions::from_mode(0o755)).unwrap();
    world.duty();
    world.originate("duty");
    world
}

fn name_start(world: &World, action: &str, task: &str) -> Value {
    let path = world.workspace.join(task);
    let channel = world.on("duty", |handle| handle.start_channel.clone().unwrap());
    let watch = world.watch_of("duty");
    let mut channel = channel.lock().unwrap();
    channel.operator_input("Start the task I named").unwrap();
    let message: Value =
        serde_json::from_slice(&fs::read(channel.directory.join("operator-message.json")).unwrap())
            .unwrap();
    let id = claim("duty").request_id;
    let mut request = json!({
        "taskStart":1, "id":id, "operatorMessageId":message["id"], "target":path,
        "targetIdentity":crate::task_successor::directory_identity(&path).unwrap(),
        "action":action, "snapshot":[]
    });
    if action == "review" {
        request["reviewRequest"] = json!("Look at it");
    }
    fs::write(
        channel.directory.join(format!("request-{id}.json")),
        serde_json::to_vec(&request).unwrap(),
    )
    .unwrap();
    channel
        .operation_with_watch(
            &world.workspace,
            "claim",
            Some(&id),
            None,
            Some(&watch),
            |_| Ok(()),
        )
        .unwrap()
}

fn spawn(world: &World, task: &str, role: Role) -> Result<(), String> {
    check_spawn(
        &world.handles(),
        &claim("duty"),
        world.workspace.join(task).to_str().unwrap(),
        role,
        "launched",
    )
}

fn records(world: &World, task: &str) -> [Option<Vec<u8>>; 3] {
    ["checklist.md", "kanban.json", "trace.md"]
        .map(|file| fs::read(world.workspace.join(task).join(file)).ok())
}

fn watch_by_assistant(world: &mut World, task: &str) {
    world.coordinator();
    world.enable_coordinator();
    store::update(&world.store(), &world.name, |watches| {
        watches.subscribe(task, "/coordinator.jsonl")
    })
    .unwrap();
}

fn assert_refused_before_the_card_changes(world: &World, task: &str, reason: &str) {
    let before = records(world, task);
    let outcome = name_start(world, "start", task);
    assert_eq!(outcome["status"], "rejected");
    assert_eq!(
        outcome["taskPath"],
        world.workspace.join(task).to_str().unwrap()
    );
    assert_eq!(outcome["message"], format!("Task {task} {reason}"));
    assert_eq!(records(world, task), before);
}

#[test]
fn a_named_start_needs_no_duty_item_autostart_or_switch() {
    let _env = env_guard();
    for disable in ["nothing", "off", "stopped"] {
        let world = world();
        match disable {
            "off" => world.switch(false),
            "stopped" => world.on("duty", |handle| {
                handle.task_watch.stop_duty();
            }),
            _ => (),
        }
        let outcome = name_start(&world, "start", NAMED);
        assert_eq!(outcome["status"], "claimed", "{disable}: {outcome}");
        assert!(outcome.get("coordinator").is_none());
        spawn(&world, NAMED, Role::Implementation).unwrap();
    }
}

#[test]
fn named_review_and_friction_skip_the_current_item_rule() {
    let _env = env_guard();
    for (action, role) in [("review", Role::Review), ("friction", Role::Friction)] {
        let world = world();
        world.switch(false);
        let outcome = name_start(&world, action, TASK);
        assert_eq!(outcome["status"], "claimed", "{action}: {outcome}");
        spawn(&world, TASK, role).unwrap();
    }
}

#[test]
fn a_named_start_stays_in_the_duty_epic() {
    let _env = env_guard();
    assert_refused_before_the_card_changes(&world(), OTHER, "is outside this duty session's epic");
}

#[test]
fn a_named_start_leaves_a_watched_task_to_its_assistant() {
    let _env = env_guard();
    let mut watched = world();
    watch_by_assistant(&mut watched, NAMED);
    assert_refused_before_the_card_changes(
        &watched,
        NAMED,
        "is watched by a live epic assistant, so Duty cannot start it",
    );

    let mut later = world();
    assert_eq!(name_start(&later, "start", NAMED)["status"], "claimed");
    watch_by_assistant(&mut later, NAMED);
    assert!(spawn(&later, NAMED, Role::Implementation)
        .unwrap_err()
        .contains("watched by a live epic assistant"));
}
