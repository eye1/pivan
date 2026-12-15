use super::*;
use crate::task_created::now;
use serde_json::{json, Value};
use std::time::UNIX_EPOCH;

struct Fixture {
    root: tempfile::TempDir,
    workspace: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        Self { root, workspace }
    }

    fn provision(&self, rpc_id: &str, resume: Option<&Path>) -> Option<Channel> {
        Channel::provision(
            &self.root.path().join("channels"),
            &self.root.path().join("sessions"),
            &self.workspace,
            rpc_id,
            resume.map(|path| path.to_str().unwrap()),
        )
        .unwrap()
    }

    fn configure(&self, enabled: bool) -> Channel {
        let mut channel = self.provision("guided-create-task-creator", None).unwrap();
        channel
            .configure_ready(
                &self.workspace,
                Some(enabled),
                Some(json!({"thinkingLevel":"high"})),
            )
            .unwrap();
        channel
    }

    fn reopen(&self, session: &Path) -> Channel {
        self.provision("sidebar-resume", Some(session)).unwrap()
    }
}

#[test]
fn stored_opt_out_overrides_a_channel_enable_hint() {
    let fixture = Fixture::new();
    let channel = fixture.configure(false);
    let session = channel.session_path.clone();
    fs::write(
        channel.directory.join("ready-capability.json"),
        br#"{"taskReady":1,"enabled":true}"#,
    )
    .unwrap();
    drop(channel);
    let resumed = fixture.reopen(&session);
    assert_eq!(resumed.ready_consent, Consent::Captured(false, None));
    assert!(!resumed.expects_autostart());
}

#[test]
fn malformed_or_mismatched_store_records_cannot_authorize_resume() {
    let fixture = Fixture::new();
    let channel = fixture.configure(true);
    let session = channel.session_path.clone();
    let record_path = path(&channel.directory).unwrap();
    let original: Value = serde_json::from_slice(&fs::read(&record_path).unwrap()).unwrap();
    drop(channel);
    for (field, replacement) in [
        ("/context/origin", json!("other-origin")),
        ("/context/sessionPath", json!("/other/session.jsonl")),
        ("/context/workspaceRoot", json!("/other/workspace")),
        ("/context/createdAt", json!(0)),
        ("/directoryIdentity/inode", json!(0)),
        ("/version", json!(2)),
        (
            "/implementationOverrides/thinkingLevel",
            json!("invalid value"),
        ),
        ("", json!("not a record")),
    ] {
        let mut record = original.clone();
        *record.pointer_mut(field).unwrap() = replacement;
        fs::write(&record_path, serde_json::to_vec(&record).unwrap()).unwrap();
        let mut resumed = fixture.reopen(&session);
        let diagnostic_hint = (field == "/implementationOverrides/thinkingLevel").then_some(true);
        assert_eq!(
            resumed.ready_consent,
            Consent::Unavailable(diagnostic_hint),
            "{field}"
        );
        assert!(resumed
            .configure_ready(&fixture.workspace, Some(true), None)
            .is_err());
    }
}

#[test]
fn channel_files_and_links_cannot_substitute_for_the_native_record() {
    let fixture = Fixture::new();
    let channel = fixture.configure(true);
    let session = channel.session_path.clone();
    let record_path = path(&channel.directory).unwrap();
    let local_copy = channel.directory.join("launch-consent.json");
    fs::rename(&record_path, &local_copy).unwrap();
    drop(channel);
    let unavailable = || {
        assert_eq!(
            fixture.reopen(&session).ready_consent,
            Consent::Unavailable(None)
        )
    };
    unavailable();
    std::os::unix::fs::symlink(&local_copy, &record_path).unwrap();
    unavailable();
    fs::remove_file(&record_path).unwrap();
    fs::hard_link(&local_copy, &record_path).unwrap();
    unavailable();
}

#[test]
fn replacing_the_origin_directory_drops_stale_consent() {
    let fixture = Fixture::new();
    let channel = fixture.configure(true);
    let session = channel.session_path.clone();
    let directory = channel.directory.clone();
    let record_path = path(&directory).unwrap();
    drop(channel);
    let original = fixture.root.path().join("original");
    fs::rename(&directory, &original).unwrap();
    fs::create_dir(&directory).unwrap();
    for file in ["context.json", "ready-capability.json"] {
        fs::copy(original.join(file), directory.join(file)).unwrap();
    }
    assert_eq!(
        fixture.reopen(&session).ready_consent,
        Consent::Unavailable(None)
    );
    assert!(!record_path.exists());
}

#[test]
fn expired_consent_is_removed_with_its_channel() {
    let fixture = Fixture::new();
    let mut channel = fixture
        .provision("guided-create-task-creator", None)
        .unwrap();
    channel.context.created_at = now() - super::super::RETENTION_SECONDS - 60;
    fs::write(
        channel.directory.join("context.json"),
        serde_json::to_vec(&channel.context).unwrap(),
    )
    .unwrap();
    channel
        .configure_ready(&fixture.workspace, Some(true), None)
        .unwrap();
    let directory = channel.directory.clone();
    let session = channel.session_path.clone();
    drop(channel);
    fs::File::open(&directory)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(UNIX_EPOCH))
        .unwrap();
    assert!(fixture
        .provision("sidebar-resume", Some(&session))
        .is_none());
    assert!(!directory.exists());
    assert!(!path(&directory).unwrap().exists());
}

#[test]
fn identity_change_does_not_transfer_or_restore_revoked_consent() {
    let fixture = Fixture::new();
    let mut channel = fixture.configure(true);
    let session = channel.session_path.clone();
    let other = session.with_file_name("fork.jsonl");
    assert!(fixture.provision("sidebar-resume", Some(&other)).is_none());
    let new = fixture.provision("guided-create-task-new", None).unwrap();
    assert_eq!(new.ready_consent, Consent::Fresh);
    channel.invalidate().unwrap();
    assert!(!path(&channel.directory).unwrap().exists());
    drop(channel);
    assert_eq!(
        fixture.reopen(&session).ready_consent,
        Consent::Unavailable(None)
    );
}
