use super::*;
use crate::workspace_ops::storage_change::with_delete_effect;

fn root(f: &Fixture, category: usize) -> PathBuf {
    match category {
        0 => f.repos.join("main"),
        1 => f.trees.join("repo/task"),
        2 => f.workspace.join("epics/E0005-test/T0001-task"),
        _ => f.workspace.join("artifacts/E0005"),
    }
}
fn warm(f: &Fixture, s: &mut RootSession) {
    f.finish(s, 1_000_000, 10000);
    f.finish(s, 3_000_000, 10000);
    f.finish(s, 3_100_000, 10000);
}
fn record<'a>(s: &'a RootSession, root: &Path) -> &'a Record {
    s.records.values().find(|r| r.desc.path == root).unwrap()
}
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
fn remove(f: &Fixture, category: usize, target: &Path) -> Result<(), String> {
    if category < 2 {
        crate::source_browser_ops::execute_storage_fixture(
            serde_json::from_value(serde_json::json!({
                "operation": "delete", "checkout": root(f, category), "path": target,
            }))
            .unwrap(),
            &f.repos,
            &f.trees,
        )
        .map(|_| ())
    } else {
        crate::workspace_ops::delete_storage_fixture(&f.workspace, target)
    }
}
fn partial(path: &Path) -> std::io::Result<()> {
    fs::remove_file(path.join("gone"))?;
    Err(std::io::Error::from_raw_os_error(libc::EIO))
}

#[test]
fn actual_sources_and_workspace_delete_success_partial_refusal_and_lost_reply() {
    for category in 0..4 {
        for action in ["success", "partial", "refused", "lost"] {
            let f = Fixture::new();
            let root = root(&f, category);
            let target = root.join("content/nested/deep");
            fs::create_dir_all(&target).unwrap();
            fs::write(target.join("gone"), vec![5; 65536]).unwrap();
            fs::write(root.join("content/keep"), vec![2; 8192]).unwrap();
            let mut s = RootSession::default();
            warm(&f, &mut s);
            let before = record(&s, &root).sample.as_ref().unwrap().clone();
            let child = Node::file(&pin(&root.join("content")).unwrap()).unwrap();
            let result = match action {
                "partial" => with_delete_effect(partial, || remove(&f, category, &target)),
                "refused" if category < 2 => remove(&f, category, &root),
                "refused" => remove(&f, category, &f.workspace),
                "lost" => {
                    let _ = remove(&f, category, &target); // transport result intentionally discarded
                    Ok(())
                }
                _ => remove(&f, category, &target),
            };
            if action == "partial" {
                assert!(result.unwrap_err().contains("Input/output error"));
                assert!(target.exists());
            } else if action == "refused" {
                assert!(result.is_err());
                assert!(target.join("gone").exists());
                assert_eq!(
                    Node::file(&pin(&root).unwrap()).unwrap().stamp,
                    before.identity.stamp
                );
            } else if action == "lost" {
                assert!(!target.exists()); // physical proof without the operation reply
            } else {
                assert!(result.is_ok());
            }
            assert_eq!(
                Node::file(&pin(&root.join("content")).unwrap()).unwrap(),
                child
            );
            let current = f.cycle(&mut s, 3_400_000, 10000);
            assert_eq!(
                current.outcome, "success",
                "category={category} action={action}: {}",
                current.cause
            );
            let after = record(&s, &root).sample.as_ref().unwrap();
            assert_eq!(after.non_shared_sample_bytes[category], allocated(&root));
            assert_eq!(fs::read(root.join("content/keep")).unwrap(), vec![2; 8192]);
            if action == "refused" {
                assert_eq!(after.end, before.end);
            } else {
                assert!(
                    after.non_shared_sample_bytes[category]
                        < before.non_shared_sample_bytes[category]
                );
            }
            for r in s
                .records
                .values()
                .filter(|r| !r.desc.container && r.desc.path != root)
            {
                assert!(
                    r.sample.as_ref().unwrap().end < 3_400_000,
                    "unaffected root refreshed"
                );
            }
            eprintln!(
                "native category={category} action={action} bytes={} steps={} refreshed={:?}",
                after.non_shared_sample_bytes[category],
                current.steps,
                current.refresh.as_ref().map(|r| r.refreshed)
            );
        }
    }
}

