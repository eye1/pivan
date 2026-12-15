use super::*;
use crate::writer_lock::{identity, kanban, Admission, Resource};
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::time::Duration;

#[test]
fn python_kanban_holder_blocks_record_until_crash() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let task = root.join("epics/E9999-fixture/T0001-fixture");
    fs::create_dir_all(&task).unwrap();
    let card = r#"{"schemaVersion":1,"scheduler":{}}"#;
    fs::write(task.join("kanban.json"), card).unwrap();
    fs::write(task.join("trace.md"), "").unwrap();
    let mut child = Command::new("python3")
        .args([
            "-c",
            r#"
import sys
sys.path.insert(0, sys.argv[1])
from git_mutation_lock import kanban_writer, COMMAND
with kanban_writer(sys.argv[2], wait=COMMAND):
    print('held', flush=True)
    sys.stdin.readline()
"#,
        ])
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent"))
        .arg(&task)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut ready = String::new();
    BufReader::new(child.stdout.take().unwrap())
        .read_line(&mut ready)
        .unwrap();
    assert_eq!(ready.trim(), "held");
    let dir = root.join(WORKSPACE_SCRATCH_DIR).join("E9999/T0001");
    let original = identity(&dir.metadata().unwrap());
    assert!(matches!(
        kanban(&dir, Duration::ZERO).unwrap(),
        Admission::Busy(Resource::Kanban(Duration::ZERO))
    ));
    assert_eq!(
        Target::open_in(&root, &task).err().unwrap(),
        "Kanban is busy (another writer holds it); no change was made. Inspect the card and retry."
    );
    assert_eq!(fs::read_to_string(task.join("kanban.json")).unwrap(), card);
    assert_eq!(fs::metadata(task.join("trace.md")).unwrap().len(), 0);
    child.kill().unwrap();
    child.wait().unwrap();
    let _target = Target::open_in(&root, &task).unwrap();
    assert_eq!(identity(&dir.metadata().unwrap()), original);
}

#[test]
fn kanban_rejects_redirects_and_accepts_a_bounded_wait() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let alias = root.join("link");
    std::os::unix::fs::symlink(&root, &alias).unwrap();
    assert!(kanban(&alias, Duration::ZERO).is_err());
    let plain = root.join("plain");
    fs::write(&plain, "").unwrap();
    assert!(kanban(&plain, Duration::ZERO).is_err());
    let _guard = kanban(&root, Duration::from_secs(5))
        .unwrap()
        .held()
        .unwrap();
}
