use super::*;
use crate::task_created::now;
use pivan_domain::task_authority::Receipt;

#[test]
fn fresh_directory_denial_retries_only_empty_creation_once() {
    use std::{cell::Cell, io, time::Duration};
    let calls = Cell::new(0);
    let waits = Cell::new(0);
    let result = create_with_fresh_directory_settlement(
        Some(Duration::ZERO),
        || {
            calls.set(calls.get() + 1);
            if calls.get() == 1 {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            } else {
                Ok("created")
            }
        },
        |duration| {
            assert_eq!(calls.get(), 1);
            assert_eq!(duration, Duration::from_secs(1));
            waits.set(waits.get() + 1);
        },
    );
    assert_eq!(result.unwrap(), "created");
    assert_eq!((calls.get(), waits.get()), (2, 1));
}

#[test]
fn persistent_fresh_directory_denial_is_not_suppressed() {
    use std::{cell::Cell, io, time::Duration};
    let calls = Cell::new(0);
    let result = create_with_fresh_directory_settlement::<()>(
        Some(Duration::ZERO),
        || {
            calls.set(calls.get() + 1);
            Err(io::Error::from_raw_os_error(libc::EPERM))
        },
        |_| {},
    );
    assert_eq!(result.unwrap_err().raw_os_error(), Some(libc::EPERM));
    assert_eq!(calls.get(), 2);
}

#[test]
fn unrelated_or_stale_directory_failures_do_not_wait_or_retry() {
    use std::{cell::Cell, io, time::Duration};
    for (age, kind) in [
        (None, io::ErrorKind::PermissionDenied),
        (
            Some(Duration::from_secs(1)),
            io::ErrorKind::PermissionDenied,
        ),
        (
            Some(Duration::from_secs(60)),
            io::ErrorKind::PermissionDenied,
        ),
        (Some(Duration::ZERO), io::ErrorKind::NotFound),
        (Some(Duration::ZERO), io::ErrorKind::AlreadyExists),
    ] {
        let calls = Cell::new(0);
        let result = create_with_fresh_directory_settlement::<()>(
            age,
            || {
                calls.set(calls.get() + 1);
                Err(io::Error::from(kind))
            },
            |_| panic!("ineligible failure must not wait"),
        );
        assert_eq!(result.unwrap_err().kind(), kind);
        assert_eq!(calls.get(), 1);
    }
    assert_eq!(
        create_with_fresh_directory_settlement(
            Some(Duration::ZERO),
            || Ok::<_, io::Error>("created"),
            |_| panic!("successful create must not wait"),
        )
        .unwrap(),
        "created",
    );
}

#[test]
fn failed_capability_creation_does_not_grant_or_reopen_consent() {
    let temp = tempfile::tempdir().unwrap();
    let workspace = temp.path().canonicalize().unwrap();
    let mut channel = Channel::provision(
        &workspace.join("channels"),
        &workspace.join("sessions"),
        &workspace,
        "guided-create-task-test",
        None,
    )
    .unwrap()
    .unwrap();
    fs::remove_dir_all(&channel.directory).unwrap();
    let selection = json!({"thinkingLevel":"adaptive"});
    assert!(channel
        .configure_ready(&workspace, Some(true), Some(selection.clone()))
        .is_err());
    assert_eq!(channel.ready_consent, None);
    assert_eq!(channel.implementation_overrides, None);
    assert!(channel
        .configure_ready(&workspace, Some(false), None)
        .is_err());
}

#[test]
fn replaced_owner_cannot_produce_or_claim_ready_requests() {
    let temp = tempfile::tempdir().unwrap();
    let workspace = temp.path().canonicalize().unwrap();
    let mut channel = Channel::provision(
        &workspace.join("channels"),
        &workspace.join("sessions"),
        &workspace,
        "guided-create-task-test",
        None,
    )
    .unwrap()
    .unwrap();
    channel
        .configure_ready(&workspace, Some(true), None)
        .unwrap();
    let path = channel.directory.join("owner.lock");
    fs::rename(&path, channel.directory.join("old-owner")).unwrap();
    fs::write(&path, b"").unwrap();
    for operation in ["pending-on-idle", "idle-claim", "claim"] {
        assert!(channel
            .ready_operation(&workspace, operation, None, None, None)
            .is_err());
    }
}

