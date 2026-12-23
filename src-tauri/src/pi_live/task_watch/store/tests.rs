use super::*;
use crate::test_support::task_world::TaskWorld;
use std::fs;

#[test]
fn a_write_at_the_watcher_limit_keeps_open_and_unknown_tasks_and_creator_scope() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let workspace = root.to_str().unwrap();
    let world = TaskWorld::new(&root);
    let path = root.join("store.json");
    let transcript = root.join("watcher.jsonl");
    fs::write(&transcript, "{}").unwrap();
    let watcher = transcript.to_str().unwrap();
    let reference = |i| format!("epics/E0001-demo/T{i:04}-task");
    for i in 1..=129 {
        let status = match i {
            2 => "✅ Done\n**Closed at:** 2026-01-01T00:00:00Z",
            129 => "✅ Done\n**Closed at:** 2025-01-01T00:00:00Z",
            _ => "🟡 In progress",
        };
        let task = world.task("E0001-demo", &format!("T{i:04}-task"), status);
        if i == 3 {
            fs::remove_file(task.join("checklist.md")).unwrap();
        }
    }
    update(&path, workspace, |edit| {
        for i in 1..=128 {
            edit.subscribe(&reference(i), watcher)?;
        }
        edit.bind_creator(watcher, &reference(2), "identity")
    })
    .unwrap();
    update(&path, workspace, |edit| {
        edit.subscribe(&reference(129), watcher)
    })
    .unwrap();
    read(&path, workspace, |watches| {
        assert_eq!(watches.tasks(watcher).count(), 128);
        assert!(watches.contains(&reference(129), watcher));
        assert!(watches.contains(&reference(1), watcher));
        assert!(watches.contains(&reference(3), watcher));
        assert!(!watches.contains(&reference(2), watcher));
        assert!(watches.created(&reference(2), watcher, "identity"));
    })
    .unwrap();
}

#[test]
fn byte_pressure_can_prune_another_workspace_but_not_its_open_work() {
    let active = tempfile::tempdir().unwrap();
    let active = active.path().canonicalize().unwrap();
    let other = tempfile::tempdir().unwrap();
    let other = other.path().canonicalize().unwrap();
    let transcript = other.join("watcher.jsonl");
    fs::write(&transcript, "{}").unwrap();
    let watcher = transcript.to_str().unwrap();
    let world = TaskWorld::new(&other);
    world.task("E0001-demo", "T0001-open", "🟡 In progress");
    world.task(
        "E0001-demo",
        "T0002-large-historical-task",
        "✅ Done\n**Closed at:** 2026-01-01T00:00:00Z",
    );
    let open = "epics/E0001-demo/T0001-open";
    let closed = "epics/E0001-demo/T0002-large-historical-task";
    let mut watches = Watches::default();
    watches.subscribe(open, watcher).unwrap();
    watches.subscribe(closed, watcher).unwrap();
    let workspace = active.to_str().unwrap();
    let other = other.to_str().unwrap();
    let mut all = Workspaces::from([
        (workspace.into(), Watches::default()),
        (other.into(), watches),
    ]);
    let limit = serde_json::to_vec(&all).unwrap().len() - 1;
    let encoded = encode_with_room(
        &mut all,
        workspace,
        &Protection::default(),
        &mut facts::Cache::default(),
        limit,
    )
    .unwrap();
    let saved: Workspaces = serde_json::from_slice(&encoded).unwrap();
    assert!(saved[other].contains(open, watcher));
    assert!(!saved[other].contains(closed, watcher));
    let refusal = encode_with_room(
        &mut all,
        workspace,
        &Protection::default(),
        &mut facts::Cache::default(),
        encoded.len() - 1,
    )
    .unwrap_err();
    assert!(refusal.contains("storage is full"));
}
