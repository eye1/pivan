use super::*;
use std::collections::VecDeque;
struct Effects {
    identities: Vec<Value>,
    fail: bool,
    observation: Value,
}
impl RemoteEffects for Effects {
    fn observe(&mut self) -> Result<Value, String> {
        Ok(self.observation.clone())
    }
    fn execute_delegation(&mut self, identity: &Value) -> Result<Value, String> {
        self.identities.push(identity.clone());
        if self.fail {
            Err("cancelled; effects unknown".into())
        } else {
            Ok(serde_json::json!({"path":"task", "changed":false,"resolved":2,"active":0}))
        }
    }
}
#[test]
fn observation_without_delegations_never_requests_merge() {
    let mut effects = Effects {
        identities: vec![],
        fail: false,
        observation: serde_json::json!({"items":[{"path":"task","resolved":1,"active":0,"changed":true}]}),
    };
    let result = observe_and_delegate(&mut effects).unwrap();
    assert!(effects.identities.is_empty());
    let raw: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(raw["changed"], 1);
    assert_eq!(raw["resolved"], 1);
}
#[test]
fn delegation_preserves_exact_identity_and_prior_partial_effect_counts() {
    let identity =
        serde_json::json!({"taskPath":"task","requestId":"request","expectedHead":"sha"});
    let mut effects = Effects {
        identities: vec![],
        fail: false,
        observation: serde_json::json!({"items":[{"path":"task","resolved":1,"changed":true}],"delegations":[identity]}),
    };
    let result = observe_and_delegate(&mut effects).unwrap();
    assert_eq!(effects.identities, [identity]);
    let raw: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(raw["resolved"], 3);
    assert_eq!(raw["changed"], 1);
}
#[test]
fn uncertain_delegation_stops_without_retry_or_fabricated_success() {
    let mut effects = Effects {
        identities: vec![],
        fail: true,
        observation: serde_json::json!({"items":[],"delegations":[{"id":1},{"id":2}]}),
    };
    assert_eq!(
        observe_and_delegate(&mut effects).unwrap_err(),
        "cancelled; effects unknown"
    );
    assert_eq!(effects.identities, [serde_json::json!({"id":1})]);
}
struct Observer {
    responses: VecDeque<Result<RemoteCiCommandResult, String>>,
    available: bool,
    directories: VecDeque<bool>,
    calls: Vec<&'static str>,
}
impl Observation for Observer {
    fn timestamp(&mut self) -> String {
        self.calls.push("clock");
        "fixed".into()
    }
    fn workspace_directory(&mut self, _: &Path) -> bool {
        self.calls.push("directory");
        self.directories.pop_front().unwrap_or(true)
    }
    fn executable_available(&mut self, _: &Path) -> bool {
        self.calls.push("executable");
        self.available
    }
    fn run_observer(&mut self, _: &Path) -> Result<RemoteCiCommandResult, String> {
        self.calls.push("observe");
        self.responses.pop_front().unwrap()
    }
    fn retry_pause(&mut self) {
        self.calls.push("pause");
    }
}
fn request() -> RemoteCiMonitorStartRequest {
    RemoteCiMonitorStartRequest {
        workspace_root: "/fixture".into(),
        interval_ms: None,
    }
}
fn detailed_contention() -> String {
    "conflict: refusing to overwrite concurrently changed kanban.json: /fixture/kanban.json: Task state changed since read: /fixture/kanban.json; reread before retrying\nReconcile persisted and authoritative state before retrying mutation".into()
}