fn partial_container(path: &Path) -> std::io::Result<()> {
    let relative = match path.file_name().unwrap().to_str().unwrap() {
        "epics" => "E0005-test/T0001-task/content/nested/deep/gone",
        "E0005-test" => "T0001-task/content/nested/deep/gone",
        "artifacts" => "E0005/T0001/nested/deep/gone",
        _ => panic!("unexpected isolated container"),
    };
    fs::remove_file(path.join(relative))?;
    Err(std::io::Error::from_raw_os_error(libc::EIO))
}
#[test]
fn workspace_container_partial_deletes_must_invalidate_surviving_recursive_roots() {
    let mut failures = vec![];
    for case in 0..3 {
        let f = Fixture::new();
        let category = if case == 2 { 3 } else { 2 };
        let root = root(&f, category);
        let child = root.join(if category == 3 { "T0001" } else { "content" });
        fs::create_dir_all(child.join("nested/deep")).unwrap();
        fs::write(child.join("nested/deep/gone"), vec![5; 65536]).unwrap();
        fs::write(child.join("keep"), vec![2; 8192]).unwrap();
        let target = match case {
            0 => f.workspace.join("epics"),
            1 => f.workspace.join("epics/E0005-test"),
            _ => f.workspace.join("artifacts"),
        };
        let mut s = RootSession::default();
        warm(&f, &mut s);
        let before = record(&s, &root).sample.as_ref().unwrap().clone();
        let child_before = Node::file(&pin(&child).unwrap()).unwrap();
        let error =
            with_delete_effect(partial_container, || remove(&f, category, &target)).unwrap_err();
        assert!(error.contains("Input/output error"));
        let notified = Node::file(&pin(&root).unwrap()).unwrap();
        assert!(notified.same_directory(before.identity));
        assert_ne!(notified.stamp, before.identity.stamp); // approved durable pre-effect hint
        assert_eq!(Node::file(&pin(&child).unwrap()).unwrap(), child_before);
        let current = f.cycle(&mut s, 3_400_000, 10000);
        let after = record(&s, &root)
            .sample
            .as_ref()
            .unwrap()
            .non_shared_sample_bytes[category];
        let expected = allocated(&root);
        eprintln!(
            "container-case={case} outcome={} observed-bytes={after} reference={expected}",
            current.outcome
        );
        if after != expected {
            failures.push((case, after, expected));
        }
    }
    assert!(
        failures.is_empty(),
        "container partial-effect invalidation missing: {failures:?}"
    );
}

#[test]
fn ancestor_transaction_excludes_samples_and_descendant_owners_but_reuses_other_epics() {
    let f = Fixture::new();
    let root = root(&f, 2);
    let target = f.workspace.join("epics/E0005-test");
    let peer = f.workspace.join("epics/E0006-other/T0002-keep");
    fs::create_dir_all(root.join("content/nested/deep")).unwrap();
    fs::create_dir_all(&peer).unwrap();
    fs::write(root.join("content/nested/deep/gone"), vec![1; 65536]).unwrap();
    fs::write(peer.join("keep"), vec![2; 8192]).unwrap();
    let mut s = RootSession::default();
    warm(&f, &mut s);
    let key = record(&s, &root).desc.key();
    let before = s.records[&key].sample.clone().unwrap();
    let peer_before = record(&s, &peer).sample.clone().unwrap();
    let guards =
        crate::workspace_ops::storage_change::begin_workspace_delete(&f.workspace, &target)
            .unwrap();
    assert_eq!(guards.len(), 2); // SH epics, EX epic; never one retained lock per task
    assert!(s.start(&key, 3_200_000).is_err());
    assert!(s
        .commit(&key, before.clone(), 3_200_000, Instant::now())
        .is_err());
    assert!(remove(&f, 2, &root.join("content/nested/deep/gone"))
        .unwrap_err()
        .contains("ancestor busy"));
    assert!(root.join("content/nested/deep/gone").exists());
    assert!(s.start(&record(&s, &peer).desc.key(), 3_200_000).is_ok());
    partial_container(&target).unwrap_err(); // actual deep effect while original guard is held
    drop(guards);
    let current = f.cycle(&mut s, 3_400_000, 10000);
    assert_eq!(current.outcome, "success");
    assert_eq!(
        s.records[&key]
            .sample
            .as_ref()
            .unwrap()
            .non_shared_sample_bytes[2],
        allocated(&root)
    );
    assert_eq!(
        record(&s, &peer).sample.as_ref().unwrap().end,
        peer_before.end
    );
    let sample = s.root_sample_lease(&s.records[&key].desc).unwrap();
    let stamp = Node::file(&pin(&target).unwrap()).unwrap().stamp;
    assert!(
        crate::workspace_ops::storage_change::begin_workspace_delete(&f.workspace, &target)
            .is_err()
    );
    assert_eq!(Node::file(&pin(&target).unwrap()).unwrap().stamp, stamp);
    drop(sample);
}

