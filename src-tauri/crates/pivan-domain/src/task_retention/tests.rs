use super::*;

#[test]
fn shared_deferral_is_not_success_and_cannot_mask_failure() {
    let deferred = serde_json::json!({"deferred":true,"counts":{"failed":0,"skipped":1}});
    let (outcome, detail) = attempt_result(false, Ok(&deferred));
    assert_eq!(outcome, "cancelled");
    assert!(detail.is_none());
    let failed = serde_json::json!({"deferred":true,"counts":{"failed":1}});
    assert_eq!(attempt_result(false, Ok(&failed)).0, "failure");
    let temp_error = serde_json::json!({"counts":{"failed":0},"systemTemp":{"errors":1}});
    assert_eq!(
        attempt_result(false, Ok(&temp_error))
            .1
            .unwrap()
            .system_temp_errors,
        1
    );
    let capped = serde_json::json!({"counts":{"failed":0},"systemTemp":{"errors":0,"capped":true}});
    let (outcome, detail) = attempt_result(false, Ok(&capped));
    assert_eq!(outcome, "success");
    assert!(detail.is_none());
}

#[test]
fn cleanup_observation_contains_only_bounded_public_facts() {
    let report = serde_json::json!({
        "counts": { "failed": 5 }, "systemTemp": { "errors": 2 },
        "items": [
            { "state": "skipped", "task": "epics/E0001-demo/T0090-skipped", "reason": "private" },
            { "state": "failed", "task": "epics/E0001-demo/T0091-example", "failureCause": "permission", "reason": "private" },
            { "state": "failed", "task": "epics/E0001-demo/T0092-example", "resource": "origin-branch", "failureCause": "server-refused" },
            { "state": "failed", "task": "epics/E0001-demo/T0093-example", "resource": "worktree-registration", "failureCause": "unfamiliar" },
            { "state": "failed", "task": "epics/E0001-demo/T0094-example", "resource": "worktree" }
        ]
    });
    let (outcome, failure) = attempt_result(false, Ok(&report));
    assert_eq!(outcome, "failure");
    assert_eq!(
        serde_json::to_value(failure).unwrap(),
        serde_json::json!({
            "failedCount": 5, "systemTempErrors": 2,
            "items": [
                { "taskId": "T0091", "resource": "scratch", "cause": "permission" },
                { "taskId": "T0092", "resource": "origin-branch", "cause": "server-refused" },
                { "taskId": "T0093", "resource": "worktree-registration", "cause": "unknown" }
            ]
        })
    );
    assert!(attempt_result(true, Ok(&report)).1.is_none());
}

#[test]
fn whole_sweep_errors_expose_kind_not_message() {
    for (error, cause) in [
        (SweepError::Timeout, "timeout"),
        (SweepError::HelperError, "helper-error"),
    ] {
        let (outcome, failure) = attempt_result(false, Err(error));
        assert_eq!(outcome, "failure");
        assert_eq!(
            serde_json::to_value(failure).unwrap(),
            serde_json::json!({
                "failedCount": 0, "systemTempErrors": 0, "items": [], "sweepError": cause
            })
        );
    }
}