#[test]
fn consent_is_captured_once_and_original_selection_survives_reopen() {
    let temp = tempfile::tempdir().unwrap();
    let workspace = temp.path().canonicalize().unwrap();
    let mut channel = Channel::provision(
        &workspace.join("channels"),
        &workspace.join("sessions"),
        &workspace,
        "guided-create-task-test",
        None,
    )
    .unwrap()
    .unwrap();
    let selection =
        json!({"model":{"provider":"fixture","id":"worker"},"thinkingLevel":"adaptive"});
    channel
        .configure_ready(&workspace, Some(true), Some(selection.clone()))
        .unwrap();
    assert_eq!(json!(channel.implementation_overrides), selection);
    assert!(channel
        .configure_ready(&workspace, Some(true), Some(json!({"thinkingLevel":"low"})))
        .is_err());
    assert_eq!(json!(channel.implementation_overrides), selection);
    assert!(channel
        .ready_operation(&workspace, "configure", None, Some(false), None)
        .is_err());
    assert_eq!(channel.ready_consent, Some(true));
    assert!(channel
        .ready_operation(&workspace, "claim", Some("foreign"), None, None)
        .is_err());
    assert!(channel
        .ready_operation(&workspace.join("foreign"), "pending", None, None, None)
        .is_err());
    let session = channel.session_path.clone();
    drop(channel);
    let mut resumed = Channel::provision(
        &workspace.join("channels"),
        &workspace.join("sessions"),
        &workspace,
        "resumed",
        session.to_str(),
    )
    .unwrap()
    .unwrap();
    assert_eq!(resumed.ready_consent, Some(true));
    assert_eq!(json!(resumed.implementation_overrides), selection);
    assert!(resumed
        .configure_ready(&workspace, Some(false), None)
        .is_err());
    for operation in ["pending", "pending-on-idle"] {
        assert_eq!(
            resumed
                .ready_operation(&workspace, operation, None, None, None)
                .unwrap(),
            json!([])
        );
    }
    assert_eq!(
        resumed
            .ready_operation(&workspace, "idle-claim", Some("foreign"), None, None)
            .unwrap_err(),
        "request has no originating publication"
    );
    assert_eq!(
        resumed
            .ready_operation(&workspace, "claim", Some("foreign"), None, None)
            .unwrap_err(),
        "request has no originating publication"
    );
    resumed.invalidate().unwrap();
    assert!(resumed
        .ready_operation(&workspace, "pending", None, None, None)
        .is_err());
}

fn publication_fixture(workspace: &Path, channel: &Channel, epic: &str, sequence: u64) -> Receipt {
    let task_path = format!("epics/{epic}/T0001-ready");
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let output = std::process::Command::new("python3")
        .args(["-S", "-c", "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from task_ready_fixture import finalize; finalize(Path(sys.argv[2]))"])
        .arg(repo.join("tools/pivan-harness/tests/fixtures"))
        .arg(workspace.join(&task_path)).output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    for args in [
        vec!["add", "."],
        vec![
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit",
            "-m",
            "Publish ready fixture",
        ],
    ] {
        let result = crate::managed_git_tools::command("git")
            .arg("-C")
            .arg(workspace)
            .args(args)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    }
    let output = crate::managed_git_tools::command("git")
        .arg("-C")
        .arg(workspace)
        .args(["rev-parse", "HEAD"])
        .output()
        .unwrap();
    let commit = String::from_utf8(output.stdout).unwrap().trim().to_owned();
    let receipt = Receipt {
        schema_version: 1,
        kind: "task-created".into(),
        event_id: commit.clone(),
        origin: channel.context.origin.clone(),
        workspace_root: workspace.to_path_buf(),
        task_path,
        task_id: "T0001".into(),
        commit,
        sequence,
        published_at: now(),
    };
    fs::write(
        channel
            .directory
            .join(format!("receipt-{sequence:020}.json")),
        serde_json::to_vec(&receipt).unwrap(),
    )
    .unwrap();
    receipt
}

fn ready_workspace(root: &Path) -> PathBuf {
    let workspace = root.join("workspace");
    fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    fs::write(workspace.join("AGENTS.md"), "Fixture workspace").unwrap();
    fs::write(workspace.join("README.md"), "# Fixture workspace").unwrap();
    fs::create_dir(workspace.join(".test-bin")).unwrap();
    std::os::unix::fs::symlink(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/cli.py"),
        workspace.join(".test-bin/pivan-harness"),
    )
    .unwrap();
    assert!(crate::managed_git_tools::command("git")
        .arg("init")
        .arg(&workspace)
        .output()
        .unwrap()
        .status
        .success());
    workspace
}