#[test]
fn deleting_task_metadata_is_not_disappearance_of_its_surviving_scratch_root() {
    let f = Fixture::new();
    let scratch = f.workspace.join("tmp/E0005/T0001");
    fs::write(scratch.join("disposable/payload"), vec![3; 8192]).unwrap();
    let mut s = RootSession::default();
    warm(&f, &mut s);
    let key = record(&s, &scratch).desc.key();
    let before = s.records[&key].sample.clone().unwrap();
    crate::workspace_ops::delete_storage_fixture(&f.workspace, &root(&f, 2)).unwrap();
    assert!(scratch.join("disposable/payload").exists());
    // Represent an already-due root while the last complete owner inventory is
    // still cached. The actual Workspace owner above removed only task metadata.
    s.records.get_mut(&key).unwrap().policy.dirty = true;
    let current = f.cycle(&mut s, 3_200_000, 10000);
    assert!(s.records.contains_key(&key));
    assert_eq!(s.records[&key].sample.as_ref().unwrap().end, before.end);
    assert_eq!(
        current.rows[4].allocated_bytes,
        Some(before.non_shared_sample_bytes[4])
    );
    assert!(current.rows[4].retained);
}

#[test]
fn container_notification_survives_failed_checkpoint_and_old_slot_restart() {
    for category in [2, 3] {
        let f = Fixture::new();
        let root = root(&f, category);
        let child = root.join(if category == 2 { "content" } else { "T0001" });
        fs::create_dir_all(child.join("nested/deep")).unwrap();
        fs::write(child.join("nested/deep/gone"), vec![1; 65536]).unwrap();
        fs::write(child.join("keep"), vec![2; 8192]).unwrap();
        let target = f
            .workspace
            .join(if category == 2 { "epics" } else { "artifacts" });
        let cache = f._temp.path().canonicalize().unwrap().join("cache");
        let run = |s: &mut RootSession, now| {
            s.cycle_at(
                &f.workspace,
                1,
                Some(&f.repos),
                Some(&f.trees),
                &AtomicBool::new(false),
                now,
                Some(10000),
                Some(&cache),
            )
        };
        let mut s = RootSession::default();
        for now in [1_000_000, 3_000_000, 3_100_000] {
            assert_eq!(run(&mut s, now).outcome, "success");
        }
        let lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(cache.join("writer.lock"))
            .unwrap();
        assert_eq!(
            unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        assert!(with_delete_effect(partial_container, || remove(&f, category, &target)).is_err());
        assert_eq!(run(&mut s, 3_400_000).outcome, "success");
        assert_eq!(
            s.cache.as_ref().unwrap().last_error,
            Some("cache-writer-busy")
        );
        drop(s);
        let mut reloaded = RootSession::default();
        assert_eq!(run(&mut reloaded, 3_700_000).outcome, "success");
        assert_eq!(
            record(&reloaded, &root)
                .sample
                .as_ref()
                .unwrap()
                .non_shared_sample_bytes[category],
            allocated(&root)
        );
        assert_eq!(fs::read(child.join("keep")).unwrap(), vec![2; 8192]);
        drop(lock);
    }
}

#[test]
fn bounded_container_discovery_refuses_before_content_and_never_follows_aliases() {
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    let target = f.workspace.join("epics/E0005-test");
    let outside = f.workspace.join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("keep"), b"outside untouched").unwrap();
    symlink(&outside, target.join("alias")).unwrap();
    let stamp = fs::metadata(&outside).unwrap().mtime_nsec();
    let guards =
        crate::workspace_ops::storage_change::begin_workspace_delete(&f.workspace, &target)
            .unwrap();
    assert_eq!(guards.len(), 2);
    assert_eq!(fs::metadata(&outside).unwrap().mtime_nsec(), stamp);
    assert_eq!(
        fs::read(outside.join("keep")).unwrap(),
        b"outside untouched"
    );
    drop(guards);
    for n in 0..4097 {
        fs::write(target.join(format!("loose-{n}")), b"retained").unwrap();
    }
    assert!(remove(&f, 2, &target)
        .unwrap_err()
        .contains("inventory bound"));
    assert!(target.join("loose-4096").exists());
    assert!(target.join("T0001-task/checklist.md").exists());
    assert_eq!(
        fs::read(outside.join("keep")).unwrap(),
        b"outside untouched"
    );
}

