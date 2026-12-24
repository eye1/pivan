use super::*;
use std::os::unix::fs::symlink;

#[test]
fn tiny_cycles_publish_small_roots_before_a_large_peer_and_cancel_releases_streams() {
    let f = Fixture::new();
    let huge = f.workspace.join("scratch.noindex/E0005/T0001/disposable");
    for i in 0..4096 {
        fs::write(huge.join(format!("f{i}")), b"allocated").unwrap();
    }
    for i in 0..24 {
        let p = f.workspace.join(format!("artifacts/a{i}"));
        fs::create_dir_all(&p).unwrap();
        fs::write(p.join("data"), b"small").unwrap();
    }
    let mut s = RootSession::default();
    let mut progressive = false;
    let mut complete = false;
    for _ in 0..2000 {
        let c = f.cycle(&mut s, 1_000_000, 7);
        assert!(c.steps <= 7);
        assert_ne!(c.outcome, "failure", "{}", c.cause);
        let huge_done = s
            .records
            .values()
            .find(|r| r.desc.path == huge.parent().unwrap())
            .is_some_and(|r| r.sample.is_some());
        progressive |= !huge_done
            && s.records.values().any(|r| {
                r.desc.category == ScanCategory::Artifacts
                    && !r.desc.container
                    && r.sample.is_some()
            });
        if c.outcome == "success" {
            complete = true;
            break;
        }
    }
    assert!(progressive && complete);
    let cancelled = s.cycle_at(
        ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
        &AtomicBool::new(true),
        1_300_000,
        Some(7),
        None,
    );
    assert_eq!(cancelled.outcome, "cancelled");
    assert!(s.cursors.is_empty());
    assert!(s.catalog.is_none());
}

#[test]
fn partial_catalog_preserves_unseen_contributions_until_authoritative_disappearance() {
    let f = Fixture::new();
    fs::write(
        f.workspace
            .join("scratch.noindex/E0005/T0001/disposable/data"),
        vec![1; 8192],
    )
    .unwrap();
    let mut s = RootSession::default();
    let first = f.finish(&mut s, 1_000_000, 4096);
    fs::rename(
        f.workspace.join("scratch.noindex/E0005/T0001"),
        f.temp.path().join("removed"),
    )
    .unwrap();
    let partial = f.cycle(&mut s, 1_300_000, 1);
    assert_eq!(partial.refresh.unwrap().removed, 0);
    assert_eq!(
        partial.rows[4].allocated_bytes,
        first.rows[4].allocated_bytes
    );
    assert!(
        partial.rows[4]
            .provenance
            .as_ref()
            .unwrap()
            .historical_roots
            > 0
    );
    let removed = f.finish(&mut s, 1_300_000, 4096);
    assert!(removed.rows[4].allocated_bytes < first.rows[4].allocated_bytes);
    assert!(removed.refresh.unwrap().removed > 0);
}

#[test]
fn unreadable_catalog_parent_is_not_zero_and_other_categories_still_progress() {
    let f = Fixture::new();
    fs::write(f.repos.join("main/data"), vec![1; 16384]).unwrap();
    let mut s = RootSession::default();
    let first = f.finish(&mut s, 1_000_000, 4096);
    fs::rename(&f.repos, f.temp.path().join("old-repos")).unwrap();
    fs::write(&f.repos, b"not a directory").unwrap();
    fs::create_dir_all(f.workspace.join("artifacts/healthy")).unwrap();
    fs::write(f.workspace.join("artifacts/healthy/data"), vec![2; 8192]).unwrap();
    let failed = f.cycle(&mut s, 1_300_000, 4096);
    assert_eq!(failed.outcome, "failure");
    assert_eq!(
        failed.rows[0].allocated_bytes,
        first.rows[0].allocated_bytes
    );
    assert_eq!(failed.rows[0].observed_at, first.rows[0].observed_at);
    assert_eq!(failed.rows[0].status, "partial");
    assert!(failed.rows[3].allocated_bytes.unwrap() >= 8192);
    assert_eq!(failed.rows[3].status, "complete");
    fs::remove_file(&f.repos).unwrap();
    fs::rename(f.temp.path().join("old-repos"), &f.repos).unwrap();
    let recovered = f.finish(&mut s, 1_600_000, 4096);
    assert_eq!(
        recovered.rows[0].allocated_bytes,
        first.rows[0].allocated_bytes
    );
}

