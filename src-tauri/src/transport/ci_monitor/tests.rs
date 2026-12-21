use super::{
    delivery_execution_outcome, get_scheduler_observations, local_execution_outcome,
    remote_execution_outcome,
};

#[test]
fn scheduler_health_is_execution_not_observed_ci_verdict() {
    use pivan_domain::remote_ci::{unavailable_snapshot, RemoteCiMonitorObservation as Remote};
    let mut remote =
        unavailable_snapshot("/fixture".into(), "now".into(), "transport failed".into());
    assert_eq!(
        remote_execution_outcome(&Remote::Snapshot(remote.clone()), false),
        "failure"
    );
    remote.error = None;
    remote.failed = 10;
    remote.state = "failed".into();
    assert_eq!(
        remote_execution_outcome(&Remote::Snapshot(remote.clone()), false),
        "success"
    );
    assert_eq!(
        remote_execution_outcome(&Remote::Snapshot(remote), true),
        "cancelled"
    );
    assert_eq!(
        remote_execution_outcome(
            &Remote::SuppressedTransient {
                workspace_root: "/fixture".into(),
                checked_at: "now".into(),
                error: "contention".into()
            },
            false
        ),
        "cancelled"
    );
    let mut local = pivan_domain::ci_monitor::CiMonitorSnapshot {
        workspace_root: "/fixture".into(),
        checked_at: "now".into(),
        pr_records: vec![],
        workspace_health: pivan_domain::ci_monitor::unavailable_local_harness_status(
            "now".into(),
            "local-validation",
            "unavailable",
            "helper failed".into(),
        ),
    };
    assert_eq!(local_execution_outcome(&local, false), "failure");
    local.workspace_health.error = None;
    local.workspace_health.state = "failed".into();
    assert_eq!(local_execution_outcome(&local, false), "success");
    assert_eq!(local_execution_outcome(&local, true), "cancelled");
    assert_eq!(
        delivery_execution_outcome("success", Some(false)),
        "failure"
    );
    assert_eq!(delivery_execution_outcome("success", None), "cancelled");
    assert_eq!(delivery_execution_outcome("failure", Some(true)), "failure");
    let before = serde_json::to_value(get_scheduler_observations().unwrap()).unwrap();
    assert_eq!(
        serde_json::to_value(get_scheduler_observations().unwrap()).unwrap(),
        before
    );
}