#[test]
fn native_notifications_refuse_contention_protection_and_aliases_before_effects() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    for category in 0..4 {
        let f = Fixture::new();
        let root = root(&f, category);
        let target = root.join("content/payload");
        fs::create_dir_all(root.join("content")).unwrap();
        fs::write(&target, vec![9; 8192]).unwrap();
        let mut s = RootSession::default();
        warm(&f, &mut s);
        let before = Node::file(&pin(&root).unwrap()).unwrap();
        let lease = s.root_sample_lease(&record(&s, &root).desc).unwrap();
        assert!(remove(&f, category, &target)
            .unwrap_err()
            .contains("before effects"));
        assert_eq!(Node::file(&pin(&root).unwrap()).unwrap(), before);
        assert_eq!(fs::read(&target).unwrap(), vec![9; 8192]);
        drop(lease);
        let permissions = fs::metadata(&root).unwrap().permissions();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o555)).unwrap();
        let protected_stamp = Node::file(&pin(&root).unwrap()).unwrap().stamp;
        assert!(remove(&f, category, &target)
            .unwrap_err()
            .contains("same-owner root"));
        assert_eq!(
            Node::file(&pin(&root).unwrap()).unwrap().stamp,
            protected_stamp
        );
        assert_eq!(fs::read(&target).unwrap(), vec![9; 8192]);
        fs::set_permissions(&root, permissions).unwrap(); // restore fixture's exact original mode
        let alias = f.workspace.join("alias");
        symlink(&root, &alias).unwrap();
        assert!(
            crate::workspace_ops::begin_storage_change(&alias, &alias.join("content/payload"))
                .is_err()
        );
        assert_eq!(fs::read(&target).unwrap(), vec![9; 8192]);
    }
}

#[test]
fn native_partial_delete_old_slot_reload_and_failed_checkpoint_preserve_obligations() {
    for category in 0..4 {
        let f = Fixture::new();
        let root = root(&f, category);
        let target = root.join("content/nested/deep");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("gone"), vec![5; 65536]).unwrap();
        fs::write(target.join("keep"), vec![3; 8192]).unwrap();
        let cache = f._temp.path().canonicalize().unwrap().join("cache");
        let run = |s: &mut RootSession, now| {
            s.cycle_at(
                &f.workspace,
                1,
                Some(&f.repos),
                Some(&f.trees),
                &AtomicBool::new(false),
                now,
                Some(10000),
                Some(&cache),
            )
        };
        let mut s = RootSession::default();
        for now in [1_000_000, 3_000_000, 3_100_000] {
            assert_eq!(run(&mut s, now).outcome, "success");
        }
        let prior = record(&s, &root).sample.as_ref().unwrap().clone();
        let lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(cache.join("writer.lock"))
            .unwrap();
        assert_eq!(
            unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        assert!(with_delete_effect(partial, || remove(&f, category, &target)).is_err());
        let updated = run(&mut s, 3_400_000);
        assert_eq!(updated.outcome, "success");
        assert_eq!(
            s.cache.as_ref().unwrap().last_error,
            Some("cache-writer-busy")
        );
        drop(s);
        let mut s = RootSession::default();
        let current = run(&mut s, 3_700_000);
        assert_eq!(current.outcome, "success");
        let after = record(&s, &root).sample.as_ref().unwrap();
        assert_eq!(after.non_shared_sample_bytes[category], allocated(&root));
        assert!(after.non_shared_sample_bytes[category] < prior.non_shared_sample_bytes[category]);
        assert!(after.end > prior.end);
        drop(lock);
    }
}

