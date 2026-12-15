use super::*;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};

const HOLDER: &str = "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from git_mutation_lock import git_mutation\nwith git_mutation(Path(sys.argv[2]), anchor=Path(sys.argv[3])):\n print('held', flush=True); sys.stdin.readline()";
const PROBE: &str = "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from git_mutation_lock import GitMutationBusy, git_mutation\ntry:\n with git_mutation(Path(sys.argv[2]), anchor=Path(sys.argv[3])):\n  print('held')\nexcept GitMutationBusy as error:\n print(error.resource)";

struct Holder(Child);

impl Drop for Holder {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn fixture() -> (tempfile::TempDir, std::path::PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let common = root.path().join(".git");
    fs::create_dir(&common).unwrap();
    (root, common)
}

fn agent() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent")
}

fn python(script: &str, common: &Path, anchor: &Path) -> Command {
    let mut command = Command::new("python3");
    command
        .args(["-c", script])
        .arg(agent())
        .arg(common)
        .arg(anchor);
    command
}

fn python_holder(common: &Path, anchor: &Path) -> Holder {
    let mut child = python(HOLDER, common, anchor)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut ready = String::new();
    BufReader::new(child.stdout.as_mut().unwrap())
        .read_line(&mut ready)
        .unwrap();
    assert_eq!(ready.trim(), "held");
    Holder(child)
}

fn probe(common: &Path, anchor: &Path) -> String {
    let output = python(PROBE, common, anchor).output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().to_string()
}

fn busy(admission: Admission<MutationGuard>) -> Option<Resource> {
    match admission {
        Admission::Held(_) => None,
        Admission::Busy(resource) => Some(resource),
    }
}

#[test]
fn guard_excludes_in_process_and_releases_on_drop() {
    let (root, common) = fixture();
    let Admission::Held(guard) = git_mutation(&common, root.path(), REFUSE).unwrap() else {
        panic!("uncontended acquisition must hold");
    };
    assert_eq!(
        busy(git_mutation(&common, root.path(), REFUSE).unwrap()),
        Some(Resource::GitMutation)
    );
    drop(guard);
    assert!(busy(git_mutation(&common, root.path(), REFUSE).unwrap()).is_none());
    let lock = fs::symlink_metadata(common.join(LOCK_NAME)).unwrap();
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(lock.permissions().mode() & 0o777, 0o600);
}

#[test]
fn bounded_wait_admits_after_release_and_refusal_does_not_wait() {
    let (root, common) = fixture();
    let Admission::Held(guard) = git_mutation(&common, root.path(), REFUSE).unwrap() else {
        panic!("uncontended acquisition must hold");
    };
    let (sender, receiver) = std::sync::mpsc::channel();
    let waiter = {
        let common = common.clone();
        let anchor = root.path().to_path_buf();
        std::thread::spawn(move || {
            sender.send(()).unwrap();
            busy(git_mutation(&common, &anchor, Duration::from_secs(60)).unwrap())
        })
    };
    receiver.recv().unwrap();
    let started = Instant::now();
    assert_eq!(
        busy(git_mutation(&common, root.path(), REFUSE).unwrap()),
        Some(Resource::GitMutation)
    );
    assert!(started.elapsed() < Duration::from_secs(30));
    drop(guard);
    assert_eq!(waiter.join().unwrap(), None);
}

#[test]
fn native_owner_reports_typed_busy_and_existing_messages() {
    let guard = GIT_SYNC_LOCK.lock().unwrap();
    let admission = native_owner(REFUSE).unwrap();
    assert!(matches!(admission, Admission::Busy(Resource::NativeOwner)));
    assert_eq!(
        admission.held().err().unwrap(),
        "Native Git busy; retry after the current operation finishes"
    );
    drop(guard);
    assert!(native_owner(REFUSE).unwrap().held().is_ok());
    let (root, common) = fixture();
    let _held = git_mutation(&common, root.path(), REFUSE).unwrap();
    assert_eq!(
        git_mutation(&common, root.path(), REFUSE)
            .unwrap()
            .held()
            .err()
            .unwrap(),
        "Task creation owns Git mutation; retry after it finishes"
    );
}

#[test]
fn unsafe_or_replaced_lock_files_refuse_without_repair() {
    use std::os::unix::fs::PermissionsExt;
    for case in ["symlink", "hardlink", "public", "fifo", "directory"] {
        let (root, common) = fixture();
        let lock = common.join(LOCK_NAME);
        let other = root.path().join("other");
        fs::write(&other, b"other").unwrap();
        match case {
            "symlink" => std::os::unix::fs::symlink(&other, &lock).unwrap(),
            "hardlink" => fs::hard_link(&other, &lock).unwrap(),
            "public" => {
                fs::write(&lock, b"").unwrap();
                fs::set_permissions(&lock, fs::Permissions::from_mode(0o666)).unwrap();
            }
            "fifo" => {
                let name = std::ffi::CString::new(lock.to_str().unwrap()).unwrap();
                assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
            }
            _ => fs::create_dir(&lock).unwrap(),
        }
        let before = fs::symlink_metadata(&lock).unwrap();
        assert!(
            git_mutation(&common, root.path(), REFUSE).is_err(),
            "{case}"
        );
        let after = fs::symlink_metadata(&lock).unwrap();
        assert_eq!(identity(&before), identity(&after), "{case}");
        assert_eq!(fs::read(&other).unwrap(), b"other", "{case}");
    }
}

#[test]
fn python_holder_blocks_rust_and_rust_holder_blocks_python() {
    let (root, common) = fixture();
    let holder = python_holder(&common, root.path());
    assert_eq!(
        busy(git_mutation(&common, root.path(), REFUSE).unwrap()),
        Some(Resource::GitMutation)
    );
    let mut holder = holder;
    holder.0.stdin.take().unwrap().write_all(b"\n").unwrap();
    assert!(holder.0.wait().unwrap().success());
    let Admission::Held(guard) = git_mutation(&common, root.path(), REFUSE).unwrap() else {
        panic!("released Python holder must admit Rust");
    };
    assert_eq!(probe(&common, root.path()), "git-mutation");
    drop(guard);
    assert_eq!(probe(&common, root.path()), "held");
}

#[test]
fn killed_python_holder_releases_without_unlinking() {
    let (root, common) = fixture();
    let mut holder = python_holder(&common, root.path());
    let lock = fs::symlink_metadata(common.join(LOCK_NAME)).unwrap();
    assert_eq!(
        busy(git_mutation(&common, root.path(), REFUSE).unwrap()),
        Some(Resource::GitMutation)
    );
    holder.0.kill().unwrap();
    holder.0.wait().unwrap();
    assert!(busy(git_mutation(&common, root.path(), REFUSE).unwrap()).is_none());
    let after = fs::symlink_metadata(common.join(LOCK_NAME)).unwrap();
    assert_eq!(identity(&lock), identity(&after));
}

#[test]
fn native_owner_is_app_wide_across_git_common_directories() {
    let (first_root, first) = fixture();
    let (second_root, second) = fixture();
    let owner = native_owner(REFUSE).unwrap().held().unwrap();
    assert!(matches!(
        native_owner(REFUSE).unwrap(),
        Admission::Busy(Resource::NativeOwner)
    ));
    let first_guard = git_mutation(&first, first_root.path(), REFUSE)
        .unwrap()
        .held()
        .unwrap();
    let second_guard = git_mutation(&second, second_root.path(), REFUSE)
        .unwrap()
        .held()
        .unwrap();
    drop((first_guard, second_guard, owner));
}