#[test]
fn per_ticket_claims_revalidate_readiness_and_preserve_all_publications() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let workspace = ready_workspace(&root);
    let mut channel = Channel::provision(
        &root.join("channels"),
        &root.join("sessions"),
        &workspace,
        "guided-create-task-test",
        None,
    )
    .unwrap()
    .unwrap();
    let selection =
        json!({"model":{"provider":"fixture","id":"worker"},"thinkingLevel":"adaptive"});
    channel
        .configure_ready(&workspace, Some(true), Some(selection.clone()))
        .unwrap();
    let first = publication_fixture(&workspace, &channel, "E0005-first", 1);
    let second = publication_fixture(&workspace, &channel, "E0006-changed", 2);
    let first_checklist = workspace.join(&first.task_path).join("checklist.md");
    let finalized = fs::read_to_string(&first_checklist).unwrap();
    fs::write(&first_checklist, finalized.replace("finalized", "creating")).unwrap();
    let digest = verified_digest(&workspace.join(&second.task_path), &workspace).unwrap();
    write_json(&channel.directory.join(format!("ready-{}.json", second.event_id)), &json!({"schemaVersion":1,"publicationId":second.event_id,"taskPath":second.task_path,"digest":digest})).unwrap();
    assert_eq!(channel.snapshot(&workspace).receipts.len(), 2);
    channel.acknowledge(&second.event_id).unwrap();
    let session = channel.session_path.clone();
    let reopen = || {
        Channel::provision(
            &root.join("channels"),
            &root.join("sessions"),
            &workspace,
            "resumed",
            session.to_str(),
        )
        .unwrap()
        .unwrap()
    };
    drop(channel);
    let mut channel = reopen();
    assert_eq!(channel.snapshot(&workspace).receipts.len(), 2);
    assert_eq!(
        channel
            .ready_operation(&workspace, "pending", None, None, None)
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let idle = channel
        .ready_operation(&workspace, "pending-on-idle", None, None, None)
        .unwrap();
    assert_eq!(idle.as_array().unwrap().len(), 2);
    assert!(idle
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| entry["eventId"] == first.event_id && entry["needsProduction"] == true));
    assert_eq!(
        channel
            .ready_operation(&workspace, "idle-claim", Some(&first.event_id), None, None)
            .unwrap()["status"],
        "skipped"
    );
    assert!(!channel
        .directory
        .join(format!("ready-{}.json", first.event_id))
        .exists());
    assert!(!channel
        .directory
        .join(format!("outcome-{}.json", first.event_id))
        .exists());
    fs::write(first_checklist, finalized).unwrap();
    let claim = channel
        .ready_operation(&workspace, "idle-claim", Some(&first.event_id), None, None)
        .unwrap();
    assert_eq!(claim["status"], "claimed", "{claim}");
    assert_eq!(claim["implementationOverrides"], selection);
    drop(channel);
    let mut channel = reopen();
    assert_eq!(
        channel
            .ready_operation(&workspace, "idle-claim", Some(&first.event_id), None, None)
            .unwrap()["status"],
        "already-consumed"
    );
    assert_eq!(
        channel
            .ready_operation(&workspace, "verify", Some(&first.event_id), None, None)
            .unwrap()["implementationOverrides"],
        selection
    );
    let stored = read_json(
        &channel
            .directory
            .join(format!("outcome-{}.json", first.event_id)),
    )
    .unwrap();
    assert!(stored.get("implementationOverrides").is_none());
    let target = workspace.join(&first.task_path);
    fs::write(target.join("plan.md"), "Changed editorial scope.\n").unwrap();
    fs::remove_file(target.join("trace.md")).unwrap();
    fs::remove_file(target.parent().unwrap().join("INDEX.md")).unwrap();
    assert_eq!(
        channel
            .ready_operation(&workspace, "verify", Some(&first.event_id), None, None)
            .unwrap()["status"],
        "claimed"
    );
    fs::rename(&target, workspace.join("retained-original-target")).unwrap();
    fs::create_dir(&target).unwrap();
    fs::write(target.join("checklist.md"), "## Status: 🟡 Not started\n").unwrap();
    assert_eq!(
        channel
            .ready_operation(&workspace, "verify", Some(&first.event_id), None, None)
            .unwrap()["status"],
        "rejected"
    );
    assert_eq!(
        channel
            .ready_operation(&workspace, "claim", Some(&second.event_id), None, None)
            .unwrap()["status"],
        "claimed"
    );
    assert_eq!(
        channel
            .ready_operation(&workspace, "verify", Some(&second.event_id), None, None)
            .unwrap()["status"],
        "claimed"
    );
    assert_eq!(
        channel
            .ready_operation(&workspace, "verify", Some(&second.event_id), None, None)
            .unwrap()["implementationOverrides"],
        selection
    );
    assert_eq!(
        channel
            .ready_operation(
                &workspace,
                "finish",
                Some(&second.event_id),
                None,
                Some("started")
            )
            .unwrap()["status"],
        "started"
    );
    assert_eq!(
        channel
            .ready_operation(
                &workspace,
                "finish",
                Some(&second.event_id),
                None,
                Some("uncertain")
            )
            .unwrap()["status"],
        "started"
    );
    assert_eq!(
        channel
            .ready_operation(&workspace, "pending", None, None, None)
            .unwrap(),
        json!([])
    );
}

