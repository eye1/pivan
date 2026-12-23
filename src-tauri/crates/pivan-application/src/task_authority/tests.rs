use super::{
    publication::{self, Origin, PublicationRead},
    ready::{self, PlannerEvidence},
    start::{self, StartEvidence},
    successor::{self, ChainRead, SuccessorEvidence},
};
use pivan_domain::task_authority::{
    successor::{Binding, Edge, Ledger, Run},
    ChainNode, CoordinatorGrant, ReadyRequest, Receipt, ResumeBinding, StartAttempt, StartRequest,
};
use serde_json::Value;
use std::cell::RefCell;
use std::path::{Path, PathBuf};

#[derive(Default)]
struct Evidence {
    calls: RefCell<Vec<String>>,
    fail: Option<&'static str>,
    revoked: bool,
    metadata: Value,
    committed: RefCell<Option<Value>>,
}
impl Evidence {
    fn observe(&self, name: &str) -> Result<(), String> {
        self.calls.borrow_mut().push(name.into());
        if self.fail == Some(name) {
            Err(format!("failed {name}"))
        } else {
            Ok(())
        }
    }
    fn preflight() -> Self {
        Self {
            metadata: serde_json::json!({"scheduler":{"runState":"preflight","piSession":"rpc","piSessionPath":"session"}}),
            ..Self::default()
        }
    }
}
impl StartEvidence for Evidence {
    fn canonical_target(&self, _: &str) -> Result<(), String> {
        self.observe("canonical")
    }
    fn directory_identity(&self, _: &str) -> Result<String, String> {
        self.observe("identity")?;
        Ok("inode".into())
    }
    fn verify_target(&self, _: &str) -> Result<(), String> {
        self.observe("target")
    }
    fn resume_binding(&self, _: &str) -> Result<ResumeBinding, String> {
        self.observe("resume binding")?;
        Ok(ResumeBinding {
            run_id: "run".into(),
            previous_rpc: "old".into(),
            session_path: "session".into(),
        })
    }
    fn resolve_resume_path(&self, recorded: &str) -> Result<String, String> {
        self.observe("resolve history")?;
        Ok(recorded.into())
    }
    fn approve_chain(&self, _: &[ChainNode]) -> Result<(), String> {
        self.observe("approve")
    }
    fn revoke(&self, _: &str, _: &[ChainNode]) -> Result<(), String> {
        self.observe("revoke")
    }
    fn task_metadata(&self, _: &str) -> Result<Value, String> {
        self.observe("metadata")?;
        Ok(self.metadata.clone())
    }
    fn verify_ready(&self, _: &str) -> Result<(), String> {
        self.observe("ready")
    }
    fn verify_review(&self, _: &str) -> Result<(), String> {
        self.observe("review target")
    }
    fn confirm_review_session(&self, _: &str, _: &str) -> Result<(), String> {
        self.observe("review session")
    }
    fn persist_launch(
        &self,
        _: &str,
        _: &str,
        _: &str,
        _: &str,
        _: Option<&CoordinatorGrant>,
    ) -> Result<(), String> {
        self.observe("commit")?;
        *self.committed.borrow_mut() = Some(serde_json::json!({"status":"launching"}));
        Ok(())
    }
}
fn request() -> StartRequest {
    StartRequest {
        task_start: 1,
        id: "a".repeat(64),
        operator_message_id: "message".into(),
        coordinator_grant_id: None,
        target: "target".into(),
        target_identity: "inode".into(),
        action: "start".into(),
        selection: None,
        snapshot: vec![],
        no_subscribe: false,
        review_request: None,
    }
}
fn attempt() -> StartAttempt {
    StartAttempt {
        request: request(),
        coordinator: None,
        resume: None,
        status: "claimed".into(),
        launch_identity: None,
    }
}