#[test]
fn persisted_child_fingerprint_rejects_old_slot_freshness_without_root_stamp_change() {
    let f = Fixture::new();
    let root = root(&f, 3);
    fs::create_dir_all(root.join("T0001")).unwrap();
    fs::write(root.join("T0001/output"), vec![1; 65536]).unwrap();
    let cache = f._temp.path().canonicalize().unwrap().join("cache");
    let run = |s: &mut RootSession, now| {
        s.cycle_at(
            &f.workspace,
            1,
            Some(&f.repos),
            Some(&f.trees),
            &AtomicBool::new(false),
            now,
            Some(10000),
            Some(&cache),
        )
    };
    let mut s = RootSession::default();
    for now in [1_000_000, 3_000_000, 3_100_000] {
        assert_eq!(run(&mut s, now).outcome, "success");
    }
    let old_stamp = record(&s, &root).sample.as_ref().unwrap().identity.stamp;
    let peer = record(&s, &f.repos.join("main"))
        .sample
        .as_ref()
        .unwrap()
        .end;
    // Explicitly create a second valid generation: stable warm reuse correctly
    // does not write another slot merely to populate this recovery fixture.
    let checkpoint = s.cache.as_mut().unwrap();
    checkpoint.changed();
    checkpoint
        .checkpoint(&s.records, &AtomicBool::new(false), Instant::now())
        .unwrap();
    let old_slots: Vec<_> = fs::read_dir(&cache)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "cache"))
        .collect();
    assert_eq!(old_slots.len(), 2);
    // An unchanged observation must not serialize a whole new checkpoint.
    let old_bytes: Vec<_> = old_slots.iter().map(|p| fs::read(p).unwrap()).collect();
    run(&mut s, 3_400_000);
    assert_eq!(
        old_bytes,
        old_slots
            .iter()
            .map(|p| fs::read(p).unwrap())
            .collect::<Vec<_>>()
    );
    fs::remove_file(root.join("T0001/output")).unwrap();
    assert_eq!(Node::file(&pin(&root).unwrap()).unwrap().stamp, old_stamp);
    drop(s);
    // Lose one valid slot as well as all worker-local knowledge. The remaining
    // older committed fingerprint, not the last descriptor, must detect deletion.
    fs::write(&old_slots[0], b"corrupted checkpoint").unwrap();
    let mut reloaded = RootSession::default();
    assert_eq!(run(&mut reloaded, 3_700_000).outcome, "success");
    assert_eq!(
        record(&reloaded, &root)
            .sample
            .as_ref()
            .unwrap()
            .non_shared_sample_bytes[3],
        allocated(&root)
    );
    assert_eq!(
        record(&reloaded, &f.repos.join("main"))
            .sample
            .as_ref()
            .unwrap()
            .end,
        peer
    );
}

#[test]
fn root_transaction_is_short_nonblocking_and_inflight_old_interval_remains_dirty() {
    let f = Fixture::new();
    let root = root(&f, 0);
    fs::create_dir_all(root.join("content/nested")).unwrap();
    fs::write(root.join("content/nested/a"), vec![1; 32768]).unwrap();
    fs::write(root.join("content/nested/b"), vec![2; 32768]).unwrap();
    let mut s = RootSession::default();
    warm(&f, &mut s);
    let key = record(&s, &root).desc.key();
    let sample = s.records[&key].sample.clone().unwrap();
    let walk = s.start(&key, 3_200_000).unwrap();
    let lease =
        crate::workspace_ops::begin_storage_change(&root, &root.join("content/nested/a")).unwrap();
    fs::remove_file(root.join("content/nested/a")).unwrap();
    assert!(s.start(&key, 3_200_001).is_err());
    assert!(s
        .commit(&key, sample.clone(), 3_200_002, Instant::now())
        .is_err());
    assert_eq!(s.records[&key].sample.as_ref().unwrap().end, sample.end);
    drop(lease);
    drop(walk); // a live walk did not lease the root across traversal
    s.commit(&key, sample.clone(), 3_200_003, Instant::now())
        .unwrap();
    assert!(s.records[&key].policy.dirty);
    remove(&f, 0, &root.join("content/nested/b")).unwrap(); // repeated change while dirty
    let after = f.cycle(&mut s, 3_400_000, 10000);
    assert_eq!(after.outcome, "success");
    assert_eq!(
        s.records[&key]
            .sample
            .as_ref()
            .unwrap()
            .non_shared_sample_bytes[0],
        allocated(&root)
    );
    assert!(!s.records[&key].policy.dirty);
}