#[test]
fn replacement_and_configuration_changes_cannot_inherit_old_observation_times() {
    let f = Fixture::new();
    fs::write(f.repos.join("main/old"), vec![1; 32768]).unwrap();
    let mut s = RootSession::default();
    f.finish(&mut s, 1_000_000, 4096);
    fs::rename(f.repos.join("main"), f.temp.path().join("old-checkout")).unwrap();
    fs::create_dir_all(f.repos.join("main/.git")).unwrap();
    fs::write(f.repos.join("main/new"), b"new").unwrap();
    let replacement = f.finish(&mut s, 1_300_000, 4096);
    assert!(replacement.refresh.unwrap().refreshed > 0);
    let root = s
        .records
        .values()
        .find(|r| r.desc.path == f.repos.join("main"))
        .unwrap();
    assert_eq!(root.sample.as_ref().unwrap().start, 1_300_000);
    let new_repos = f.temp.path().canonicalize().unwrap().join("other-repos");
    fs::create_dir_all(new_repos.join("other/.git")).unwrap();
    let rebound = s.cycle_at(
        ScanBinding::new(&f.workspace, 1, Some(&new_repos), Some(&f.trees)),
        &AtomicBool::new(false),
        1_600_000,
        Some(4096),
        None,
    );
    assert_eq!(rebound.outcome, "success", "{}", rebound.cause);
    assert!(!s
        .records
        .values()
        .any(|r| r.desc.path == f.repos.join("main")));
}

#[test]
fn reopen_detects_nested_changes_without_root_mtime_and_clock_rollback_refreshes_once() {
    let f = Fixture::new();
    let scratch = f.workspace.join("scratch.noindex/E0005/T0001/disposable");
    let leaf = scratch.join("data");
    fs::write(&leaf, vec![1; 4096]).unwrap();
    let mut s = RootSession::default();
    let first = f.finish(&mut s, 1_000_000, 4096);
    let stamp = fs::metadata(&scratch).unwrap().mtime_nsec();
    fs::write(&leaf, vec![2; 32768]).unwrap();
    fs::write(
        f.workspace.join("epics/E0005-test/T0001-task/checklist.md"),
        "## Status: 🟡 In progress\n",
    )
    .unwrap();
    assert_eq!(fs::metadata(&scratch).unwrap().mtime_nsec(), stamp);
    let reopened = f.finish(&mut s, 1_300_000, 4096);
    assert!(reopened.rows[4].allocated_bytes > first.rows[4].allocated_bytes);
    let rollback = f.finish(&mut s, 1_200_000, 4096);
    assert!(rollback.refresh.as_ref().unwrap().refreshed > 0);
    assert!(rollback.steps < 4096);
    assert_eq!(
        f.finish(&mut s, 1_200_000, 4096).refresh.unwrap().refreshed,
        0
    );
}

#[test]
fn monotonic_root_and_catalog_deadlines_progress_with_unchanged_wall_values() {
    let f = Fixture::new();
    let mut s = RootSession::default();
    f.finish(&mut s, 1_000_000, 4096);
    let key = s
        .records
        .iter()
        .find(|(_, r)| r.desc.path == f.repos.join("main"))
        .map(|(k, _)| k.clone())
        .unwrap();
    let root = s.records.get_mut(&key).unwrap();
    root.age_at_bind = policy::UNKNOWN_AGE as u64 + 1;
    s.catalog_due_mono = Some(
        Instant::now()
            .checked_sub(Duration::from_millis(1))
            .unwrap(),
    );
    let refreshed = f.finish(&mut s, 1_000_000, 4096);
    assert!(refreshed.refresh.unwrap().refreshed > 0);
    assert_eq!(
        f.finish(&mut s, 1_000_000, 4096).refresh.unwrap().refreshed,
        0
    );
}

