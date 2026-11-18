use super::*;
use crate::task_start::Channel;
use serde_json::json;
use std::{
    process::Stdio,
    sync::{Arc, Barrier},
};

struct Fixture {
    tmp: tempfile::TempDir,
    root: PathBuf,
    runtime: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let workspace = tmp.path().canonicalize().unwrap();
        let runtime = workspace.join("runtime");
        fs::create_dir(&runtime).unwrap();
        write(
            &runtime.join("task-start-protocol.json"),
            &json!({"taskStart":1}),
        )
        .unwrap();
        Self {
            root: workspace.join("channels"),
            tmp,
            runtime,
        }
    }
    fn channel(&self, rpc: &str) -> Result<Channel, String> {
        Channel::provision(
            &self.root,
            &self.tmp.path().canonicalize().unwrap(),
            rpc,
            None,
            None,
            &self.runtime,
        )
        .map(|c| c.unwrap())
    }
}

fn confirmed_fixture(channel: &mut Channel) {
    let id = "a".repeat(64);
    let request = Request {
        task_start: 1,
        id: id.clone(),
        operator_message_id: "b".repeat(64),
        target: "/private/disposable/target".into(),
        target_identity: "fixture".into(),
        action: "start".into(),
        selection: None,
        snapshot: vec![],
    };
    write(
        &channel.directory.join(format!("request-{id}.json")),
        &request,
    )
    .unwrap();
    write(&channel.directory.join(format!("outcome-{id}.json")), &json!({"status":"started", "taskPath":request.target, "launchIdentity":["outgoing-rpc", "/private/disposable/session.jsonl"]})).unwrap();
    channel.attempts.insert(
        id,
        super::super::Attempt {
            request,
            status: "started".into(),
            launch_identity: Some((
                "outgoing-rpc".into(),
                "/private/disposable/session.jsonl".into(),
            )),
        },
    );
}

#[test]
fn confirmed_outgoing_worker_inherits_origin_lease_and_only_real_exit_allows_retirement() {
    let f = Fixture::new();
    let mut origin = f.channel("origin").unwrap();
    let original = origin.directory.clone();
    confirmed_fixture(&mut origin);
    let mut command = Command::new("/bin/cat");
    command.stdin(Stdio::piped()).stdout(Stdio::null());
    origin.lease.inherit(&mut command); // Same lease supplied to the native launch callback.
    let mut child = command.spawn().unwrap();
    drop(origin);
    let other = f.channel("other").unwrap();
    assert!(original.exists());
    assert!(original.join(CLOSED).exists());
    assert_eq!(inventory(&f.root).unwrap().protected, 2);
    child.kill().unwrap();
    child.wait().unwrap();
    drop(other);
    let _next = f.channel("after-outgoing-exit").unwrap();
    assert!(!original.exists());
    assert!(f
        .root
        .join(ARCHIVE)
        .join(original.file_name().unwrap())
        .exists());
}

#[test]
fn known_native_parent_is_normalized_but_store_and_channel_aliases_are_refused() {
    let f = Fixture::new();
    let parent_alias = f.tmp.path().canonicalize().unwrap().join("parent-alias");
    std::os::unix::fs::symlink(f.tmp.path().canonicalize().unwrap(), &parent_alias).unwrap();
    let channel = Channel::provision(
        &parent_alias.join("channels"),
        &f.tmp.path().canonicalize().unwrap(),
        "native",
        None,
        None,
        &f.runtime,
    )
    .unwrap()
    .unwrap();
    assert_eq!(channel.directory.parent(), Some(f.root.as_path()));
    let store_alias = f.tmp.path().canonicalize().unwrap().join("store-alias");
    std::os::unix::fs::symlink(&f.root, &store_alias).unwrap();
    assert!(Channel::provision(
        &store_alias,
        &f.tmp.path().canonicalize().unwrap(),
        "alias",
        None,
        None,
        &f.runtime
    )
    .is_err());
    assert!(channel.directory.exists());
}

#[test]
fn completed_history_is_not_a_lifetime_256_start_quota_and_archive_is_bounded() {
    let f = Fixture::new();
    for index in 0..=MAX_PROTECTED {
        let mut channel = f.channel(&format!("session-{index}")).unwrap();
        channel
            .operator_input("Private fixture text, never a PR asset")
            .unwrap();
        channel.worker_started();
        channel.settle(false).unwrap();
        if index % 2 == 0 {
            confirmed_fixture(&mut channel);
        }
        drop(channel);
    }
    let current = f.channel("current").unwrap();
    let inventory = inventory(&f.root).unwrap();
    assert_eq!(inventory.protected, 1);
    assert_eq!(inventory.eligible, 0);
    assert_eq!(inventory.archived, MAX_ARCHIVED);
    assert!(inventory.archive_bytes <= MAX_ARCHIVE_BYTES);
    assert!(current.directory.exists());
    let first = entries(&f.root.join(ARCHIVE)).unwrap().pop().unwrap();
    let context = read(&first.join("start-context.json")).unwrap();
    assert_ne!(context["rpc_session_id"], "current");
    assert_eq!(
        fs::metadata(&first).unwrap().permissions().mode() & 0o777,
        0o700
    );
}