#[test]
fn selection_schema_and_action_validation_fail_closed() {
    let evidence = Evidence::default();
    let original = serde_json::to_value(request()).unwrap();
    for invalid in [
        serde_json::json!(null),
        serde_json::json!({"model":null}),
        serde_json::json!({"thinkingLevel":null}),
        serde_json::json!({"unexpected":true}),
    ] {
        let mut value = original.clone();
        value["selection"] = invalid;
        assert!(serde_json::from_value::<StartRequest>(value).is_err());
    }
    for selection in [
        serde_json::json!({}),
        serde_json::json!({"model":{"provider":"","id":"x"}}),
        serde_json::json!({"thinkingLevel":"invented"}),
    ] {
        let mut value = original.clone();
        value["selection"] = selection;
        let decoded: StartRequest = serde_json::from_value(value).unwrap();
        assert!(start::validate_request(
            &evidence,
            &decoded,
            &decoded.id,
            &["message".into()],
            None
        )
        .is_err());
    }
    let mut value = original;
    value["selection"] =
        serde_json::json!({"model":{"provider":"p","id":"family/model"},"thinkingLevel":"max"});
    let mut decoded: StartRequest = serde_json::from_value(value).unwrap();
    assert!(
        start::validate_request(&evidence, &decoded, &decoded.id, &["message".into()], None)
            .is_ok()
    );
    decoded.action = "revoke".into();
    assert!(
        start::validate_request(&evidence, &decoded, &decoded.id, &["message".into()], None)
            .is_err()
    );
}

#[test]
fn native_message_and_directory_observations_precede_action() {
    let e = Evidence::default();
    let r = request();
    assert!(start::validate_request(&e, &r, &r.id, &[], None).is_err());
    assert!(e.calls.borrow().is_empty());
    let mut replaced = r.clone();
    replaced.target_identity = "old-inode".into();
    assert!(start::validate_request(&e, &replaced, &r.id, &["message".into()], None).is_err());
    assert_eq!(*e.calls.borrow(), ["canonical", "identity"]);
    e.calls.borrow_mut().clear();
    start::validate_request(&e, &r, &r.id, &["message".into()], None).unwrap();
    start::apply_request(&e, &r).unwrap();
    assert_eq!(*e.calls.borrow(), ["canonical", "identity", "target"]);
}
#[test]
fn a_helper_claim_is_not_a_native_coordinator_grant() {
    let evidence = Evidence::default();
    let grant = CoordinatorGrant {
        session_id: "rpc".into(),
        grant_id: "grant".into(),
        enabled_at: "now".into(),
    };
    let mut request = request();
    request.operator_message_id.clear();
    request.coordinator_grant_id = Some("forged".into());
    assert!(start::validate_request(&evidence, &request, &request.id, &[], Some(&grant)).is_err());
    request.coordinator_grant_id = Some(grant.grant_id.clone());
    assert!(start::validate_request(&evidence, &request, &request.id, &[], None).is_err());
    assert!(evidence.calls.borrow().is_empty());
    assert!(start::validate_request(&evidence, &request, &request.id, &[], Some(&grant)).is_ok());
    request.operator_message_id = "message".into();
    assert!(start::validate_request(
        &evidence,
        &request,
        &request.id,
        &["message".into()],
        Some(&grant)
    )
    .is_err());
}

#[test]
fn coordinator_choices_require_the_live_grant_and_a_start_or_resume_action() {
    let evidence = Evidence::default();
    let grant = CoordinatorGrant {
        session_id: "rpc".into(),
        grant_id: "grant".into(),
        enabled_at: "now".into(),
    };
    let mut req = request();
    req.operator_message_id.clear();
    req.coordinator_grant_id = Some(grant.grant_id.clone());
    req.selection = Some(
        serde_json::from_value(
            serde_json::json!({"model":{"provider":"fixture","id":"new"},"thinkingLevel":"high"}),
        )
        .unwrap(),
    );
    for (action, accepted) in [
        ("start", true),
        ("resume", true),
        ("approve-chain", false),
        ("revoke", false),
    ] {
        req.action = action.into();
        assert_eq!(
            start::validate_request(&evidence, &req, &req.id, &[], Some(&grant)).is_ok(),
            accepted,
            "{action}"
        );
        assert!(start::validate_request(&evidence, &req, &req.id, &[], None).is_err());
    }
}