#[test]
fn final_close_expiry_releases_an_incomplete_cursor_without_rearming_the_episode() {
    let f = Fixture::new();
    let scratch = f.workspace.join("scratch.noindex/E0005/T0001/disposable");
    for i in 0..2048 {
        fs::write(scratch.join(format!("f{i}")), b"allocated").unwrap();
    }
    let checklist = f.workspace.join("epics/E0005-test/T0001-task/checklist.md");
    fs::write(&checklist, "## Status: 🟡 In progress\n").unwrap();
    let mut s = RootSession::default();
    f.finish(&mut s, 1_000_000, 10000);
    fs::write(
        &checklist,
        "## Status: ✅ Done\n**Closed at:** 2026-01-02T00:00:00Z\n",
    )
    .unwrap();
    let attempt = f.cycle(&mut s, 1_300_000, 128);
    assert_eq!(attempt.outcome, "incomplete");
    let root = s
        .records
        .iter()
        .find(|(_, r)| r.desc.path == scratch.parent().unwrap())
        .map(|(k, _)| k.clone())
        .unwrap();
    assert!(s.cursors.iter().any(|w| w.key == root));
    let before = s.records[&root].sample.as_ref().unwrap().end;
    s.records.get_mut(&root).unwrap().final_mono = Some(
        Instant::now()
            .checked_sub(Duration::from_millis(1))
            .unwrap(),
    );
    f.finish(&mut s, 1_300_000, 4096);
    assert!(!s.cursors.iter().any(|w| w.key == root));
    assert_eq!(s.records[&root].sample.as_ref().unwrap().end, before);
    assert!(s.records[&root].policy.final_until.is_none());
    assert_eq!(
        f.finish(&mut s, 1_300_000 + policy::FINAL_WINDOW + 300_001, 4096)
            .refresh
            .unwrap()
            .refreshed,
        0
    );
}

#[test]
fn independent_known_link_demotion_stays_in_the_global_membership_ledger() {
    let f = Fixture::new();
    let source = f.repos.join("main/shared");
    let link = f.trees.join("repo/task/link");
    fs::write(&source, vec![1; 8192]).unwrap();
    fs::hard_link(&source, &link).unwrap();
    let mut s = RootSession::default();
    f.finish(&mut s, 1_000_000, 4096);
    let identity = Node::file(&File::open(&source).unwrap())
        .unwrap()
        .identity();
    fs::remove_file(&link).unwrap();
    let key = s
        .records
        .iter()
        .find(|(_, r)| r.desc.path == f.repos.join("main"))
        .map(|(key, _)| key.clone())
        .unwrap();
    s.records.get_mut(&key).unwrap().policy.dirty = true;
    let next = f.cycle(&mut s, 1_300_000, 4096);
    assert_ne!(next.outcome, "failure");
    let sample = s.records[&key].sample.as_ref().unwrap();
    assert!(sample.shared.iter().any(|m|m.node.identity()==identity),"a globally known shared identity became an opaque nonshared subtotal during independent refresh");
    let directory_bytes = fs::metadata(f.repos.join("main")).unwrap().blocks() * 512
        + fs::metadata(f.repos.join("main/.git")).unwrap().blocks() * 512;
    assert_eq!(sample.non_shared_sample_bytes[0], directory_bytes);
    let settled = f.finish(&mut s, 1_600_000, 4096);
    let reference = f.finish(&mut RootSession::default(), 1_600_000, 4096);
    assert_eq!(
        settled
            .rows
            .iter()
            .map(|r| r.allocated_bytes)
            .collect::<Vec<_>>(),
        reference
            .rows
            .iter()
            .map(|r| r.allocated_bytes)
            .collect::<Vec<_>>()
    );
}

