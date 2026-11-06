use super::*;
use std::process::{Command, Stdio};

// Four independently cached category boundaries, including the artifact epic.
#[test]
fn remaining_categories_remeasure_surviving_parent_and_child_before_ttl() {
    fn allocated(path: &Path) -> u64 {
        let m = fs::symlink_metadata(path).unwrap();
        m.blocks() * 512
            + if m.is_dir() {
                fs::read_dir(path)
                    .unwrap()
                    .map(|e| allocated(&e.unwrap().path()))
                    .sum()
            } else {
                0
            }
    }
    let mut failures = vec![];
    for category in 0..4 {
        for nested in [false, true] {
            let f = Fixture::new();
            let root = match category {
                0 => f.repos.join("main"),
                1 => f.trees.join("repo/task"),
                2 => f.workspace.join("epics/E0005-test/T0001-task"),
                _ => f.workspace.join("artifacts/E0005"),
            };
            fs::create_dir_all(root.join("content")).unwrap();
            let payload = root.join(if nested { "content/payload" } else { "payload" });
            fs::write(&payload, vec![7; 65536]).unwrap();
            fs::write(root.join("content/keep"), vec![3; 8192]).unwrap();
            let identities = (
                fs::metadata(&root).unwrap().ino(),
                fs::metadata(root.join("content")).unwrap().ino(),
            );
            let mut s = RootSession::default();
            warm(&f, &mut s);
            let key = s
                .records
                .values()
                .find(|r| r.desc.path == root)
                .unwrap()
                .desc
                .key();
            let before = s.records[&key]
                .sample
                .as_ref()
                .unwrap()
                .non_shared_sample_bytes[category];
            assert_eq!(before, allocated(&root));
            fs::remove_file(payload).unwrap();
            assert_eq!(fs::metadata(&root).unwrap().ino(), identities.0);
            assert_eq!(
                fs::metadata(root.join("content")).unwrap().ino(),
                identities.1
            );
            let current = f.cycle(&mut s, 3_400_000, 10000);
            assert_eq!(current.outcome, "success", "{}", current.cause);
            let after = s.records[&key]
                .sample
                .as_ref()
                .unwrap()
                .non_shared_sample_bytes[category];
            let expected = allocated(&root);
            eprintln!("category={category} nested={nested} before={before} after={after} reference={expected} steps={}", current.steps);
            if after != expected {
                failures.push((category, nested, after, expected));
            }
            assert_eq!(fs::read(root.join("content/keep")).unwrap(), vec![3; 8192]);
        }
    }
    assert!(
        failures.is_empty(),
        "surviving-parent stale samples: {failures:?}"
    );
}

fn helper(f: &Fixture, action: &str) -> Command {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let mut command = Command::new("python3");
    command
        .arg(source.join("tools/pivan-harness/tests/fixtures/storage_retention.py"))
        .arg(&f.workspace)
        .arg(action)
        .env("HOME", f._temp.path().join("home"))
        .env("PIVAN_WORKSPACE_ROOT", &f.workspace)
        .env("PIVAN_REPOSITORIES_ROOT", &f.repos)
        .env("PIVAN_WORKTREE_ROOT", &f.trees);
    command
}
fn prepared() -> Fixture {
    let f = Fixture::new();
    fs::write(
        f._temp.path().join(".t1645-storage-fixture"),
        b"owned fixture",
    )
    .unwrap();
    fs::remove_dir(f.workspace.join("tmp/E0005/T0001/disposable")).unwrap();
    let output = helper(&f, "prepare").output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    f
}
// Independent quiescent no-follow allocated-block observation, with canonical
// category priority before identity deduplication (including cross-category links).
fn reference(f: &Fixture) -> [u64; 2] {
    fn visit(path: &Path, disposable: &Path, rows: &mut Vec<(usize, PathBuf, fs::Metadata)>) {
        let metadata = fs::symlink_metadata(path).unwrap();
        let directory = metadata.is_dir();
        rows.push((
            usize::from(!path.starts_with(disposable)),
            path.to_owned(),
            metadata,
        ));
        if directory {
            for entry in fs::read_dir(path).unwrap() {
                visit(&entry.unwrap().path(), disposable, rows);
            }
        }
    }
    let mut entries = vec![];
    visit(
        &f.workspace.join("tmp"),
        &f.workspace.join("tmp/E0005/T0001/disposable"),
        &mut entries,
    );
    entries.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    let mut seen = HashSet::new();
    let mut totals = [0; 2];
    for (category, _, m) in entries {
        if seen.insert((m.dev(), m.ino())) {
            totals[category] += m.blocks() * 512;
        }
    }
    totals
}
fn assert_reference(f: &Fixture, cycle: &Cycle) {
    assert_eq!(
        [
            cycle.rows[4].allocated_bytes.unwrap(),
            cycle.rows[5].allocated_bytes.unwrap()
        ],
        reference(f)
    );
}
fn warm(f: &Fixture, s: &mut RootSession) -> Cycle {
    f.finish(s, 1_000_000, 10000);
    f.finish(s, 1_000_000 + policy::FINAL_WINDOW + 1, 10000);
    f.finish(s, 3_100_000, 10000)
}

