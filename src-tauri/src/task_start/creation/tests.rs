use super::*;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

fn fixture() -> (tempfile::TempDir, Channel, std::path::PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().join("workspace");
    fs::create_dir_all(workspace.join("epics/E0005-test")).unwrap();
    let runtime = root.path().join("runtime");
    fs::create_dir_all(&runtime).unwrap();
    write(
        &runtime.join("task-start-protocol.json"),
        &json!({"taskStart":1}),
    )
    .unwrap();
    write(
        &runtime.join("task-create-session-protocol.json"),
        &json!({"taskCreateSession":1}),
    )
    .unwrap();
    let channel = Channel::provision(
        &root.path().join("channels"),
        &workspace,
        "caller",
        None,
        None,
        &runtime,
    )
    .unwrap()
    .unwrap();
    (root, channel, workspace)
}
#[test]
fn models_refuse_foreign_and_revoked_origins_without_admitting_creation() {
    let (root, old, workspace) = fixture();
    let id = "a".repeat(32);
    let runtime = root.path().join("runtime");
    let store = old.directory.parent().unwrap().to_path_buf();
    assert!(!old.models_enabled);
    assert_eq!(old.models_pending(&workspace), None);
    write(&runtime.join("models-protocol.json"), &json!({"models":1})).unwrap();
    let mut origin = Channel::provision(&store, &workspace, "models", None, None, &runtime)
        .unwrap()
        .unwrap();
    let request = origin.directory.join("models-request.json");
    let outcome = origin.directory.join("models-outcome.json");
    write(&request, &json!({"version":1,"id":id})).unwrap();
    assert_eq!(origin.models_pending(&workspace), Some(id.clone()));
    assert_eq!(origin.creator_pending(&workspace).unwrap(), json!([]));
    assert_eq!(origin.models_pending(&workspace.join("foreign")), None);
    assert_eq!(read(&outcome).unwrap()["result"]["status"], "rejected");
    fs::remove_file(&outcome).unwrap();
    origin.invalidate();
    origin
        .models_finish(&workspace, &id, json!({"status":"ok"}))
        .unwrap();
    assert_eq!(read(&outcome).unwrap()["result"]["status"], "rejected");
    assert_eq!(origin.models_pending(&workspace), None);
    let fresh = origin.renew_delegation(&workspace, &runtime).unwrap();
    assert!(fresh.models_enabled);
    assert_eq!(fresh.models_pending(&workspace), None);
}

#[test]
fn models_slots_are_correlated_reusable_and_retirable() {
    let (root, old, workspace) = fixture();
    let runtime = root.path().join("runtime");
    write(&runtime.join("models-protocol.json"), &json!({"models":1})).unwrap();
    let origin = Channel::provision(
        old.directory.parent().unwrap(),
        &workspace,
        "models",
        None,
        None,
        &runtime,
    )
    .unwrap()
    .unwrap();
    let request = origin.directory.join("models-request.json");
    let outcome = origin.directory.join("models-outcome.json");
    for index in 0..65 {
        let id = format!("{index:032x}");
        write(&request, &json!({"version":1,"id":id})).unwrap();
        assert_eq!(
            origin.models_pending(&workspace).as_deref(),
            Some(id.as_str())
        );
        let result = json!({"status":"ok","models":[],"warnings":[]});
        origin
            .models_finish(&workspace, &id, result.clone())
            .unwrap();
        assert_eq!(
            read(&outcome).unwrap(),
            json!({"requestId":id,"result":result})
        );
        assert_eq!(origin.models_pending(&workspace), None);
    }
    let directory = origin.directory.clone();
    drop(origin);
    assert!(directory.join("retired.json").exists());
}

