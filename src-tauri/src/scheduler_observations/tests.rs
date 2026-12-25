use super::*;
#[test]
fn storage_detail_is_exact_attempt_bound_and_does_not_reclassify_other_jobs() {
    let mut state = Registry::default();
    let old = state.observe("storage-usage", Some("A"), true, "cadence".into());
    let first = state.begin(old.generation, 10);
    let detail = || {
        Some(AttemptDetails::StorageUsage(Box::new(StorageAttempt {
            sampling: Some("best-effort-v1"),
            churn_observed: Some(true),
            stage: "collecting",
            cause: "entry-budget",
            steps: 7,
            covered_steps: 21,
            shared_inodes: 2,
            unresolved_shared: 2,
            refresh: None,
        })))
    };
    state.finish(old.generation, first, "incomplete", 20, detail());
    let next = state.observe("storage-usage", Some("A"), true, "cadence".into());
    let second = state.begin(next.generation, 30);
    state.finish(old.generation, first, "success", 40, detail());
    let cell = &state.cells[0];
    let latest = serde_json::to_value(cell.latest.as_ref().unwrap()).unwrap();
    assert_eq!(latest["outcome"], "incomplete");
    assert_eq!(latest["storageUsage"]["coveredSteps"], 21);
    assert_eq!(cell.current.as_ref().unwrap().id, second.unwrap());
    state.finish(
        next.generation,
        second,
        "failure",
        50,
        Some(AttemptDetails::StorageUsage(Box::new(StorageAttempt {
            sampling: None,
            churn_observed: None,
            stage: "verifying",
            cause: "unsafe-or-unreadable",
            steps: 1,
            covered_steps: 1,
            shared_inodes: 0,
            unresolved_shared: 0,
            refresh: None,
        }))),
    );
    let latest = serde_json::to_value(state.cells[0].latest.as_ref().unwrap()).unwrap();
    assert_eq!(latest["storageUsage"]["cause"], "unsafe-or-unreadable");
    let other = state.observe("retention", Some("A"), true, "cadence".into());
    let attempt = state.begin(other.generation, 60);
    state.finish(other.generation, attempt, "failure", 70, detail());
    let cell = state
        .cells
        .iter()
        .find(|c| c.job_id == "retention")
        .unwrap();
    assert_eq!(cell.latest.as_ref().unwrap().outcome, Some("failure"));
    assert!(cell.latest.as_ref().unwrap().details.is_none());
}
#[test]
fn retention_failure_is_visible_until_the_next_completion() {
    let mut state = Registry::default();
    let observer = state.observe("retention", Some("A"), true, "hourly".into());
    let first = state.begin(observer.generation, 10);
    let report = serde_json::json!({"counts":{"failed":1},"items":[
        {"state":"failed","task":"epics/E0001-demo/T0091-example","failureCause":"permission"}
    ]});
    let (outcome, failure) = pivan_domain::task_retention::attempt_result(false, Ok(&report));
    state.finish(
        observer.generation,
        first,
        outcome,
        20,
        failure.map(AttemptDetails::RetentionFailure),
    );
    let second = state.begin(observer.generation, 30);
    let latest = serde_json::to_value(state.cells[0].latest.as_ref().unwrap()).unwrap();
    assert_eq!(latest["retentionFailure"]["items"][0]["taskId"], "T0091");
    state.finish(observer.generation, second, "success", 40, None);
    let latest = serde_json::to_value(state.cells[0].latest.as_ref().unwrap()).unwrap();
    assert!(latest.get("retentionFailure").is_none());
}
#[test]
fn reads_do_not_start_and_identity_not_clock_orders_completion() {
    let mut state = Registry::default();
    let observer = state.observe("job", Some("A"), true, "3 min".into());
    assert!(state.cells[0].current.is_none());
    let first = state.begin(observer.generation, 100).unwrap();
    state.finish(observer.generation, Some(first), "failure", 90, None);
    let next = state.begin(observer.generation, 80).unwrap();
    assert_eq!(
        state.cells[0].latest.as_ref().unwrap().outcome,
        Some("failure")
    );
    state.finish(observer.generation, Some(first), "success", 200, None);
    assert_eq!(state.cells[0].current.as_ref().unwrap().id, next);
    state.finish(observer.generation, Some(next), "success", 70, None);
    assert_eq!(state.cells[0].latest.as_ref().unwrap().id, next);
}
#[test]
fn replacement_rejects_old_completion_retains_inactive_result_and_bounds_retired_roots() {
    let mut state = Registry::default();
    let old = state.observe("job", Some("A"), true, "schedule".into());
    let run = state.begin(old.generation, 0);
    let new = state.observe("job", Some("A"), true, "schedule".into());
    state.finish(old.generation, run, "success", 1, None);
    assert!(state.cells[0].latest.is_none());
    let run = state.begin(new.generation, 2);
    state.finish(new.generation, run, "failure", 3, None);
    state.observe("job", Some("A"), false, "schedule".into());
    assert_eq!(
        state.cells[0].latest.as_ref().unwrap().outcome,
        Some("failure")
    );
    for i in 0..100 {
        state.observe("job", Some(&i.to_string()), true, "schedule".into());
    }
    assert_eq!(state.cells.len(), 33);
    assert_eq!(state.cells.iter().filter(|cell| cell.active).count(), 1);
}