#[test]
fn global_directory_membership_releases_staging_but_preserves_committed_owners() {
    let index = Rc::new(RefCell::new(DirectoryIndex::default()));
    let a: Arc<str> = Arc::from("a");
    let b: Arc<str> = Arc::from("b");
    let mut stage = DirectorySet::bound(index.clone(), a.clone());
    stage.stage((1, 2)).unwrap();
    stage.insert((1, 2));
    index.borrow_mut().replace("a", &[], &[(1, 2)]).unwrap();
    drop(stage);
    let mut other = DirectorySet::bound(index.clone(), b);
    assert_eq!(other.stage((1, 2)), Err("overlapping-root"));
    index.borrow_mut().remove("a", &[(1, 2)]);
    other.stage((1, 2)).unwrap();
    other.insert((1, 2));
    drop(other);
    let again = DirectorySet::bound(index, a);
    again.stage((1, 2)).unwrap();
}

#[test]
fn worktree_hint_requires_current_physical_workspace_task_and_git_registration() {
    let f = Fixture::new();
    let tree = f.trees.join("repo/task");
    let admin = f.repos.join("main/.git/worktrees/task");
    let task = f.workspace.join("epics/E0005-test/T0001-task");
    fs::remove_dir(tree.join(".git")).unwrap();
    fs::create_dir_all(&admin).unwrap();
    fs::write(tree.join(".git"), format!("gitdir: {}\n", admin.display())).unwrap();
    fs::write(
        admin.join("gitdir"),
        format!("{}\n", tree.join(".git").display()),
    )
    .unwrap();
    let identity = |p: &Path| {
        let n = Node::file(&pin(p).unwrap()).unwrap();
        serde_json::json!([
            n.device,
            n.inode,
            libc::S_IFDIR,
            n.birth.map(policy::seconds)
        ])
    };
    let mut data = serde_json::json!({"schemaVersion":1,"exclusive":true,"workspace":f.workspace,"task":"epics/E0005-test/T0001-task","identity":identity(&tree),"registration":identity(&admin),"workspaceIdentity":identity(&f.workspace),"taskIdentity":identity(&task)});
    let receipt = admin.join("pivan-task-owner-v1.json");
    fs::write(&receipt, serde_json::to_vec(&data).unwrap()).unwrap();
    let desc = Descriptor {
        path: tree,
        category: ScanCategory::Worktrees,
        container: false,
        identity: Node::file(&pin(&f.trees.join("repo/task")).unwrap()).unwrap(),
    };
    assert_eq!(
        policy::worktree_task(&desc, &f.workspace, &f.repos),
        Some(task.clone())
    );
    let mut session = RootSession::default();
    f.finish(&mut session, 1_000_000, 4096);
    let epic = task.parent().unwrap();
    assert!(session
        .records
        .values()
        .any(|r| r.desc.path == epic && !r.desc.container));
    assert!(!session.records.values().any(|r| r.desc.path == task));
    for path in [&desc.path, &f.workspace.join("scratch.noindex/E0005/T0001")] {
        let owner = session
            .records
            .values()
            .find(|r| &r.desc.path == path)
            .unwrap();
        assert!(matches!(owner.policy.life, Life::Closed(_)));
    }
    data["workspaceIdentity"][0] = serde_json::json!(u64::MAX - 1);
    fs::write(&receipt, serde_json::to_vec(&data).unwrap()).unwrap();
    assert_eq!(
        policy::worktree_task(&desc, &f.workspace, &f.repos),
        Some(task)
    );
    data["workspaceIdentity"][1] = serde_json::json!(0);
    fs::write(&receipt, serde_json::to_vec(&data).unwrap()).unwrap();
    assert_eq!(policy::worktree_task(&desc, &f.workspace, &f.repos), None);
    fs::remove_file(&receipt).unwrap();
    symlink(f.workspace.join("README.md"), &receipt).unwrap();
    assert_eq!(policy::worktree_task(&desc, &f.workspace, &f.repos), None);
}