#[test]
fn real_cleanup_success_partial_refusal_and_lost_reply_reconcile_without_sweep_completion() {
    use std::io::BufRead;
    for action in ["hold", "partial", "refused", "lost"] {
        let f = prepared();
        let root = f.workspace.join("tmp/E0005/T0001");
        let child = root.join("disposable");
        let identities = (
            fs::metadata(&root).unwrap().ino(),
            fs::metadata(&child).unwrap().ino(),
        );
        let mut s = RootSession::default();
        let before = warm(&f, &mut s);
        assert_reference(&f, &before);
        let old_stamp = Node::file(&pin(&root).unwrap()).unwrap().stamp;
        let mut process = helper(&f, action)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        std::io::BufReader::new(process.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        if action == "lost" {
            assert!(line.is_empty()); // abrupt exit intentionally has no reply
        } else {
            let row: serde_json::Value = serde_json::from_str(&line).unwrap();
            assert_eq!(
                row["state"],
                match action {
                    "hold" => "deleted",
                    "partial" => "failed",
                    _ => "skipped",
                }
            );
        }
        if action == "hold" {
            assert!(process.try_wait().unwrap().is_none()); // unrelated sweep work still running
        }
        assert_eq!(fs::metadata(&root).unwrap().ino(), identities.0);
        assert_eq!(
            fs::read(root.join("evidence/keep")).unwrap(),
            vec![b'z'; 16384]
        );
        let after = f.cycle(&mut s, 3_400_000, 10000);
        assert_eq!(after.outcome, "success", "{}: {}", action, after.cause);
        assert_reference(&f, &after);
        if action == "refused" {
            assert_eq!(Node::file(&pin(&root).unwrap()).unwrap().stamp, old_stamp);
            assert_eq!(
                after.rows[4].allocated_bytes,
                before.rows[4].allocated_bytes
            );
        } else {
            assert!(after.rows[4].allocated_bytes < before.rows[4].allocated_bytes);
        }
        if matches!(action, "partial" | "lost") {
            assert_eq!(fs::metadata(&child).unwrap().ino(), identities.1);
            assert!(!child.join("nested/gone").exists());
            assert_eq!(
                fs::read(child.join("nested/keep")).unwrap(),
                vec![b'y'; 8192]
            );
        }
        drop(process.stdin.take());
        let output = process.wait_with_output().unwrap();
        assert_eq!(
            output.status.code(),
            Some(if action == "lost" { 23 } else { 0 }),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        eprintln!("cleanup={action} before={:?} after={:?} steps={} (independent blocks/evidence verified)", before.rows[4].allocated_bytes, after.rows[4].allocated_bytes, after.steps);
    }
}

#[test]
fn old_checkpoint_after_lost_mutation_or_contended_write_cannot_restore_fresh_scratch() {
    for action in ["partial", "lost"] {
        let f = prepared();
        let path = f._temp.path().canonicalize().unwrap().join("cache");
        let run = |s: &mut RootSession, now| {
            s.cycle_at(
                &f.workspace,
                1,
                Some(&f.repos),
                Some(&f.trees),
                &AtomicBool::new(false),
                now,
                Some(10000),
                Some(&path),
            )
        };
        let mut s = RootSession::default();
        assert_eq!(run(&mut s, 1_000_000).outcome, "success");
        run(&mut s, 3_000_000);
        let saved = s
            .records
            .values()
            .find(|r| r.desc.path == f.repos.join("main"))
            .unwrap()
            .sample
            .as_ref()
            .unwrap()
            .end;
        let lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(path.join("writer.lock"))
            .unwrap();
        assert_eq!(
            unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        let output = helper(&f, action).output().unwrap();
        assert_eq!(
            output.status.code(),
            Some(if action == "lost" { 23 } else { 0 })
        );
        if action == "partial" {
            let updated = run(&mut s, 3_300_000);
            assert_reference(&f, &updated);
            assert_eq!(
                s.cache.as_ref().unwrap().last_error,
                Some("cache-writer-busy")
            );
        }
        drop(s); // drop all in-memory dirtiness; disk still has the older valid slot
        let mut reloaded = RootSession::default();
        let current = run(&mut reloaded, 3_600_000);
        assert_eq!(current.outcome, "success");
        assert_reference(&f, &current);
        assert_eq!(
            reloaded
                .records
                .values()
                .find(|r| r.desc.path == f.repos.join("main"))
                .unwrap()
                .sample
                .as_ref()
                .unwrap()
                .end,
            saved
        );
        drop(lock);
    }
}

#[test]
fn lifecycle_hints_cannot_consume_content_invalidation() {
    let mut policy = Policy {
        dirty: true,
        ..Policy::default()
    };
    for life in [Life::Closed("episode".into()), Life::Unknown, Life::Active] {
        policy.hint(life, 1_000_000);
        assert!(policy.dirty);
    }
    policy.complete();
    assert!(!policy.dirty);
}

#[test]
fn in_flight_walk_cannot_commit_fresh_across_mutation_and_task_lease_is_nonblocking() {
    let f = prepared();
    let mut s = RootSession::default();
    warm(&f, &mut s);
    let root = f.workspace.join("tmp/E0005/T0001");
    let key = s
        .records
        .values()
        .find(|r| r.desc.path == root)
        .unwrap()
        .desc
        .key();
    let sample = s.records[&key].sample.clone().unwrap();
    let lease = pin(&f.workspace.join("epics/E0005-test/T0001-task")).unwrap();
    assert_eq!(
        unsafe { libc::flock(lease.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    assert!(s.start(&key, 3_400_000).is_err());
    assert!(s
        .commit(&key, sample.clone(), 3_400_000, Instant::now())
        .is_err());
    drop(lease);
    assert!(helper(&f, "partial").output().unwrap().status.success());
    s.commit(&key, sample, 3_400_000, Instant::now()).unwrap();
    assert!(s.records[&key].policy.dirty); // completed interval is not current/fresh
    let current = f.cycle(&mut s, 3_400_000, 10000);
    assert_reference(&f, &current);
    assert!(!s.records[&key].policy.dirty);
    let stable = f.cycle(&mut s, 3_700_000, 10000);
    assert_eq!(stable.refresh.unwrap().refreshed, 0);
}

#[test]
fn external_removal_recreation_and_tiny_budget_preserve_shared_transfer_and_reuse() {
    let f = prepared();
    let root = f.workspace.join("tmp/E0005/T0001");
    let child = root.join("disposable");
    fs::hard_link(child.join("nested/gone"), root.join("evidence/link")).unwrap();
    let mut s = RootSession::default();
    let before = warm(&f, &mut s);
    assert_reference(&f, &before);
    fs::remove_dir_all(&child).unwrap();
    let partial = f.cycle(&mut s, 3_400_000, 1);
    assert!(partial.steps <= 1);
    assert_ne!(partial.outcome, "success");
    // Shared bytes are withheld while earlier catalog coverage is historical;
    // the stored sample/time survives, never a fresh zero or renewed timestamp.
    assert_eq!(partial.rows[4].observed_at, before.rows[4].observed_at);
    assert_eq!(partial.rows[4].status, "partial");
    assert!(partial.rows[4].allocated_bytes.unwrap() > 0);
    assert!(s
        .records
        .values()
        .any(|r| r.desc.path == root && r.sample.is_some()));
    let after = f.finish(&mut s, 3_400_000, 7);
    assert_reference(&f, &after);
    assert_eq!(after.rows[4].allocated_bytes, Some(0));
    fs::create_dir(&child).unwrap();
    fs::write(child.join("new"), vec![3; 65536]).unwrap();
    let recreated = f.cycle(&mut s, 3_700_000, 10000);
    assert_reference(&f, &recreated);
    let expected: u64 = [&child, &child.join("new")]
        .iter()
        .map(|p| fs::symlink_metadata(p).unwrap().blocks() * 512)
        .sum();
    assert_eq!(recreated.rows[4].allocated_bytes, Some(expected));
    let reused = f.cycle(&mut s, 4_000_000, 10000);
    assert_eq!(reused.refresh.unwrap().refreshed, 0);
}
