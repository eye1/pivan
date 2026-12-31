use super::*;
use serde_json::to_value;

#[test]
fn empty_store_has_no_relations() {
    assert_eq!(
        to_value(Watches::default().relations(|_| None)).unwrap(),
        serde_json::json!({"creators": [], "tasks": []})
    );
}

#[test]
fn projects_sorted_delegations_and_the_union_of_task_links() {
    let mut watches = Watches::default();
    watches
        .delegate("z-plan".into(), "owner".into(), "z".into(), true)
        .unwrap();
    watches
        .delegate("a-plan".into(), "owner".into(), "a".into(), false)
        .unwrap();
    watches
        .delegate("published".into(), "owner".into(), "p".into(), true)
        .unwrap();
    watches
        .bind_creator("published", "c-task", "identity")
        .unwrap();
    watches.subscribe("c-task", "a-watcher").unwrap();
    watches.subscribe("b-task", "z-watcher").unwrap();
    watches
        .bind_creator("own-planner", "a-task", "identity")
        .unwrap();

    assert_eq!(
        to_value(watches.relations(|task| (task == "c-task").then(|| "duty".into()))).unwrap(),
        serde_json::json!({
            "creators": [
                {"transcript": "a-plan", "coordinator": "owner"},
                {"transcript": "z-plan", "coordinator": "owner"}
            ],
            "tasks": [
                {"task": "a-task", "createdBy": "own-planner", "watchers": []},
                {"task": "b-task", "createdBy": null, "watchers": ["z-watcher"]},
                {"task": "c-task", "createdBy": "owner", "watchers": ["a-watcher", "owner"], "dutyCoordinator": "duty"}
            ]
        })
    );
}

#[test]
fn publishing_a_delegated_creator_without_watch_keeps_the_owner_only() {
    let mut watches = Watches::default();
    watches
        .delegate("planner".into(), "owner".into(), "request".into(), false)
        .unwrap();
    watches.bind_creator("planner", "task", "identity").unwrap();

    assert_eq!(
        to_value(watches.relations(|_| None)).unwrap(),
        serde_json::json!({"creators": [], "tasks": [{"task": "task", "createdBy": "owner", "watchers": []}]})
    );
}