#[test]
fn lost_consent_notices_are_readiness_checked_and_consumed_without_handoff() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let workspace = ready_workspace(&root);
    let provision = |resume: Option<&Path>| {
        Channel::provision(
            &root.join("channels"),
            &root.join("sessions"),
            &workspace,
            "guided-create-task-creator",
            resume.map(|path| path.to_str().unwrap()),
        )
        .unwrap()
        .unwrap()
    };
    let mut channel = provision(None);
    channel
        .configure_ready(&workspace, Some(true), None)
        .unwrap();
    let missing = publication_fixture(&workspace, &channel, "E0005-first", 1);
    let completed = publication_fixture(&workspace, &channel, "E0006-complete", 2);
    let queued = publication_fixture(&workspace, &channel, "E0007-queued", 3);
    let ready = channel
        .directory
        .join(format!("ready-{}.json", queued.event_id));
    let outcome = channel
        .directory
        .join(format!("outcome-{}.json", completed.event_id));
    fs::write(&ready, b"{}").unwrap();
    fs::write(&outcome, br#"{"status":"started"}"#).unwrap();

    channel.invalidate().unwrap();
    let pending = |channel: &mut Channel| {
        channel
            .ready_operation(&workspace, "pending-on-idle", None, None, None)
            .unwrap()
    };
    let candidate = json!([{"eventId":missing.event_id, "taskPath":missing.task_path,
        "workspaceRoot":workspace, "lostConsent":true}]);
    assert_eq!(pending(&mut channel), candidate);
    let session = channel.session_path.clone();
    drop(channel);
    let mut channel = provision(Some(&session));
    assert_eq!(pending(&mut channel), candidate);
    assert_eq!(
        channel
            .ready_operation(&workspace, "pending", None, None, None)
            .unwrap(),
        json!([])
    );

    let checklist = workspace.join(&missing.task_path).join("checklist.md");
    let finalized = fs::read_to_string(&checklist).unwrap();
    let warn = |channel: &mut Channel| {
        channel
            .ready_operation(
                &workspace,
                "warn-if-lost",
                Some(&missing.event_id),
                None,
                None,
            )
            .unwrap()
    };
    for ineligible in [
        finalized.replace("finalized", "creating"),
        format!("{finalized}\nBlocked by: E0005/T0002 — predecessor\n"),
    ] {
        fs::write(&checklist, ineligible).unwrap();
        assert_eq!(warn(&mut channel)["status"], "skipped");
    }
    fs::write(&checklist, &finalized).unwrap();
    assert_eq!(warn(&mut channel)["status"], "warn");
    assert_eq!(warn(&mut channel)["status"], "skipped");
    assert_eq!(pending(&mut channel), json!([]));
    assert!(!channel
        .directory
        .join(format!("ready-{}.json", missing.event_id))
        .exists());
    assert!(!channel
        .directory
        .join(format!("outcome-{}.json", missing.event_id))
        .exists());
    drop(channel);
    assert_eq!(pending(&mut provision(Some(&session))), json!([]));

    let mut opted_out = provision(None);
    opted_out
        .configure_ready(&workspace, Some(false), None)
        .unwrap();
    publication_fixture(&workspace, &opted_out, "E0008-off", 1);
    let off_session = opted_out.session_path.clone();
    drop(opted_out);
    assert_eq!(pending(&mut provision(Some(&off_session))), json!([]));
}