fn submit(channel: &Channel, id: &str) {
    write(
        &channel.directory.join(format!("create-request-{id}.json")),
        &json!({"version":1,"id":id,"input":{"epicId":"E0005","idea":"a `quoted` idea\n$()"}}),
    )
    .unwrap();
}
#[test]
fn creator_claim_and_commit_are_at_most_once_and_replay_preserves_identity() {
    let (_root, mut channel, workspace) = fixture();
    let id = "a".repeat(32);
    submit(&channel, &id);
    assert_eq!(
        channel
            .creator_pending(&workspace)
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let claimed = channel.creator_operation(&workspace, &id, "claim").unwrap();
    let session = claimed["creatorSessionId"].as_str().unwrap();
    assert_eq!(
        channel.creator_operation(&workspace, &id, "claim").unwrap()["status"],
        "already-consumed"
    );
    assert!(channel
        .creator_operation(&workspace, &id, "started")
        .is_err());
    assert!(!channel.creation.safe_to_close());
    let launched = Arc::new(AtomicUsize::new(0));
    let channel = Arc::new(Mutex::new(channel));
    let mut threads = vec![];
    for _ in 0..2 {
        let (channel, workspace, id, session, launched) = (
            channel.clone(),
            workspace.clone(),
            id.clone(),
            session.to_owned(),
            launched.clone(),
        );
        threads.push(std::thread::spawn(move || {
            channel
                .lock()
                .unwrap()
                .launch_creator(&workspace, &id, &session, || {
                    launched.fetch_add(1, Ordering::SeqCst);
                    Ok(42)
                })
        }));
    }
    assert_eq!(
        threads
            .into_iter()
            .map(|thread| thread.join().unwrap())
            .filter(Result::is_ok)
            .count(),
        1
    );
    assert_eq!(launched.load(Ordering::SeqCst), 1);
    let mut channel = channel.lock().unwrap();
    assert_eq!(
        channel
            .creator_operation(&workspace, &id, "started")
            .unwrap()["status"],
        "started"
    );
    assert_eq!(
        channel
            .creator_operation(&workspace, &id, "uncertain")
            .unwrap()["status"],
        "started"
    );
    assert!(channel.creation.safe_to_close());
    assert!(channel
        .creator_pending(&workspace)
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty());
    assert_eq!(
        read(&channel.directory.join(format!("create-outcome-{id}.json"))).unwrap()
            ["creatorSessionId"],
        session
    );
}
#[test]
fn optimize_ci_persisted_request_reaches_native_launch_without_type_loss() {
    let (_root, mut channel, workspace) = fixture();
    let id = "f".repeat(32);
    let input = json!({"epicId":"E0005","idea":"one CI investment","taskType":"optimize-ci"});
    let path = channel.directory.join(format!("create-request-{id}.json"));
    write(&path, &json!({"version":1,"id":id,"input":input})).unwrap();
    let pending = channel.creator_pending(&workspace).unwrap();
    assert_eq!(pending[0]["input"]["taskType"], "optimize-ci");
    let claim = channel.creator_operation(&workspace, &id, "claim").unwrap();
    channel
        .launch_creator(
            &workspace,
            &id,
            claim["creatorSessionId"].as_str().unwrap(),
            || Ok(42),
        )
        .unwrap();
    assert_eq!(read(&path).unwrap()["input"], input);
    assert_eq!(
        channel
            .creator_operation(&workspace, &id, "started")
            .unwrap()["status"],
        "started"
    );
    assert_eq!(
        channel.creator_operation(&workspace, &id, "claim").unwrap()["status"],
        "already-consumed"
    );
}
#[test]
fn changed_payload_foreign_workspace_and_invalidated_caller_cannot_launch() {
    let (_root, mut channel, workspace) = fixture();
    let id = "b".repeat(32);
    submit(&channel, &id);
    channel.creator_operation(&workspace, &id, "claim").unwrap();
    let session = format!("guided-create-task-request-{id}");
    assert!(channel
        .launch_creator::<()>(&workspace.join("foreign"), &id, &session, || panic!(
            "foreign spawn"
        ))
        .is_err());
    let path = channel.directory.join(format!("create-request-{id}.json"));
    let mut changed = read(&path).unwrap();
    changed["input"]["idea"] = json!("changed");
    write(&path, &changed).unwrap();
    assert!(channel
        .launch_creator::<()>(&workspace, &id, &session, || panic!("changed spawn"))
        .is_err());
    submit(&channel, &id);
    channel.invalidate();
    assert!(channel
        .launch_creator::<()>(&workspace, &id, &session, || panic!("closed spawn"))
        .is_err());
    assert!(channel
        .creator_pending(&workspace)
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty());
    // The claimed attempt never reached launching; revocation proves no creator.
    let outcome = read(&channel.directory.join(format!("create-outcome-{id}.json"))).unwrap();
    assert_eq!(outcome["status"], "rejected");
    assert!(outcome["message"]
        .as_str()
        .unwrap()
        .contains("no creator was launched"));
}

#[test]
fn revoked_origin_settles_unclaimed_and_claimed_but_preserves_launch_uncertainty() {
    let (_root, mut channel, workspace) = fixture();
    let [unclaimed, claimed, launching] = ["1", "2", "3"].map(|c| c.repeat(32));
    for id in [&unclaimed, &claimed, &launching] {
        submit(&channel, id);
    }
    channel
        .creator_operation(&workspace, &claimed, "claim")
        .unwrap();
    channel
        .creator_operation(&workspace, &launching, "claim")
        .unwrap();
    let session = format!("guided-create-task-request-{launching}");
    assert!(channel
        .launch_creator::<()>(&workspace, &launching, &session, || Err("lost ack".into()))
        .is_err());
    channel.invalidate();
    let marker = read(&channel.directory.join("create-revoked.json")).unwrap();
    assert_eq!(marker, json!({"taskCreateSession":1,"revoked":true}));
    // A late producer publication after revocation is also settled, never launched.
    let late = "4".repeat(32);
    submit(&channel, &late);
    assert_eq!(channel.creator_pending(&workspace).unwrap(), json!([]));
    let status = |id: &str| {
        read(&channel.directory.join(format!("create-outcome-{id}.json"))).unwrap()["status"]
            .clone()
    };
    assert_eq!(status(&unclaimed), "rejected");
    assert_eq!(status(&claimed), "rejected");
    assert_eq!(status(&late), "rejected");
    assert_eq!(status(&launching), "launching");
    assert!(channel
        .creator_operation(&workspace, &late, "claim")
        .is_err());
    assert!(channel
        .creator_operation(&workspace, &"5".repeat(32), "claim")
        .is_err());
    // Settlement of the pre-revocation launch remains observable and truthful.
    assert_eq!(
        channel
            .creator_operation(&workspace, &launching, "started")
            .unwrap()["status"],
        "started"
    );
    assert_eq!(
        channel
            .creator_operation(&workspace, &claimed, "claim")
            .unwrap_err(),
        "Creator origin revoked by a conversation identity change; no creator launched. Inspect the retained request; fresh delegation uses the resulting conversation's new capability."
    );
    assert!(channel.creation.safe_to_close());
}

#[test]
fn fresh_delegation_is_creator_only_and_never_inherits_origin_records() {
    let (root, mut channel, workspace) = fixture();
    let runtime = root.path().join("runtime");
    let caller = workspace.join("epics/E0005-test/T0001-caller");
    fs::create_dir_all(&caller).unwrap();
    channel.context.task_path = Some(caller.to_string_lossy().into_owned());
    channel.context.run_id = Some("run".into());
    write(
        &channel.directory.join("start-context.json"),
        &channel.context,
    )
    .unwrap();
    channel.completion_enabled = true;
    channel.operator_input("start T0001").unwrap();
    assert!(
        channel.renew_delegation(&workspace, &runtime).is_err(),
        "a live origin is never renewed"
    );
    let old = "6".repeat(32);
    submit(&channel, &old);
    channel.invalidate();
    assert!(channel
        .renew_delegation(&workspace.join("foreign"), &runtime)
        .is_err());
    let mut fresh = channel.renew_delegation(&workspace, &runtime).unwrap();
    channel.link_successor(&fresh.directory).unwrap();
    assert_eq!(
        read(&channel.directory.join("create-revoked.json")).unwrap()["successor"],
        json!(fresh.directory)
    );
    assert_ne!(fresh.directory, channel.directory);
    assert_eq!(fresh.directory.parent(), channel.directory.parent());
    assert!(fresh.messages.is_empty() && fresh.attempts.is_empty());
    assert!(!fresh.completion_enabled && fresh.context.run_id.is_none());
    assert_eq!(fresh.context.task_path, channel.context.task_path);
    assert!(!fresh.directory.join("operator-message.json").exists());
    assert!(!fresh
        .directory
        .join(format!("create-request-{old}.json"))
        .exists());
    // Independent Start/consent authority stays unavailable in the fresh channel.
    fresh.operator_input("new consent?").unwrap();
    assert!(fresh.messages.is_empty());
    assert_eq!(
        fresh.operation(&workspace, "pending", None, None).unwrap(),
        json!([])
    );
    assert!(fresh
        .operation(&workspace, "claim", Some(&"7".repeat(32)), None)
        .is_err());
    assert!(fresh
        .launch::<()>("7".repeat(32).as_str(), "t", "r", "s", |_| panic!("start"))
        .is_err());
    // Delegation works exactly once in the fresh origin; the old ID is not there.
    let new = "8".repeat(32);
    submit(&fresh, &new);
    let pending = fresh.creator_pending(&workspace).unwrap();
    assert_eq!(pending.as_array().unwrap().len(), 1);
    assert_eq!(pending[0]["id"], json!(new));
    assert!(fresh.creator_operation(&workspace, &old, "claim").is_err());
    let claimed = fresh.creator_operation(&workspace, &new, "claim").unwrap();
    let launches = AtomicUsize::new(0);
    fresh
        .launch_creator(
            &workspace,
            &new,
            claimed["creatorSessionId"].as_str().unwrap(),
            || {
                launches.fetch_add(1, Ordering::SeqCst);
                Ok(())
            },
        )
        .unwrap();
    assert!(fresh
        .launch_creator::<()>(
            &workspace,
            &new,
            claimed["creatorSessionId"].as_str().unwrap(),
            || panic!("second creator")
        )
        .is_err());
    assert_eq!(launches.load(Ordering::SeqCst), 1);
    // The caller's current Stop/Pause still binds the fresh capability.
    write(
        &caller.join("kanban.json"),
        &json!({"scheduler":{"pauseRequested":true}}),
    )
    .unwrap();
    let paused = "9".repeat(32);
    submit(&fresh, &paused);
    assert!(fresh
        .creator_operation(&workspace, &paused, "claim")
        .is_err());
    // Original request remains settled in its own origin, not moved.
    channel.creator_pending(&workspace).unwrap();
    assert_eq!(
        read(&channel.directory.join(format!("create-outcome-{old}.json"))).unwrap()["status"],
        "rejected"
    );
    let directory = channel.directory.clone();
    drop(channel);
    assert!(
        directory.join("retired.json").is_file(),
        "revocation marker keeps settled origins retirable"
    );
}
#[test]
fn partial_spawn_is_retained_as_launching_without_automatic_reconciliation_retry() {
    let (_root, mut channel, workspace) = fixture();
    let id = "c".repeat(32);
    submit(&channel, &id);
    let result = channel.creator_operation(&workspace, &id, "claim").unwrap();
    assert!(channel
        .launch_creator::<()>(
            &workspace,
            &id,
            result["creatorSessionId"].as_str().unwrap(),
            || Err("unknown spawn".into())
        )
        .is_err());
    assert_eq!(
        read(&channel.directory.join(format!("create-outcome-{id}.json"))).unwrap()["status"],
        "launching"
    );
    assert_eq!(
        channel.creator_operation(&workspace, &id, "claim").unwrap()["status"],
        "already-consumed"
    );
    assert!(!channel.creation.safe_to_close());
}
#[test]
fn current_caller_stop_pause_is_rechecked_before_creator_spawn() {
    let (_root, mut channel, workspace) = fixture();
    let caller = workspace.join("epics/E0005-test/T0001-caller");
    fs::create_dir_all(&caller).unwrap();
    channel.context.task_path = Some(caller.to_string_lossy().into_owned());
    let id = "8".repeat(32);
    submit(&channel, &id);
    channel.creator_operation(&workspace, &id, "claim").unwrap();
    for control in ["pauseRequested", "stopRequested"] {
        let mut metadata = json!({"scheduler":{}});
        metadata["scheduler"][control] = json!(true);
        write(&caller.join("kanban.json"), &metadata).unwrap();
        assert!(channel
            .launch_creator::<()>(
                &workspace,
                &id,
                &format!("guided-create-task-request-{id}"),
                || panic!("paused caller launched")
            )
            .is_err());
    }
}

#[test]
fn delegated_identity_uses_existing_guided_publication_and_autostart_channel() {
    let (root, mut channel, workspace) = fixture();
    let id = "9".repeat(32);
    submit(&channel, &id);
    let claimed = channel.creator_operation(&workspace, &id, "claim").unwrap();
    let creator = claimed["creatorSessionId"].as_str().unwrap();
    let publication = crate::task_created::Channel::provision(
        &root.path().join("publications"),
        &root.path().join("sessions"),
        &workspace,
        creator,
        None,
    )
    .unwrap();
    assert!(
        publication.is_some(),
        "Delegated creators must retain normal receipt/consent provisioning"
    );
}

#[test]
fn creator_records_preserve_bounded_channel_retention_without_retiring_uncertainty() {
    let (_root, mut channel, workspace) = fixture();
    let directory = channel.directory.clone();
    let id = "f".repeat(32);
    submit(&channel, &id);
    channel.creator_operation(&workspace, &id, "claim").unwrap();
    assert!(retained_record(
        &directory.join(format!("create-request-{id}.json")),
        &workspace
    )
    .unwrap()
    .is_err());
    channel
        .creator_operation(&workspace, &id, "rejected")
        .unwrap();
    assert!(
        retained_record(&directory.join("create-context.json"), &workspace)
            .unwrap()
            .is_ok()
    );
    assert!(retained_record(
        &directory.join(format!("create-outcome-{id}.json")),
        &workspace
    )
    .unwrap()
    .is_ok());
    drop(channel);
    assert!(directory.join("retired.json").is_file());
}

#[test]
fn unavailable_epic_and_malformed_or_oversized_records_reject_before_claim() {
    let (_root, mut channel, workspace) = fixture();
    let id = "d".repeat(32);
    submit(&channel, &id);
    fs::rename(
        workspace.join("epics/E0005-test"),
        workspace.join("epics/E0006-test"),
    )
    .unwrap();
    assert!(channel.creator_operation(&workspace, &id, "claim").is_err());
    channel.creator_pending(&workspace).unwrap();
    assert_eq!(
        read(&channel.directory.join(format!("create-outcome-{id}.json"))).unwrap()["status"],
        "rejected"
    );
    let id = "e".repeat(32);
    fs::write(
        channel.directory.join(format!("create-request-{id}.json")),
        "x".repeat(32769),
    )
    .unwrap();
    assert!(channel.creator_operation(&workspace, &id, "claim").is_err());
    assert!(channel.creation.attempts.is_empty());
}
