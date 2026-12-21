use super::*;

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
        task: task.into(),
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