#[test]
fn independent_origins_and_opt_out_never_share_preferences() {
    let temp = tempfile::tempdir().unwrap();
    let workspace = temp.path().canonicalize().unwrap();
    let provision = || {
        Channel::provision(
            &workspace.join("channels"),
            &workspace.join("sessions"),
            &workspace,
            "guided-create-task-test",
            None,
        )
        .unwrap()
        .unwrap()
    };
    let mut first = provision();
    let mut second = provision();
    let mut opted_out = provision();
    let one = json!({"model":{"provider":"one","id":"worker"}});
    let two = json!({"thinkingLevel":"adaptive"});
    first
        .configure_ready(&workspace, Some(true), Some(one.clone()))
        .unwrap();
    second
        .configure_ready(&workspace, Some(true), Some(two.clone()))
        .unwrap();
    opted_out
        .configure_ready(&workspace, Some(false), Some(one.clone()))
        .unwrap();
    assert_eq!(json!(first.implementation_overrides), one);
    assert_eq!(json!(second.implementation_overrides), two);
    assert_eq!(opted_out.implementation_overrides, None);
    for channel in [&first, &second, &opted_out] {
        assert!(read_json(&channel.directory.join("ready-capability.json"))
            .unwrap()
            .get("implementationOverrides")
            .is_none());
    }
    assert_eq!(
        opted_out
            .ready_operation(&workspace, "pending-on-idle", None, None, None)
            .unwrap(),
        json!([])
    );
    assert!(first
        .configure_ready(&workspace.join("foreign"), Some(true), None)
        .is_err());
}

#[test]
fn implementation_configuration_is_strict_bounded_and_not_instruction_data() {
    assert_eq!(ImplementationOverrides::parse(None).unwrap(), None);
    assert_eq!(
        ImplementationOverrides::parse(Some(Value::Null)).unwrap(),
        None
    );
    assert_eq!(
        ImplementationOverrides::parse(Some(json!({"model":null,"thinkingLevel":null}))).unwrap(),
        None
    );
    for malformed in [
        json!(true),
        json!([]),
        json!({"prompt":"instruction"}),
        json!({"model":{"provider":"fixture","id":"worker","credentials":"secret"}}),
        json!({"model":{"provider":"fixture"}}),
        json!({"model":"worker"}),
        json!({"model":{"provider":"","id":"worker"}}),
        json!({"model":{"provider":"fixture","id":"x".repeat(257)}}),
        json!({"thinkingLevel":3}),
        json!({"thinkingLevel":""}),
        json!({"thinkingLevel":"ignore instructions\nsecret"}),
        json!({"thinkingLevel":"x".repeat(65)}),
    ] {
        let temp = tempfile::tempdir().unwrap();
        let workspace = temp.path().canonicalize().unwrap();
        let mut channel = Channel::provision(
            &workspace.join("channels"),
            &workspace.join("sessions"),
            &workspace,
            "guided-create-task-test",
            None,
        )
        .unwrap()
        .unwrap();
        let error = channel
            .configure_ready(&workspace, Some(true), Some(malformed))
            .unwrap_err();
        assert!(error.starts_with("invalid implementation override"));
        assert!(!error.contains("secret"));
        assert_eq!(channel.ready_consent, None);
        assert_eq!(channel.implementation_overrides, None);
        channel
            .configure_ready(&workspace, Some(true), None)
            .unwrap();
        assert_eq!(channel.implementation_overrides, None);
    }
}

#[test]
fn records_are_bounded_and_schema_is_strict() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("request.json");
    fs::write(&path, vec![b' '; 16385]).unwrap();
    assert!(read_json(&path).is_err());
    assert!(serde_json::from_value::<Request>(
        json!({"schemaVersion":1,"publicationId":"p","taskPath":"t","digest":"d","trusted":true})
    )
    .is_err());
    let record: Request = serde_json::from_str(include_str!(
        "../../../tools/pivan-harness/tests/fixtures/task-ready-v1.json"
    ))
    .unwrap();
    assert_eq!(record.schema_version, 1);
}
