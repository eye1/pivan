use super::*;
use crate::task_resource_fence::admit;
use std::os::unix::process::CommandExt;

struct Fixture {
    lease: AdmissionLease,
    root: tempfile::TempDir,
    child: std::process::Child,
}
impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let task = root.path().join("epics/E9999-fixture/T0001-fixture");
        std::fs::create_dir_all(&task).unwrap();
        let child = std::process::Command::new("/bin/sleep")
            .arg("60")
            .process_group(0)
            .spawn()
            .unwrap();
        let lease = admit(root.path()).unwrap();
        lease.record_process_group(child.id()).unwrap();
        lease
            .configure_session(
                root.path(),
                Some(&task),
                child.id(),
                &root.path().join("models.json"),
            )
            .unwrap();
        Self { lease, root, child }
    }
    fn exclusive(&self) -> bool {
        let file = File::open(self.root.path()).unwrap();
        unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) == 0 }
    }
    fn respond(&self, probe: &str, streaming: bool) -> Option<String> {
        let probe: Value = serde_json::from_str(probe).unwrap();
        self.lease.session_observe(&json!({"type":"response", "command":"get_state", "id":probe["id"],
            "success":true, "data":{"isStreaming":streaming, "isCompacting":false, "pendingMessageCount":0}})).unwrap()
    }
    fn idle(&self) {
        let probe = self.lease.session_probe().unwrap();
        self.respond(&probe, false);
        assert!(self.exclusive());
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn idle_barrier_releases_but_new_work_reacquires_before_dispatch() {
    let f = Fixture::new();
    assert!(!f.exclusive());
    f.idle();
    let command: Value = serde_json::from_str(
        &f.lease
            .session_command(r#"{"type":"prompt","message":"read"}"#)
            .unwrap(),
    )
    .unwrap();
    assert!(!f.exclusive());
    assert!(f
        .lease
        .session_observe(&json!({"type":"agent_settled"}))
        .unwrap()
        .is_none());
    let probe = f
        .lease
        .session_observe(
            &json!({"type":"response","command":"prompt","id":command["id"],"success":true}),
        )
        .unwrap()
        .unwrap();
    f.respond(&probe, false);
    assert!(f.exclusive());
    let exclusive = File::open(f.root.path()).unwrap();
    assert_eq!(
        unsafe { libc::flock(exclusive.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    assert!(f
        .lease
        .session_command(r#"{"type":"prompt","message":"late acquisition"}"#)
        .unwrap_err()
        .contains("maintenance"));
}

#[test]
fn stale_idle_and_early_settlement_cannot_release_newer_command() {
    let f = Fixture::new();
    let old_probe = f.lease.session_probe().unwrap();
    let command: Value = serde_json::from_str(
        &f.lease
            .session_command(r#"{"type":"prompt","message":"new work"}"#)
            .unwrap(),
    )
    .unwrap();
    f.respond(&old_probe, false);
    assert!(!f.exclusive());
    assert!(f
        .lease
        .session_observe(&json!({"type":"agent_settled"}))
        .unwrap()
        .is_none());
    let probe = f
        .lease
        .session_observe(
            &json!({"type":"response","command":"prompt","id":command["id"],"success":true}),
        )
        .unwrap()
        .unwrap();
    f.respond(&probe, true);
    assert!(!f.exclusive());
    let probe = f
        .lease
        .session_observe(&json!({"type":"agent_settled"}))
        .unwrap()
        .unwrap();
    f.respond(&probe, false);
    assert!(f.exclusive());
}

#[test]
fn arbitrary_tool_or_rpc_retains_lifetime_admission_even_after_settlement() {
    for rpc in [false, true] {
        let f = Fixture::new();
        f.idle();
        if rpc {
            f.lease
                .session_command(r#"{"type":"bash","command":"background"}"#)
                .unwrap();
        } else {
            f.lease
                .session_command(r#"{"type":"prompt","message":"work"}"#)
                .unwrap();
            f.lease
                .session_observe(&json!({"type":"tool_execution_start","toolName":"bash"}))
                .unwrap();
        }
        assert!(f
            .lease
            .session_observe(&json!({"type":"agent_settled"}))
            .unwrap()
            .is_none());
        assert!(!f.exclusive());
    }
}

#[test]
fn custom_runtime_configuration_revokes_scoped_idle_before_next_command() {
    let f = Fixture::new();
    f.idle();
    std::fs::write(f.root.path().join("models.json"), "{}").unwrap();
    f.lease
        .session_command(r#"{"type":"get_available_models"}"#)
        .unwrap();
    assert!(!f.exclusive());
    assert!(f.lease.session_probe().is_none());
}

#[test]
fn reassignment_excludes_late_context_publication_and_preserves_previous_binding() {
    let f = Fixture::new();
    f.idle();
    let other = f.root.path().join("epics/E9999-fixture/T0002-other");
    std::fs::create_dir_all(&other).unwrap();
    let exclusive = File::open(f.root.path()).unwrap();
    assert_eq!(
        unsafe { libc::flock(exclusive.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    assert!(f.lease.session_task(f.root.path(), Some(&other)).is_err());
    drop(exclusive);
    f.lease.session_task(f.root.path(), Some(&other)).unwrap();
    assert!(!f.exclusive());
    f.idle();
    let state = f.lease.session.borrow();
    let state = state.as_ref().unwrap();
    assert_eq!(state.tasks.len(), 2);
    let receipt: Value = serde_json::from_slice(
        &std::fs::read(
            f.root
                .path()
                .join("tmp/.pivan-maintenance")
                .join(&state.receipt),
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(receipt["schemaVersion"], 2);
    assert_eq!(receipt["idle"], true);
    assert_eq!(receipt["tasks"].as_array().unwrap().len(), 2);
}

#[test]
fn native_receipt_allows_unrelated_git_removal_and_excludes_late_native_dispatch() {
    use std::io::{BufRead, BufReader};
    use std::process::{Child, Command, Stdio};
    use std::time::Duration;
    struct OwnedHarness(Child);
    impl Drop for OwnedHarness {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut f = Fixture::new();
    f.idle();
    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("tools/pivan-harness/tests/fixtures/native_retention_smoke.py");
    let mut harness = OwnedHarness(
        Command::new("python3")
            .arg(script)
            .arg(f.root.path())
            .arg(f.child.id().to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap(),
    );
    let output = harness.0.stdout.take().unwrap();
    let (send, receive) = std::sync::mpsc::channel();
    let reader = std::thread::spawn(move || {
        for line in BufReader::new(output).lines() {
            if send.send(line.unwrap()).is_err() {
                break;
            }
        }
    });
    assert_eq!(
        receive.recv_timeout(Duration::from_secs(30)).unwrap(),
        "effects"
    );
    // Python is now inside real Git removal while holding workspace EX. This
    // native participant must refuse dispatch, not merely fail a later probe.
    assert!(f
        .lease
        .session_command(r#"{"type":"prompt","message":"late"}"#)
        .unwrap_err()
        .contains("maintenance"));
    assert!(f.child.try_wait().unwrap().is_none());
    writeln!(harness.0.stdin.as_mut().unwrap(), "continue").unwrap();
    let result: Value =
        serde_json::from_str(&receive.recv_timeout(Duration::from_secs(30)).unwrap()).unwrap();
    assert_eq!(result["deleted"], 1);
    assert_eq!(result["nativeReceiptConsumed"], true);
    assert_eq!(result["holderAlive"], true);
    assert_eq!(result["refsPreserved"], true);
    assert_eq!(result["trackedEvidencePreserved"], true);
    assert!(harness.0.wait().unwrap().success());
    reader.join().unwrap();
    assert!(f.child.try_wait().unwrap().is_none());
    f.lease
        .session_command(r#"{"type":"prompt","message":"after removal"}"#)
        .unwrap();
    assert!(!f.exclusive());
}