#[test]
fn live_channels_and_unknown_legacy_records_protect_capacity_without_mutation() {
    let f = Fixture::new();
    let channels: Vec<_> = (0..MAX_PROTECTED)
        .map(|i| f.channel(&i.to_string()).unwrap())
        .collect();
    let before = fs::read(channels[0].directory.join("start-context.json")).unwrap();
    assert!(f
        .channel("refused")
        .err()
        .unwrap()
        .contains("256 protected"));
    assert_eq!(
        fs::read(channels[0].directory.join("start-context.json")).unwrap(),
        before
    );
    drop(channels);
    let channel = f.channel("after-close").unwrap();
    assert_eq!(inventory(&f.root).unwrap().archived, MAX_ARCHIVED);
    drop(channel);
    let legacy = f.root.join("session-legacy");
    fs::create_dir(&legacy).unwrap();
    fs::write(legacy.join("unknown"), "preserve me").unwrap();
    let current = f.channel("new").unwrap();
    assert_eq!(
        fs::read_to_string(legacy.join("unknown")).unwrap(),
        "preserve me"
    );
    assert_eq!(inventory(&f.root).unwrap().protected, 2);
    drop(current);
}

#[test]
fn worker_lease_survives_native_handle_loss_and_marker_cannot_prove_worker_exit() {
    let f = Fixture::new();
    let mut channel = f.channel("worker").unwrap();
    let original = channel.directory.clone();
    let mut command = Command::new("/bin/cat");
    command.stdin(Stdio::piped()).stdout(Stdio::null());
    channel.inherit(&mut command);
    let mut worker = command.spawn().unwrap();
    channel.worker_started();
    drop(channel); // Writes closed evidence, but the worker still owns the kernel lease.
    let other = f.channel("other").unwrap();
    assert!(original.exists());
    assert_eq!(inventory(&f.root).unwrap().protected, 2);
    worker.kill().unwrap();
    worker.wait().unwrap();
    drop(other);
    let _next = f.channel("after-real-exit").unwrap();
    assert!(!original.exists());
    assert!(f
        .root
        .join(ARCHIVE)
        .join(original.file_name().unwrap())
        .exists());
}

#[test]
fn pending_uncertain_committed_and_unacknowledged_completion_are_never_retired() {
    for status in [
        None,
        Some("claimed"),
        Some("launching"),
        Some("uncertain"),
        Some("started"),
    ] {
        let f = Fixture::new();
        let channel = f.channel("unresolved").unwrap();
        let path = channel.directory.clone();
        let id = "a".repeat(64);
        write(&path.join(format!("request-{id}.json")), &json!({
            "taskStart":1,"id":id,"operatorMessageId":"b".repeat(64),"target":"/private/fixture/task",
            "targetIdentity":"fixture","action":"start","snapshot":[]
        })).unwrap();
        if let Some(status) = status {
            write(
                &path.join(format!("outcome-{id}.json")),
                &json!({"status":status}),
            )
            .unwrap();
        }
        drop(channel);
        let _next = f.channel("next").unwrap();
        assert!(path.exists(), "{status:?}");
        assert!(!path.join(CLOSED).exists(), "{status:?}");
    }
    let f = Fixture::new();
    let mut channel = f.channel("completion").unwrap();
    channel.completion_enabled = true;
    channel.worker_started();
    let path = channel.directory.clone();
    write(&path.join("start-completion.json"), &channel.context).unwrap();
    drop(channel);
    let _next = f.channel("next").unwrap();
    assert!(path.exists());
    assert!(!path.join(CLOSED).exists());
}

