use super::*;
use crate::task_start::read;

#[test]
fn stale_submissions_refuse_without_helper_and_unknown_outcomes_remain_unchanged() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let runtime = root.join("runtime");
    std::fs::create_dir(&runtime).unwrap();
    write(
        &runtime.join("task-start-protocol.json"),
        &json!({"taskStart":1}),
    )
    .unwrap();
    let mut channel = Channel::provision(
        &root.join("channels"),
        &root,
        "fixture",
        None,
        None,
        &runtime,
    )
    .unwrap()
    .unwrap();
    let id = "a".repeat(64);
    write(
        &channel.directory.join(format!("handoff-request-{id}.json")),
        &json!({"stale":"even malformed input cannot enqueue"}),
    )
    .unwrap();
    channel.reconcile_merge_handoffs(&root).unwrap();
    let outcome = channel.directory.join(format!("handoff-outcome-{id}.json"));
    assert_eq!(read(&outcome).unwrap()["status"], "refused");
    let unknown = json!({"status":"unknown", "submissionId":id, "opaque":{"original":true}});
    write(&outcome, &unknown).unwrap();
    channel.reconcile_merge_handoffs(&root).unwrap();
    assert_eq!(read(&outcome).unwrap(), unknown);
    assert_eq!(
        read(&channel.directory.join("start-context.json"))
            .unwrap()
            .get("mergeHandoff"),
        None
    );
}