#[test]
fn wide_shallow_pass_continues_under_tiny_budget_without_refreshing_stable_peer() {
    let f = Fixture::new();
    let root = root(&f, 0);
    fs::create_dir(root.join("content")).unwrap();
    for n in 0..1000 {
        fs::write(root.join(format!("entry-{n}")), b"").unwrap();
    }
    fs::write(root.join("content/payload"), vec![1; 65536]).unwrap();
    let mut s = RootSession::default();
    warm(&f, &mut s);
    // Finish any observation begun by warming, without changing observations.
    f.cycle(&mut s, 3_100_000, 10000);
    let prior = record(&s, &root).sample.as_ref().unwrap().clone();
    let peer = record(&s, &f.trees.join("repo/task"))
        .sample
        .as_ref()
        .unwrap()
        .end;
    fs::remove_file(root.join("content/payload")).unwrap();
    let mut opportunities = 0;
    loop {
        opportunities += 1;
        let c = f.cycle(&mut s, 3_400_000, 64);
        assert!(c.steps <= 64);
        assert_ne!(c.outcome, "failure", "{}", c.cause);
        if record(&s, &root).sample.as_ref().unwrap().end > prior.end {
            break;
        }
        assert!(opportunities < 2000, "shallow continuation starved");
    }
    assert!(opportunities > 1);
    assert_eq!(
        record(&s, &root)
            .sample
            .as_ref()
            .unwrap()
            .non_shared_sample_bytes[0],
        allocated(&root)
    );
    assert_eq!(
        record(&s, &f.trees.join("repo/task"))
            .sample
            .as_ref()
            .unwrap()
            .end,
        peer
    );
    let _ = s.cycle_at(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
        &AtomicBool::new(true),
        3_400_001,
        Some(64),
        None,
    );
    assert!(s.cursors.is_empty());
    eprintln!(
        "wide shallow continuation: {opportunities} bounded opportunities, stable peer reused"
    );
}

#[test]
fn lost_git_marker_retains_inadmissible_residual_until_physical_disappearance() {
    let f = Fixture::new();
    let root = root(&f, 1);
    fs::write(root.join("payload"), vec![1; 32768]).unwrap();
    let mut s = RootSession::default();
    warm(&f, &mut s);
    let before = record(&s, &root)
        .sample
        .as_ref()
        .unwrap()
        .non_shared_sample_bytes[1];
    remove(&f, 1, &root.join(".git")).unwrap();
    let current = f.cycle(&mut s, 3_400_000, 10000);
    assert!(!record(&s, &root).admitted);
    assert!(current.rows[1].stale && current.rows[1].retained);
    assert!(current.rows[1].allocated_bytes.unwrap() >= before);
    assert!(root.join("payload").exists());
    fs::remove_dir_all(&root).unwrap();
    let gone = f.cycle(&mut s, 3_700_000, 10000);
    assert_eq!(gone.outcome, "success");
    assert!(!s.records.values().any(|r| r.desc.path == root));
    // Physical removal releases the checkout sample, not surviving catalog
    // directory blocks (e.g. Linux allocates blocks where APFS may use zero).
    assert_eq!(gone.rows[1].allocated_bytes, Some(allocated(&f.trees)));
}

#[test]
fn deep_external_changes_keep_documented_periodic_fallback() {
    let f = Fixture::new();
    let root = root(&f, 0);
    fs::create_dir_all(root.join("content/nested")).unwrap();
    fs::write(root.join("content/nested/payload"), vec![1; 32768]).unwrap();
    let mut s = RootSession::default();
    warm(&f, &mut s);
    let before = record(&s, &root).sample.as_ref().unwrap().end;
    fs::remove_file(root.join("content/nested/payload")).unwrap();
    f.cycle(&mut s, 3_400_000, 10000);
    assert_eq!(record(&s, &root).sample.as_ref().unwrap().end, before);
    f.finish(&mut s, 3_100_000 + policy::UNKNOWN_AGE, 10000);
    assert_eq!(
        record(&s, &root)
            .sample
            .as_ref()
            .unwrap()
            .non_shared_sample_bytes[0],
        allocated(&root)
    );
}
