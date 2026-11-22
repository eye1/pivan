use super::*;
#[test]
fn storage_detail_is_exact_attempt_bound_and_does_not_reclassify_other_jobs() {
    let mut state = Registry::default();
    let old = state.observe("storage-usage", Some("A"), true, "cadence".into());
    let first = state.begin(old.generation, 10);
    let detail = || {
        Some(StorageAttempt {
            sampling: Some("best-effort-v1"),
            churn_observed: Some(true),
            stage: "collecting",
            cause: "entry-budget",
            steps: 7,
            covered_steps: 21,
            shared_inodes: 2,
            unresolved_shared: 2,
            refresh: None,
        })
    };
    state.finish_with_details(old.generation, first, "incomplete", 20, detail());
    let next = state.observe("storage-usage", Some("A"), true, "cadence".into());
    let second = state.begin(next.generation, 30);
    state.finish_with_details(old.generation, first, "success", 40, detail());
    let cell = &state.cells[0];
    assert_eq!(cell.latest.as_ref().unwrap().outcome, Some("incomplete"));
    assert_eq!(
        cell.latest
            .as_ref()
            .unwrap()
            .storage_usage
            .as_ref()
            .unwrap()
            .covered_steps,
        21
    );
    assert_eq!(cell.current.as_ref().unwrap().id, second.unwrap());
    state.finish_with_details(
        next.generation,
        second,
        "failure",
        50,
        Some(StorageAttempt {
            sampling: None, // Historical strict-sweep detail remains readable.
            churn_observed: None,
            stage: "verifying",
            cause: "unsafe-or-unreadable",
            steps: 1,
            covered_steps: 1,
            shared_inodes: 0,
            unresolved_shared: 0,
            refresh: None,
        }),
    );
    assert_eq!(
        state.cells[0]
            .latest
            .as_ref()
            .unwrap()
            .storage_usage
            .as_ref()
            .unwrap()
            .cause,
        "unsafe-or-unreadable"
    );
    let other = state.observe("retention", Some("A"), true, "cadence".into());
    let attempt = state.begin(other.generation, 60);
    state.finish_with_details(other.generation, attempt, "failure", 70, detail());
    let cell = state
        .cells
        .iter()
        .find(|c| c.job_id == "retention")
        .unwrap();
    assert_eq!(cell.latest.as_ref().unwrap().outcome, Some("failure"));
    assert!(cell.latest.as_ref().unwrap().storage_usage.is_none());
}
#[test]
fn reads_do_not_start_and_identity_not_clock_orders_completion() {
    let mut state = Registry::default();
    let observer = state.observe("job", Some("A"), true, "3 min".into());
    assert!(state.cells[0].current.is_none());
    let first = state.begin(observer.generation, 100).unwrap();
    state.finish(observer.generation, Some(first), "failure", 90);
    let next = state.begin(observer.generation, 80).unwrap();
    assert_eq!(
        state.cells[0].latest.as_ref().unwrap().outcome,
        Some("failure")
    );
    state.finish(observer.generation, Some(first), "success", 200);
    assert_eq!(state.cells[0].current.as_ref().unwrap().id, next);
    state.finish(observer.generation, Some(next), "success", 70);
    assert_eq!(state.cells[0].latest.as_ref().unwrap().id, next);
}
#[test]
fn replacement_rejects_old_completion_retains_inactive_result_and_bounds_retired_roots() {
    let mut state = Registry::default();
    let old = state.observe("job", Some("A"), true, "schedule".into());
    let run = state.begin(old.generation, 0);
    let new = state.observe("job", Some("A"), true, "schedule".into());
    state.finish(old.generation, run, "success", 1);
    assert!(state.cells[0].latest.is_none());
    let run = state.begin(new.generation, 2);
    state.finish(new.generation, run, "failure", 3);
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