#[test]
fn cache_scope_eviction_schema_and_oversized_inputs_are_bounded() {
    use sha2::{Digest, Sha256};
    let f = Fixture::new();
    let base = f.temp.path().canonicalize().unwrap();
    let path = base.join("cache");
    let now = Instant::now();
    let mut last = None;
    for i in 0..5 {
        let workspace = base.join(format!("scope{i}"));
        fs::create_dir(&workspace).unwrap();
        let mut cache = cache::Cache::open(&path, &workspace, None, None).unwrap();
        for _ in 0..2 {
            cache.changed();
            cache
                .checkpoint(&BTreeMap::new(), &AtomicBool::new(false), now)
                .unwrap();
        }
        let slots = fs::read_dir(&path)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|e| e == "cache"))
            .count();
        assert!(slots <= 4);
        last = Some((workspace, cache));
    }
    let (workspace, mut cache) = last.unwrap();
    assert!(cache.load().is_ok());
    for entry in fs::read_dir(&path).unwrap() {
        let p = entry.unwrap().path();
        if !p.extension().is_some_and(|e| e == "cache") {
            continue;
        }
        let original = fs::read(&p).unwrap();
        let scope_len = u32::from_le_bytes(original[48..52].try_into().unwrap()) as usize;
        let mut scope: serde_json::Value =
            serde_json::from_slice(&original[52..52 + scope_len]).unwrap();
        scope["version"] = serde_json::json!(99);
        let scope = serde_json::to_vec(&scope).unwrap();
        let mut payload = u32::try_from(scope.len()).unwrap().to_le_bytes().to_vec();
        payload.extend_from_slice(&scope);
        payload.extend_from_slice(&original[52 + scope_len..]);
        let mut hash = Sha256::new();
        hash.update(&original[8..16]);
        hash.update(&payload);
        let mut bytes = original[..16].to_vec();
        bytes.extend_from_slice(&hash.finalize());
        bytes.extend_from_slice(&payload);
        fs::write(&p, bytes).unwrap();
    }
    let mut incompatible = cache::Cache::open(&path, &workspace, None, None).unwrap();
    assert!(incompatible.load().is_err());
    assert_eq!(incompatible.state, "rejected");
    for entry in fs::read_dir(&path).unwrap() {
        let p = entry.unwrap().path();
        if p.extension().is_some_and(|e| e == "cache") {
            fs::OpenOptions::new()
                .write(true)
                .open(p)
                .unwrap()
                .set_len(64 * 1024 * 1024 + 49)
                .unwrap();
        }
    }
    assert!(incompatible.load().is_err());
    incompatible.changed();
    incompatible
        .checkpoint(&BTreeMap::new(), &AtomicBool::new(false), now)
        .unwrap();
    assert!(incompatible.load().is_ok());
}

#[test]
fn path_pool_and_non_utf8_root_keys_do_not_turn_cache_failure_into_scan_failure() {
    use std::os::unix::ffi::OsStringExt;
    let f = Fixture::new();
    let mut s = RootSession::default();
    let node = Node::file(&pin(&f.workspace).unwrap()).unwrap();
    let mut bounded = false;
    for i in 0..4096 {
        let path = f.workspace.join("x".repeat(2000)).join(format!("r{i}"));
        let result = s.admit(Descriptor {
            path,
            category: ScanCategory::Artifacts,
            container: false,
            identity: node,
        });
        if result.is_err() {
            assert_eq!(result, Err("resource-bound"));
            bounded = true;
            break;
        }
    }
    assert!(bounded);
    assert!(
        s.records
            .values()
            .map(|r| r.desc.path.capacity())
            .sum::<usize>()
            <= MAX_ROOT_PATH_BYTES
    );
    let cache_dir = f.temp.path().canonicalize().unwrap().join("cache");
    let mut actual = RootSession::default();
    let result = actual.cycle_at(
        ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
        &AtomicBool::new(false),
        1_000_000,
        Some(4096),
        Some(&cache_dir),
    );
    assert_eq!(result.outcome, "success");
    assert_eq!(result.refresh.unwrap().cache_state, "persisted");
    let mut records = std::mem::take(&mut actual.records);
    let source = records
        .iter()
        .find(|(_, r)| r.desc.category == ScanCategory::Artifacts)
        .map(|(key, _)| key.clone())
        .unwrap();
    let mut record = records.remove(&source).unwrap();
    let mut keys = Vec::new();
    for byte in [0xfe, 0xff] {
        record.desc.path = f
            .workspace
            .join("artifacts")
            .join(std::ffi::OsString::from_vec(vec![byte]));
        keys.push(record.desc.key());
    }
    assert_ne!(keys[0], keys[1]);
    records.insert(record.desc.key(), record);
    let cached = fs::read_dir(&cache_dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.extension().is_some_and(|e| e == "cache"))
        .unwrap();
    let prior = fs::read(&cached).unwrap();
    let cache = actual.cache.as_mut().unwrap();
    cache.changed();
    assert!(cache
        .checkpoint(&records, &AtomicBool::new(false), Instant::now())
        .is_err());
    assert_eq!(cache.state, "memory-only");
    assert!(cache.write_error);
    assert_eq!(cache.last_error, Some("cache-serialization"));
    assert_eq!(fs::read(cached).unwrap(), prior);
}

