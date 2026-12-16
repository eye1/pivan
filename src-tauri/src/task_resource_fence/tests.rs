use super::*;

fn admit_after_release(root: &Path) -> AdmissionLease {
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    loop {
        match admit(root) {
            Ok(lease) => return lease,
            Err(error) if std::time::Instant::now() >= deadline => panic!("{error}"),
            Err(_) => std::thread::sleep(Duration::from_millis(10)),
        }
    }
}

fn released(file: &File) -> bool {
    matches!(
        writer_lock::exclusive(file, Resource::WorkspaceAdmission, Duration::from_secs(2)),
        Ok(writer_lock::Admission::Held(()))
    )
}

#[test]
fn retention_transport_is_bounded_and_refuses_corrupt_or_redirected_state() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    let lease = admit(root.path()).unwrap();
    let value = serde_json::json!({"schemaVersion": 1, "runId": "fixture", "outcome": "timeout"});
    lease.record_retention_transport(&value).unwrap();
    let path = root
        .path()
        .join("scratch.noindex/.pivan-maintenance/retention-native-v1.json");
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&std::fs::read(&path).unwrap()).unwrap(),
        value
    );
    std::fs::write(&path, "{corrupt").unwrap();
    assert!(lease.record_retention_transport(&value).is_err());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "{corrupt");
    std::fs::remove_file(&path).unwrap();
    let outside = root.path().join("sentinel");
    std::fs::write(&outside, "preserve").unwrap();
    symlink(&outside, &path).unwrap();
    assert!(lease.record_retention_transport(&value).is_err());
    assert_eq!(std::fs::read_to_string(outside).unwrap(), "preserve");
    assert!(lease
        .record_retention_transport(&serde_json::json!({"huge": "x".repeat(8193)}))
        .is_err());
}

#[test]
fn shared_admission_blocks_exclusive_cleanup_without_allocating_files() {
    let root = tempfile::tempdir().unwrap();
    let lease = admit(root.path()).unwrap();
    let other = admit(root.path()).unwrap();
    let file = File::open(root.path()).unwrap();
    assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
    assert_ne!(
        unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    drop(lease);
    drop(other);
    assert!(released(&file));
    assert!(admit(root.path()).is_err());
}

#[test]
fn pi_group_receipt_survives_session_lease_for_orphan_detection() {
    use std::os::unix::process::CommandExt;
    let root = tempfile::tempdir().unwrap();
    let lease = admit(root.path()).unwrap();
    let mut child = std::process::Command::new("/bin/sleep")
        .arg("0.05")
        .process_group(0)
        .spawn()
        .unwrap();
    assert_eq!(
        unsafe { libc::getpgid(i32::try_from(child.id()).unwrap()) },
        i32::try_from(child.id()).unwrap()
    );
    lease.record_process_group(child.id()).unwrap();
    drop(lease);
    child.wait().unwrap();
    let entries = std::fs::read_dir(root.path().join("scratch.noindex/.pivan-maintenance"))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(entries.len(), 1);
    let value: serde_json::Value =
        serde_json::from_slice(&std::fs::read(entries[0].path()).unwrap()).unwrap();
    assert_eq!(value["processGroup"], child.id());
    assert_eq!(
        value["workspaceIdentity"][1],
        root.path().metadata().unwrap().ino()
    );
}

#[test]
fn generation_write_rejects_symlinked_state() {
    let root = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(elsewhere.path(), root.path().join("scratch.noindex")).unwrap();
    assert!(admit(root.path())
        .unwrap()
        .invalidate(root.path(), None)
        .is_err());
    assert!(!elsewhere.path().join(".pivan-maintenance").exists());
}

#[test]
fn generation_records_are_outside_task_scratch() {
    let root = tempfile::tempdir().unwrap();
    let task = root.path().join("epics/E0005-demo/T0001-demo");
    let lease = admit(root.path()).unwrap();
    lease.invalidate(root.path(), Some(&task)).unwrap();
    let path = root
        .path()
        .join("scratch.noindex/.pivan-maintenance/E0005-T0001-generation.json");
    let first = std::fs::read(&path).unwrap();
    lease.invalidate(root.path(), Some(&task)).unwrap();
    assert_ne!(first, std::fs::read(path).unwrap());
    assert!(!root.path().join("scratch.noindex/E0005/T0001").exists());
}

const HELPER_CLEANUP: &str = "import sys; sys.path.insert(0, sys.argv[1]); from task_resource_fence import admission\nwith admission(sys.argv[2], exclusive=True):\n print('held', flush=True); sys.stdin.readline()";
const HELPER_PROBE: &str = "import sys; sys.path.insert(0, sys.argv[1]); from task_resource_fence import AdmissionBusy, admission\nwith admission(sys.argv[2]):\n pass\ntry:\n with admission(sys.argv[2], exclusive=True):\n  print('exclusive')\nexcept AdmissionBusy:\n print('busy')";

fn helper_probe(root: &Path) -> String {
    let agent = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent");
    let output = std::process::Command::new("python3")
        .args(["-I", "-c", HELPER_PROBE])
        .arg(agent)
        .arg(root)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().to_string()
}

#[test]
fn native_admission_and_helper_cleanup_exclude_each_other_across_processes() {
    use crate::test_support::HelperHolder;
    let root = tempfile::tempdir().unwrap();
    let lease = admit(root.path()).unwrap();
    assert_eq!(helper_probe(root.path()), "busy");
    drop(lease);
    assert!(released(&File::open(root.path()).unwrap()));
    assert_eq!(helper_probe(root.path()), "exclusive");

    let cleanup = HelperHolder::spawn(HELPER_CLEANUP, &[root.path()]);
    let refused = admit(root.path()).err().unwrap();
    assert!(refused.contains("reclaiming task resources"), "{refused}");
    cleanup.release();
    drop(admit_after_release(root.path()));

    let crashed = HelperHolder::spawn(HELPER_CLEANUP, &[root.path()]);
    assert!(admit(root.path()).is_err());
    crashed.crash();
    drop(admit_after_release(root.path()));
    assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
}

#[test]
fn replaced_workspace_is_refused_after_admission() {
    let parent = tempfile::tempdir().unwrap();
    let root = parent.path().join("workspace");
    std::fs::create_dir(&root).unwrap();
    let lease = admit(&root).unwrap();
    std::fs::rename(&root, parent.path().join("moved")).unwrap();
    std::fs::create_dir(&root).unwrap();
    drop(lease);
    let moved = File::open(parent.path().join("moved")).unwrap();
    assert!(
        released(&moved),
        "a dropped admission must release the original inode"
    );
    drop(admit_after_release(&root));
}