#[test]
fn delegated_resume_rechecks_the_exact_retained_session_before_commit() {
    let evidence = Evidence::default();
    let mut attempt = attempt();
    attempt.request.action = "resume".into();
    attempt.resume = start::apply_request(&evidence, &attempt.request).unwrap();
    let request = attempt.request.clone();
    assert!(start::launch(
        &evidence,
        &mut attempt,
        &request,
        "target",
        "new",
        "different",
        || -> Result<(), String> {
            unreachable!("a different transcript must not launch");
        }
    )
    .is_err());
    assert_eq!(attempt.status, "claimed");
    assert!(evidence.committed.borrow().is_none());
    start::launch(
        &evidence,
        &mut attempt,
        &request,
        "target",
        "new",
        "session",
        || Ok(()),
    )
    .unwrap();
    assert_eq!(attempt.status, "launching");
    assert!(evidence.committed.borrow().is_some());
}

#[test]
fn declaration_is_not_implicit_start_approval() {
    let e = Evidence::default();
    let mut r = request();
    r.snapshot = vec![ChainNode {
        task_path: "target".into(),
        identity: "inode".into(),
        successor: None,
    }];
    assert!(start::apply_request(&e, &r).is_err());
    assert!(e.calls.borrow().is_empty());
    r.action = "approve-chain".into();
    start::apply_request(&e, &r).unwrap();
    r.action = "revoke".into();
    start::apply_request(&e, &r).unwrap();
    assert_eq!(*e.calls.borrow(), ["approve", "revoke"]);
}
#[test]
fn start_failure_order_preserves_uncertainty_and_never_replays() {
    for failure in ["metadata", "ready", "commit", "spawn"] {
        let e = Evidence {
            fail: Some(failure),
            ..Evidence::preflight()
        };
        let mut a = attempt();
        let result = start::launch(&e, &mut a, &request(), "target", "rpc", "session", || {
            assert_eq!(
                e.committed.borrow().as_ref().unwrap()["status"],
                "launching"
            );
            e.observe("spawn")
        });
        assert!(result.is_err());
        let calls = e.calls.borrow().clone();
        match failure {
            "metadata" => assert_eq!(calls, ["metadata"]),
            "ready" => assert_eq!(calls, ["metadata", "ready"]),
            "commit" => assert_eq!(calls, ["metadata", "ready", "commit"]),
            _ => assert_eq!(calls, ["metadata", "ready", "commit", "spawn"]),
        }
        assert_eq!(
            a.status,
            match failure {
                "commit" => "launching",
                "spawn" => "uncertain",
                _ => "claimed",
            }
        );
        if matches!(failure, "commit" | "spawn") {
            assert!(start::launch(
                &e,
                &mut a,
                &request(),
                "target",
                "rpc",
                "session",
                || -> Result<(), String> { panic!("replay") }
            )
            .is_err());
            assert_eq!(*e.calls.borrow(), calls);
        }
    }
}
#[test]
fn only_uncommitted_claim_can_be_skipped_and_no_consumed_attempt_replays() {
    let e = Evidence::preflight();
    let mut claim = attempt();
    start::finish(&e, &mut claim, Some("skipped")).unwrap();
    assert_eq!(claim.status, "skipped");
    assert!(claim.launch_identity.is_none());
    assert!(start::launch(
        &e,
        &mut claim,
        &request(),
        "target",
        "rpc",
        "session",
        || -> Result<(), String> { panic!("skipped replay") }
    )
    .is_err());
    let mut committed = attempt();
    start::launch(
        &e,
        &mut committed,
        &request(),
        "target",
        "rpc",
        "session",
        || Ok(()),
    )
    .unwrap();
    start::finish(&e, &mut committed, Some("skipped")).unwrap();
    assert_eq!(committed.status, "uncertain");
    assert!(committed.launch_identity.is_some());
    assert!(start::launch(
        &e,
        &mut committed,
        &request(),
        "target",
        "rpc",
        "session",
        || -> Result<(), String> { panic!("committed replay") }
    )
    .is_err());
}