#[test]
fn bounded_contention_is_suppressed_and_missing_helper_is_unavailable() {
    let mut observer = Observer {
        responses: (0..3).map(|_| Err(detailed_contention())).collect(),
        available: true,
        directories: VecDeque::new(),
        calls: vec![],
    };
    assert!(matches!(
        query(request(), &mut observer),
        RemoteCiMonitorObservation::SuppressedTransient { .. }
    ));
    assert_eq!(
        observer.calls,
        [
            "clock",
            "directory",
            "executable",
            "clock",
            "directory",
            "observe",
            "pause",
            "observe",
            "pause",
            "observe"
        ]
    );
    observer.available = false;
    observer.calls.clear();
    let RemoteCiMonitorObservation::Snapshot(result) = query(request(), &mut observer) else {
        panic!("unavailable");
    };
    assert_eq!(result.state, "unavailable");
    assert_eq!(observer.calls, ["clock", "directory", "executable"]);
}
#[test]
fn repeated_workspace_observation_can_reject_replacement_before_effect() {
    let mut observer = Observer {
        responses: VecDeque::new(),
        available: true,
        directories: [true, false].into(),
        calls: vec![],
    };
    let RemoteCiMonitorObservation::Snapshot(result) = query(request(), &mut observer) else {
        panic!("unavailable");
    };
    assert_eq!(result.state, "unavailable");
    assert!(!observer.calls.contains(&"observe"));
}
#[derive(Default)]
struct Delivery {
    cancelled: bool,
    emitted: usize,
    suppressed: usize,
    snapshot: Option<RemoteCiMonitorSnapshot>,
}
impl ObservationDelivery for Delivery {
    fn cancelled(&self) -> bool {
        self.cancelled
    }
    fn emit(&mut self, snapshot: RemoteCiMonitorSnapshot) {
        self.emitted += 1;
        self.snapshot = Some(snapshot);
    }
    fn suppressed(&mut self, _: &str) {
        self.suppressed += 1;
    }
}
#[test]
fn detailed_contention_preserves_prior_state_until_real_observation() {
    for prior in [None, Some("passed"), Some("failed"), Some("unavailable")] {
        let mut delivery = Delivery::default();
        if let Some(state) = prior {
            let mut snapshot = unavailable_snapshot(
                "/fixture".into(),
                "prior-time".into(),
                "prior diagnostic".into(),
            );
            snapshot.state = state.into();
            publish_observation(
                RemoteCiMonitorObservation::Snapshot(snapshot),
                &mut delivery,
            );
        }
        let original = delivery
            .snapshot
            .as_ref()
            .map(|s| serde_json::to_value(s).unwrap());
        let original_emitted = delivery.emitted;
        let mut observer = Observer {
            responses: (0..3).map(|_| Err(detailed_contention())).collect(),
            available: true,
            directories: VecDeque::new(),
            calls: vec![],
        };
        publish_observation(query(request(), &mut observer), &mut delivery);
        assert_eq!(delivery.emitted, original_emitted);
        assert_eq!(delivery.suppressed, 1);
        assert_eq!(
            delivery
                .snapshot
                .as_ref()
                .map(|s| serde_json::to_value(s).unwrap()),
            original
        );
        assert_eq!(
            observer
                .calls
                .iter()
                .filter(|&&call| call == "observe")
                .count(),
            3
        );
        assert_eq!(
            observer
                .calls
                .iter()
                .filter(|&&call| call == "pause")
                .count(),
            2
        );

        observer.responses = [
            Err(detailed_contention()),
            Err("gh auth status failed".into()),
        ]
        .into();
        publish_observation(query(request(), &mut observer), &mut delivery);
        assert_eq!(delivery.emitted, original_emitted + 1);
        let snapshot = delivery.snapshot.as_ref().unwrap();
        assert_eq!(snapshot.state, "unavailable");
        assert_eq!(snapshot.checked_at, "fixed");
        assert_eq!(snapshot.error.as_deref(), Some("gh auth status failed"));

        observer.responses = [
            Err(detailed_contention()),
            Ok(RemoteCiCommandResult {
                success: true,
                stdout: br#"{"active":0,"resolved":2,"failed":1,"changed":1}"#.to_vec(),
                stderr: vec![],
            }),
        ]
        .into();
        publish_observation(query(request(), &mut observer), &mut delivery);
        assert_eq!(delivery.emitted, original_emitted + 2);
        let snapshot = delivery.snapshot.as_ref().unwrap();
        assert_eq!(snapshot.state, "failed");
        assert_eq!(snapshot.failed, 1);
        assert_eq!(snapshot.resolved, 2);
        assert_eq!(snapshot.changed_tasks, 1);
        assert!(snapshot.error.is_none());
    }
}

#[test]
fn cancellation_suppresses_stale_remote_results_and_contention_has_no_event() {
    let mut delivery = Delivery {
        cancelled: true,
        ..Delivery::default()
    };
    publish_observation(
        RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
            "/old".into(),
            "time".into(),
            "error".into(),
        )),
        &mut delivery,
    );
    assert_eq!(delivery.emitted, 0);
    delivery.cancelled = false;
    publish_observation(
        RemoteCiMonitorObservation::SuppressedTransient {
            checked_at: "time".into(),
            workspace_root: "/new".into(),
            error: "contention".into(),
        },
        &mut delivery,
    );
    assert_eq!(delivery.emitted, 0);
    assert_eq!(delivery.suppressed, 1);
}
