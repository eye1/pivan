use super::*;
use std::process::Stdio;
use std::sync::Barrier;

#[test]
fn aliases_and_tasks_refuse_without_touching_transcript_then_release() {
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("session.jsonl");
    fs::write(&file, "retained transcript\n").unwrap();
    let alias = tmp.path().join("alias.jsonl");
    std::os::unix::fs::symlink(&file, &alias).unwrap();
    let hard = tmp.path().join("hard.jsonl");
    fs::hard_link(&file, &hard).unwrap();
    let root = tmp.path().join("locks");
    let owner = Ownership::acquire(&root, "first").unwrap();
    owner.transcript(&file).unwrap();
    owner.task(tmp.path()).unwrap();
    let other = Ownership::acquire(&root, "second").unwrap();
    assert!(other
        .transcript(&alias)
        .unwrap_err()
        .contains("already has"));
    assert!(other.transcript(&hard).is_err());
    assert!(other.task(tmp.path()).is_err());
    other
        .transcript(&tmp.path().join("unrelated.jsonl"))
        .unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), "retained transcript\n");
    drop(owner);
    other.transcript(&alias).unwrap();
    other.task(tmp.path()).unwrap();
}

#[test]
fn concurrent_admission_has_one_owner_and_no_time_based_expiry() {
    let tmp = tempfile::tempdir().unwrap();
    let barrier = Arc::new(Barrier::new(8));
    let threads: Vec<_> = (0..8)
        .map(|index| {
            let root = tmp.path().join("locks");
            let path = tmp.path().join("session.jsonl");
            let barrier = barrier.clone();
            std::thread::spawn(move || {
                let owner = Ownership::acquire(&root, &index.to_string()).unwrap();
                barrier.wait();
                let admitted = owner.transcript(&path).is_ok();
                barrier.wait();
                admitted
            })
        })
        .collect();
    assert_eq!(
        threads
            .into_iter()
            .map(|thread| thread.join().unwrap())
            .filter(|admitted| *admitted)
            .count(),
        1
    );
}

#[test]
fn child_retains_startup_claim_after_parent_handle_loss_until_real_exit() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("locks");
    let path = tmp.path().join("session.jsonl");
    let owner = Ownership::acquire(&root, "owner").unwrap();
    owner.transcript(&path).unwrap();
    let mut command = Command::new("/bin/cat");
    command.stdin(Stdio::piped()).stdout(Stdio::null());
    owner.inherit(&mut command).unwrap();
    let mut child = command.spawn().unwrap();
    drop(owner);
    let contender = Ownership::acquire(&root, "contender").unwrap();
    assert!(contender.transcript(&path).is_err());
    child.kill().unwrap();
    child.wait().unwrap();
    contender.transcript(&path).unwrap();
}

#[test]
fn uncertain_identity_fails_closed() {
    let tmp = tempfile::tempdir().unwrap();
    let lease = Ownership::acquire(&tmp.path().join("locks"), "owner").unwrap();
    assert!(lease.transcript(Path::new("relative.jsonl")).is_err());
    let alias = tmp.path().join("dangling.jsonl");
    std::os::unix::fs::symlink(tmp.path().join("missing"), &alias).unwrap();
    assert!(lease.transcript(&alias).is_err());
    assert!(lease.transcript(tmp.path()).is_err());
}

#[test]
fn failed_multi_key_attempt_keeps_earlier_keys_and_leaks_no_new_ones() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("locks");
    let first = tmp.path().join("first.jsonl");
    fs::write(&first, "a").unwrap();
    let blocker = Ownership::acquire(&root, "blocker").unwrap();
    blocker.task(tmp.path()).unwrap();
    let owner = Ownership::acquire(&root, "owner").unwrap();
    owner.transcript(&first).unwrap();
    let refusal = owner.task(tmp.path()).unwrap_err();
    assert!(refusal.contains("not-yet-reaped"), "{refusal}");
    let late = tmp.path().join("late.jsonl");
    fs::write(&late, "b").unwrap();
    let combined = [
        format!("transcript:{}", late.canonicalize().unwrap().display()),
        format!("task:{}", tmp.path().canonicalize().unwrap().display()),
    ];
    assert!(owner.reserve(&combined).is_err());
    let contender = Ownership::acquire(&root, "contender").unwrap();
    contender.transcript(&late).unwrap();
    assert!(contender.transcript(&first).is_err());
    drop(blocker);
    owner.task(tmp.path()).unwrap();
}

#[test]
fn replaced_ownership_record_fails_closed() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("locks");
    let owner = Ownership::acquire(&root, "owner").unwrap();
    let key = format!("task:{}", tmp.path().canonicalize().unwrap().display());
    let digest = format!("{:x}", Sha256::digest(key.as_bytes()));
    std::os::unix::fs::symlink(tmp.path().join("elsewhere"), root.join(digest)).unwrap();
    assert!(owner.task(tmp.path()).is_err());
    assert!(!tmp.path().join("elsewhere").exists());
}