#[test]
fn cache_failures_preserve_a_valid_slot_and_interrupted_temps_recover_under_the_lease() {
    let f = Fixture::new();
    let path = f.temp.path().canonicalize().unwrap().join("cache");
    let mut s = RootSession::default();
    let initial = s.cycle_at(
        ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
        &AtomicBool::new(false),
        1_000_000,
        Some(4096),
        Some(&path),
    );
    assert_eq!(initial.outcome, "success");
    let original = fs::read_dir(&path)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.extension().is_some_and(|e| e == "cache"))
        .unwrap();
    let saved = fs::read(&original).unwrap();
    let now = Instant::now();
    let c = s.cache.as_mut().unwrap();
    for (i, point) in ["write", "sync", "rename", "directory-sync"]
        .into_iter()
        .enumerate()
    {
        c.fault.point = Some(point);
        c.changed();
        assert!(c
            .checkpoint(
                &s.records,
                &AtomicBool::new(false),
                now + Duration::from_secs((i as u64 + 1) * 7200)
            )
            .is_err());
        assert_eq!(
            fs::read(&original).unwrap(),
            saved,
            "previous slot changed on {point}"
        );
        let mut reload =
            cache::Cache::open(&path, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
        assert!(reload.load().is_ok());
        assert!(c.write_error);
        assert_eq!(
            c.last_error,
            Some(match point {
                "write" => "cache-write",
                "sync" => "cache-sync",
                "rename" => "cache-rename",
                _ => "cache-directory-sync",
            })
        );
        c.fault.point = None;
        let failure = c.last_error;
        c.checkpoint(
            &s.records,
            &AtomicBool::new(false),
            now + Duration::from_secs((i as u64 + 1) * 7200 + 1),
        )
        .unwrap();
        assert_eq!(c.last_error, failure);
    }
    let base = original
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .get(..64)
        .unwrap();
    let interrupted = path.join(format!("{base}.cache.999999.tmp"));
    fs::write(&interrupted, b"interrupted").unwrap();
    c.fault.point = None;
    c.changed();
    c.checkpoint(
        &s.records,
        &AtomicBool::new(false),
        now + Duration::from_secs(10 * 7200),
    )
    .unwrap();
    assert!(!interrupted.exists());
    assert!(!c.write_error);
    assert_eq!(c.last_error, None);
    let moved = f.temp.path().canonicalize().unwrap().join("old-cache");
    fs::rename(&path, &moved).unwrap();
    fs::create_dir(&path).unwrap();
    c.changed();
    assert!(c
        .checkpoint(
            &s.records,
            &AtomicBool::new(false),
            now + Duration::from_secs(11 * 7200)
        )
        .is_err());
    assert_eq!(c.last_error, Some("cache-binding"));
    assert_eq!(fs::read_dir(&path).unwrap().count(), 0);
}