#[test]
fn unsafe_inputs_and_interrupted_archives_preserve_bytes_and_refuse_cleanup() {
    let f = Fixture::new();
    let channel = f.channel("safe").unwrap();
    let path = channel.directory.clone();
    drop(channel);
    let outside = f.tmp.path().join("outside.json");
    fs::write(&outside, "protected outside bytes").unwrap();
    std::os::unix::fs::symlink(&outside, path.join("unexpected.json")).unwrap();
    let _next = f.channel("next").unwrap();
    assert!(path.exists());
    assert_eq!(
        fs::read_to_string(&outside).unwrap(),
        "protected outside bytes"
    );
    let alias = f.tmp.path().canonicalize().unwrap().join("alias");
    std::os::unix::fs::symlink(&f.root, &alias).unwrap();
    assert!(prepare(&alias).is_err());
    // A partial move/write is unknown, not age-based permission to discard it.
    let partial = f.root.join(ARCHIVE).join("session-interrupted");
    fs::create_dir(&partial).unwrap();
    fs::write(partial.join("retired.json"), "{partial").unwrap();
    assert!(f
        .channel("refused")
        .err()
        .unwrap()
        .contains("unknown archive"));
    assert_eq!(
        fs::read_to_string(partial.join("retired.json")).unwrap(),
        "{partial"
    );
}

#[test]
fn concurrent_provision_does_not_lose_evidence_or_overbook_capacity() {
    let f = Fixture::new();
    let barrier = Arc::new(Barrier::new(8));
    let threads: Vec<_> = (0..8)
        .map(|i| {
            let root = f.root.clone();
            let runtime = f.runtime.clone();
            let workspace = f.tmp.path().canonicalize().unwrap();
            let barrier = barrier.clone();
            std::thread::spawn(move || {
                barrier.wait();
                let channel =
                    Channel::provision(&root, &workspace, &i.to_string(), None, None, &runtime);
                barrier.wait();
                if let Ok(Some(channel)) = channel {
                    assert!(channel.directory.exists());
                    1
                } else {
                    0
                }
            })
        })
        .collect();
    let admitted: usize = threads.into_iter().map(|t| t.join().unwrap()).sum();
    assert!(admitted >= 1);
    assert_eq!(inventory(&f.root).unwrap().eligible, admitted);
    let _next = f.channel("after-contention").unwrap();
    assert_eq!(inventory(&f.root).unwrap().archived, admitted);
}

#[test]
fn native_terminal_count_byte_and_age_bounds_apply_only_to_closed_evidence() {
    let f = Fixture::new();
    let channel = f.channel("old").unwrap();
    let path = channel.directory.clone();
    drop(channel);
    let mut marker = read(&path.join(CLOSED)).unwrap();
    marker["retiredAt"] = json!(now().unwrap() - MAX_AGE_SECONDS - 1);
    write(&path.join(CLOSED), &marker).unwrap();
    let _current = f.channel("new").unwrap();
    assert_eq!(inventory(&f.root).unwrap().archived, 0);
    // Copy one genuinely closed, validated disposable channel into independent
    // archive directories. These are byte-budget fixtures, not historical starts.
    let mut template = f.channel("large-template").unwrap();
    for _ in 0..3 {
        template.operator_input(&"x".repeat(240000)).unwrap();
    }
    confirmed_fixture(&mut template);
    let source = template.directory.clone();
    drop(template);
    let original = eligible(&source).unwrap();
    let bytes = original.bytes;
    drop(original);
    let archive = f.root.join(ARCHIVE);
    let copies = (MAX_ARCHIVE_BYTES / bytes + 1) as usize;
    assert!(copies < MAX_ARCHIVED);
    for i in 0..copies {
        let destination = archive.join(format!("session-fixture-{i}"));
        fs::create_dir(&destination).unwrap();
        fs::set_permissions(&destination, fs::Permissions::from_mode(0o700)).unwrap();
        for file in entries(&source).unwrap() {
            let target = destination.join(file.file_name().unwrap());
            fs::copy(&file, &target).unwrap();
            fs::set_permissions(&target, fs::metadata(&file).unwrap().permissions()).unwrap();
        }
        let cloned = eligible(&destination).unwrap();
        assert_eq!(cloned.bytes, bytes);
        assert_eq!(
            fs::metadata(&destination).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert!(cloned
            .files
            .iter()
            .all(|p| fs::metadata(p).unwrap().permissions().mode() & 0o077 == 0));
    }
    let before = inventory(&f.root).unwrap();
    assert_eq!(before.archived, copies);
    assert_eq!(before.unknown_archived, 0);
    assert!(before.archive_bytes > MAX_ARCHIVE_BYTES);
    let _last = f.channel("last").unwrap();
    let summary = inventory(&f.root).unwrap();
    assert!(summary.archived < copies);
    assert!(
        summary.archived < MAX_ARCHIVED,
        "byte budget must bind before count budget"
    );
    assert!(summary.archive_bytes <= MAX_ARCHIVE_BYTES);
}
