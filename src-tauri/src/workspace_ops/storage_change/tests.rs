use super::*;
use crate::test_support::HelperHolder;

const HELPER_SCAN: &str = "import fcntl, os, sys\nfd = os.open(sys.argv[2], os.O_RDONLY | os.O_DIRECTORY)\nfcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)\nprint('held', flush=True); sys.stdin.readline()";
const HELPER_CHANGE: &str = "import sys; from pathlib import Path; from types import SimpleNamespace; sys.path.insert(0, sys.argv[1]); from storage_lease import storage_change\nroot = Path(sys.argv[2])\nlocation = SimpleNamespace(category_root=root.parent, measured_root=root, container=root)\nwith storage_change(location, root / 'target'):\n print('held', flush=True); sys.stdin.readline()";

fn fixture() -> (tempfile::TempDir, std::path::PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let measured = root.path().canonicalize().unwrap().join("measured");
    std::fs::create_dir(&measured).unwrap();
    std::fs::write(measured.join("target"), "keep").unwrap();
    (root, measured)
}

fn begin_after_release(root: &Path, target: &Path) -> File {
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    loop {
        match begin_storage_change(root, target) {
            Ok(lease) => return lease,
            Err(error) if std::time::Instant::now() >= deadline => panic!("{error}"),
            Err(_) => std::thread::sleep(Duration::from_millis(10)),
        }
    }
}

#[test]
fn helper_reader_blocks_native_change_without_stamp_until_released_or_crashed() {
    let (_root, measured) = fixture();
    let target = measured.join("target");
    let stamp = measured.metadata().unwrap().modified().unwrap();
    let reader = HelperHolder::spawn(HELPER_SCAN, &[&measured]);
    let refused = begin_storage_change(&measured, &target).err().unwrap();
    assert!(
        refused.contains("before effects") && refused.contains("busy"),
        "{refused}"
    );
    assert_eq!(measured.metadata().unwrap().modified().unwrap(), stamp);
    assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep");
    reader.release();
    drop(begin_after_release(&measured, &target));
    assert!(measured.metadata().unwrap().modified().unwrap() > stamp);

    let crashed = HelperHolder::spawn(HELPER_SCAN, &[&measured]);
    assert!(begin_storage_change(&measured, &target).is_err());
    crashed.crash();
    drop(begin_after_release(&measured, &target));
}

#[test]
fn storage_change_waits_for_a_short_holder_and_advances_its_stamp() {
    let (_root, measured) = fixture();
    let target = measured.join("target");
    let first = begin_storage_change(&measured, &target).unwrap();
    let (release, ready) = std::sync::mpsc::channel();
    let previous = SystemTime::now() + Duration::from_secs(60);
    let holder = std::thread::spawn(move || {
        ready.recv().unwrap();
        std::thread::sleep(Duration::from_millis(25));
        first.set_modified(previous).unwrap();
    });
    release.send(()).unwrap();
    let second = begin_storage_change(&measured, &target);
    holder.join().unwrap();
    assert!(second.unwrap().metadata().unwrap().modified().unwrap() > previous);
}

#[test]
fn helper_and_native_storage_changes_exclude_each_other() {
    let (_root, measured) = fixture();
    let target = measured.join("target");
    let helper = HelperHolder::spawn(HELPER_CHANGE, &[&measured]);
    let stamp = measured.metadata().unwrap().modified().unwrap();
    assert!(begin_storage_change(&measured, &target)
        .err()
        .unwrap()
        .contains("busy"));
    assert_eq!(measured.metadata().unwrap().modified().unwrap(), stamp);
    helper.release();
    let native = begin_after_release(&measured, &target);
    assert_eq!(helper_change(&measured), "busy");
    drop(native);
    let scan = File::open(&measured).unwrap();
    writer_lock::shared(&scan, Resource::ScanSample, Duration::from_secs(2))
        .unwrap()
        .held()
        .unwrap();
    let stamp = measured.metadata().unwrap().modified().unwrap();
    assert_eq!(helper_change(&measured), "busy");
    assert_eq!(measured.metadata().unwrap().modified().unwrap(), stamp);
    drop(scan);
    assert_eq!(helper_change(&measured), "held");
}

fn helper_change(measured: &Path) -> String {
    let agent = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent");
    let probe = std::process::Command::new("python3")
        .args(["-I", "-c", "import sys; from pathlib import Path; from types import SimpleNamespace; sys.path.insert(0, sys.argv[1]); from storage_lease import LeaseBusy, storage_change\nroot = Path(sys.argv[2])\ntry:\n with storage_change(SimpleNamespace(category_root=root.parent, measured_root=root, container=root), root / 'target'):\n  print('held')\nexcept LeaseBusy:\n print('busy')"])
        .arg(agent)
        .arg(measured)
        .output()
        .unwrap();
    assert!(
        probe.status.success(),
        "{}",
        String::from_utf8_lossy(&probe.stderr)
    );
    String::from_utf8(probe.stdout).unwrap().trim().to_string()
}

#[test]
fn shared_ancestor_refuses_under_exclusive_holder_but_admits_readers() {
    let (_root, measured) = fixture();
    let reader = File::open(&measured).unwrap();
    writer_lock::shared(&reader, Resource::ScanSample, Duration::ZERO)
        .unwrap()
        .held()
        .unwrap();
    drop(shared_container(&measured).unwrap());
    drop(reader);
    let holder = File::open(&measured).unwrap();
    writer_lock::exclusive(&holder, Resource::StorageRoot, Duration::from_secs(2))
        .unwrap()
        .held()
        .unwrap();
    assert_eq!(
        shared_container(&measured).err().unwrap(),
        "Storage deletion ancestor busy before effects"
    );
}