#[test]
fn only_confirmed_session_can_finish_committed_start() {
    let mut e = Evidence::preflight();
    let mut a = attempt();
    assert!(start::finish(&e, &mut a, Some("started")).is_err());
    start::launch(
        &e,
        &mut a,
        &request(),
        "target",
        "rpc",
        "session",
        || Ok(()),
    )
    .unwrap();
    assert!(start::finish(&e, &mut a, Some("started")).is_err());
    assert_eq!(a.status, "launching");
    e.metadata["scheduler"]["piSession"] = serde_json::json!("rpc cockpit:2");
    start::finish(&e, &mut a, Some("started")).unwrap();
    start::finish(&e, &mut a, Some("uncertain")).unwrap();
    assert_eq!(a.status, "started");
}

impl SuccessorEvidence for Evidence {
    fn declaration_matches(&self, _: &Edge) -> bool {
        self.observe("declaration").is_ok() && !self.revoked
    }
    fn request_exists(&self, _: &Run) -> bool {
        true
    }
    fn request_matches(&self, _: &Run) -> bool {
        self.observe("request").is_ok()
    }
    fn records(&self, _: &Run) -> Result<(), String> {
        self.observe("records")
    }
    fn verify_unattempted(&self, _: &str) -> Result<(), String> {
        self.observe("unattempted")
    }
    fn verify_ready(&self, _: &str) -> Result<(), String> {
        self.observe("ready")
    }
    fn task_metadata(&self, _: &str) -> Result<Value, String> {
        self.observe("metadata")?;
        Ok(self.metadata.clone())
    }
    fn task_locked(&self, _: &str) -> bool {
        false
    }
    fn persist_launch(&self, ledger: &Ledger) -> Result<(), String> {
        self.observe("commit")?;
        *self.committed.borrow_mut() = Some(serde_json::to_value(ledger).unwrap());
        Ok(())
    }
}
fn ledger() -> Ledger {
    let binding = Binding {
        schema_version: 1,
        workspace_root: "/fixture".into(),
        predecessor: "previous".into(),
        successor: "target".into(),
        revision: "revision".into(),
        request_id: "request".into(),
        predecessor_identity: "a".into(),
        successor_identity: "b".into(),
        run_id: "run".into(),
        rpc_session_id: "previous-rpc".into(),
        session_path: "previous-session".into(),
    };
    Ledger {
        edges: vec![Edge {
            predecessor: binding.predecessor.clone(),
            successor: binding.successor.clone(),
            revision: binding.revision.clone(),
            predecessor_identity: "a".into(),
            successor_identity: "b".into(),
            enabled: true,
            declared: true,
        }],
        runs: vec![Run {
            binding,
            channel: "channel".into(),
            status: "eligible".into(),
            message: String::new(),
            attempt_rpc: None,
            attempt_session: None,
            released: true,
        }],
    }
}
#[test]
fn successor_revocation_after_claim_prevents_commit_and_preserves_binding() {
    let mut e = Evidence::preflight();
    let mut l = ledger();
    let original = serde_json::to_value(&l.runs[0].binding).unwrap();
    assert_eq!(
        successor::operation(&e, &mut l, "claim", Some("request"), None).unwrap()["status"],
        "claimed"
    );
    e.revoked = true;
    assert!(successor::launch(
        &e,
        &mut l,
        "request",
        "target",
        "rpc",
        "session",
        || -> Result<(), String> { panic!("revoked") }
    )
    .is_err());
    assert!(e.committed.borrow().is_none());
    assert_eq!(serde_json::to_value(&l.runs[0].binding).unwrap(), original);
    assert_eq!(
        successor::operation(&e, &mut l, "begin", Some("request"), None).unwrap()["status"],
        "rejected"
    );
}
#[test]
fn successor_spawn_failure_is_nested_for_durable_transaction_and_replay_is_inert() {
    let e = Evidence::preflight();
    let mut l = ledger();
    successor::operation(&e, &mut l, "claim", Some("request"), None).unwrap();
    let result = successor::launch(&e, &mut l, "request", "target", "rpc", "session", || {
        assert_eq!(
            e.committed.borrow().as_ref().unwrap()["runs"][0]["status"],
            "launching"
        );
        Err::<(), _>("spawn failed".into())
    });
    assert!(result.unwrap().is_err());
    assert_eq!(l.runs[0].status, "uncertain");
    let before = serde_json::to_value(&l).unwrap();
    assert_eq!(
        successor::operation(&e, &mut l, "pending", None, None).unwrap(),
        serde_json::json!([])
    );
    assert_eq!(
        successor::operation(&e, &mut l, "claim", Some("request"), None).unwrap()["status"],
        "already-consumed"
    );
    assert_eq!(serde_json::to_value(&l).unwrap(), before);
}
#[test]
fn successor_registration_is_not_release_and_legacy_consent_is_not_reinterpreted() {
    let e = Evidence {
        revoked: true,
        ..Evidence::default()
    };
    let mut l = ledger();
    l.edges[0].declared = false;
    l.runs[0].released = false;
    assert_eq!(
        successor::operation(&e, &mut l, "pending", None, None).unwrap(),
        serde_json::json!([])
    );
    assert_eq!(l.runs[0].status, "registered");
    assert_eq!(*e.calls.borrow(), ["request"]);
}
impl ChainRead for Evidence {
    fn observe_node(&self, task: &str) -> Result<ChainNode, String> {
        self.observe("node")?;
        Ok(ChainNode {
            task_path: task.into(),
            identity: "inode".into(),
            successor: if self.revoked {
                Some(task.into())
            } else {
                None
            },
        })
    }
}
#[test]
fn read_only_chain_discovery_never_claims_or_approves() {
    let mut e = Evidence::default();
    assert_eq!(successor::chain_snapshot(&e, "target").unwrap().len(), 1);
    assert_eq!(*e.calls.borrow(), ["node"]);
    e.revoked = true;
    assert!(successor::chain_snapshot(&e, "target")
        .unwrap_err()
        .contains("cycle"));
    assert_eq!(*e.calls.borrow(), ["node", "node"]);
}
impl PlannerEvidence for Evidence {
    fn revalidate_publication(&self, _: &Receipt, _: &Path) -> Result<(), String> {
        self.observe("publication")
    }
    fn verified_digest(&self, _: &Path, _: &Path) -> Result<String, String> {
        self.observe("digest")?;
        Ok("digest".into())
    }
    fn chain_snapshot(&self, _: &Path, _: &str) -> Result<Vec<ChainNode>, String> {
        self.observe("chain")?;
        Ok(vec![
            ChainNode {
                task_path: "first".into(),
                identity: "1".into(),
                successor: Some("second".into()),
            },
            ChainNode {
                task_path: "second".into(),
                identity: "2".into(),
                successor: None,
            },
        ])
    }
    fn approve_chain(&self, _: &Path, _: &[ChainNode]) -> Result<(), String> {
        self.observe("approve")
    }
}
fn receipt() -> Receipt {
    Receipt {
        schema_version: 1,
        kind: "task-created".into(),
        event_id: "a".repeat(40),
        origin: "origin".into(),
        workspace_root: "/fixture".into(),
        task_path: "epics/E0001-test/T0001-test".into(),
        task_id: "T0001".into(),
        commit: "a".repeat(40),
        sequence: 1,
        published_at: 100,
    }
}
#[test]
fn ready_digest_and_snapshot_rechecks_precede_any_approval() {
    let e = Evidence::default();
    let r = receipt();
    let mut request = ReadyRequest {
        schema_version: 1,
        publication_id: r.event_id.clone(),
        task_path: r.task_path.clone(),
        digest: "changed".into(),
        chain_snapshot: None,
    };
    assert!(
        ready::verify(&e, Path::new("/fixture"), &r.event_id, &r, &request)
            .unwrap_err()
            .contains("target binding changed")
    );
    assert_eq!(*e.calls.borrow(), ["publication", "digest"]);
    request.digest = "digest".into();
    e.calls.borrow_mut().clear();
    assert!(ready::verify(&e, Path::new("/fixture"), &r.event_id, &r, &request).is_err());
    assert_eq!(*e.calls.borrow(), ["publication", "digest", "chain"]);
    request.chain_snapshot =
        Some(PlannerEvidence::chain_snapshot(&e, Path::new("/fixture"), "first").unwrap());
    e.calls.borrow_mut().clear();
    ready::verify(&e, Path::new("/fixture"), &r.event_id, &r, &request).unwrap();
    assert_eq!(
        *e.calls.borrow(),
        ["publication", "digest", "chain", "approve"]
    );
}
impl PublicationRead for Evidence {
    fn observed_seconds(&self) -> u64 {
        100
    }
    fn historical_path(&self, _: &Path, _: &str) -> Result<String, &'static str> {
        Err("task-id-migration-required")
    }
    fn canonical_task(&self, task: &Path) -> Result<PathBuf, &'static str> {
        self.observe("canonical")
            .map_err(|_e| "pending-task-visibility")?;
        Ok(task.into())
    }
    fn verify_commit(&self, _: &Path, _: &str) -> Result<(), &'static str> {
        self.observe("commit-object")
            .map_err(|_e| "invalid-publication")
    }
    fn verify_checklist(&self, _: &Path, _: &Receipt) -> Result<(), &'static str> {
        self.observe("checklist-object")
            .map_err(|_e| "publication-unavailable")
    }
}
#[test]
fn publication_validate_handles_non_ascii_paths_without_panic() {
    let e = Evidence::default();
    let binding = || Origin {
        origin: "origin",
        workspace: Path::new("/fixture"),
        created_at: 90,
    };
    let mut r = receipt();
    r.task_path = "epics/E123é-demo/T0001-test".into();
    publication::validate(&e, binding(), &r, Path::new("/fixture")).ok();
    let mut r2 = receipt();
    r2.task_path = "tasks/E0001-test/T0001-test".into();
    assert_eq!(
        publication::validate(&e, binding(), &r2, Path::new("/fixture")).err(),
        Some("invalid-task-path")
    );
}

#[test]
fn publication_rejection_has_no_authority_or_navigation_effects() {
    let e = Evidence::default();
    let mut r = receipt();
    let binding = || Origin {
        origin: "origin",
        workspace: Path::new("/fixture"),
        created_at: 90,
    };
    r.origin = "foreign".into();
    assert_eq!(
        publication::validate(&e, binding(), &r, Path::new("/fixture")).err(),
        Some("invalid-origin")
    );
    assert!(e.calls.borrow().is_empty());
    r.origin = "origin".into();
    let before = serde_json::to_value(&r).unwrap();
    let result = publication::validate(&e, binding(), &r, Path::new("/fixture")).unwrap();
    assert_eq!(serde_json::to_value(result).unwrap(), before);
    assert_eq!(serde_json::to_value(r).unwrap(), before);
    assert_eq!(
        *e.calls.borrow(),
        ["canonical", "commit-object", "checklist-object"]
    );
}
