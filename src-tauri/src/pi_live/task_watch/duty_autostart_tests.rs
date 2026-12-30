use super::*;
use crate::pi_rpc_ops::task_watch::{coordinator::StartWatch, starts::Admission};
use crate::task_start::CoordinatorAuthority;
use pivan_domain::task_authority::StartRequest;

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
fn duty_lists_only_current_unowned_finalized_autostart_and_admits_its_exact_preflight() {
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
    assert!(world.check("start").is_err());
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
    world.check("start").unwrap();

    fs::write(
        folder.join("trace.md"),
        "### 2026-12-27 00:01\n\n- Start held: operator asked to wait.\n",
    )
    .unwrap();
    assert_eq!(list_starts(&world), json!([]));
    world.check("start").unwrap();
    fs::write(folder.join("trace.md"), "").unwrap();
    world.coordinator();
    world.enable_coordinator();
    world.watch("coordinator");
    assert_eq!(list_starts(&world), json!([]));
    assert!(world.check("start").is_err());
    world.handles().remove("coordinator");
    world.check("start").unwrap();

    fs::write(folder.join("kanban.json"), br#"{"schemaVersion":1,"scheduler":{"runState":"preflight","runId":"pending","attempt":1,"piSession":"fresh-worker"}}"#).unwrap();
    assert!(world.check("start").is_err());
    assert!(check_spawn(
        &world.handles(),
        &claim("duty"),
        folder.to_str().unwrap(),
        super::super::super::Role::Implementation,
        "different-worker"
    )
    .is_err());
    check_spawn(
        &world.handles(),
        &claim("duty"),
        folder.to_str().unwrap(),
        super::super::super::Role::Implementation,
        "fresh-worker",
    )
    .unwrap();
    fs::write(
        folder.join("kanban.json"),
        br#"{"schemaVersion":1,"historicalExecutionEvidence":[{}],"scheduler":null}"#,
    )
    .unwrap();
    assert!(world.check("start").is_err());
    assert_eq!(list_starts(&world), json!([]));
}

#[test]
fn duty_chain_checks_root_and_every_member_and_keeps_publication_choice_across_reads() {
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
    let wrong = packet(
        &world,
        "epics/E0001-demo/T0003-other",
        "**Task creation state:** creating",
    );
    launch_choice(&world, PLANNER, Some(current + 1));
    for folder in [&root, &member, &wrong] {
        publish(&world, folder, PLANNER);
    }
    let other_creator = packet(
        &world,
        "epics/E0001-demo/T0004-fork",
        "**Task creation state:** finalized",
    );
    publish(&world, &other_creator, "/fork.jsonl");
    let channel = world.on("duty", |handle| handle.start_channel.clone().unwrap());
    let watch = || StartWatch::for_channel(&world.state, "duty", &channel).unwrap();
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
    watch().authorize(&request).unwrap();
    assert_eq!(list_starts(&world).as_array().unwrap().len(), 1);
    let admission = snapshot(&world.handles(), "duty").unwrap();
    assert!(admission
        .check_autostart(member.to_str().unwrap(), Admission::Root)
        .is_err());
    assert!(admission
        .check_autostart(wrong.to_str().unwrap(), Admission::Member)
        .is_err());
    assert!(admission
        .check_autostart(other_creator.to_str().unwrap(), Admission::Member)
        .is_err());
    request.snapshot[1].task_path = other_creator.to_str().unwrap().into();
    assert!(watch().authorize(&request).is_err());
    request.action = "revoke".into();
    assert!(watch().authorize(&request).is_err());
}
