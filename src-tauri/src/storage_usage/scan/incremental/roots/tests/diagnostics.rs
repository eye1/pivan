use super::*;

#[test]
fn valid_high_identity_count_persists_and_keeps_the_previous_slot() {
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
    let sample = s
        .records
        .values_mut()
        .find(|r| r.desc.path == f.repos.join("main"))
        .unwrap()
        .sample
        .as_mut()
        .unwrap();
    sample.shared = (0..65_537)
        .map(|i| Membership {
            node: Node {
                inode: i + 1,
                device: u64::MAX,
                directory: false,
                regular: true,
                links: 2,
                ..sample.identity
            },
            category: ScanCategory::MainRepos,
            uncertain: false,
        })
        .collect();
    assert!(aggregate(
        s.records
            .iter()
            .filter_map(|(key, r)| r.sample.as_ref().map(|s| (key.as_str(), s)))
    )
    .is_ok());
    let cache = s.cache.as_mut().unwrap();
    cache.changed();
    cache
        .checkpoint(&s.records, &AtomicBool::new(false), Instant::now())
        .unwrap();
    assert_eq!(cache.last_error, None);
    assert_eq!(cache.state, "persisted");
    assert_eq!(fs::read(&original).unwrap(), saved);
    let mut reload =
        cache::Cache::open(&path, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
    let loaded = reload.load().unwrap();
    assert_eq!(
        serde_json::to_value(&loaded).unwrap(),
        serde_json::to_value(&s.records).unwrap()
    );
    s.records
        .values_mut()
        .next()
        .unwrap()
        .sample
        .as_mut()
        .unwrap()
        .directories = vec![(u64::MAX, 1); MAX_DIRECTORY_IDS + 1];
    let before: Vec<_> = fs::read_dir(&path)
        .unwrap()
        .map(|e| {
            let p = e.unwrap().path();
            (p.clone(), fs::read(p).unwrap())
        })
        .collect();
    cache.changed();
    assert_eq!(
        cache.checkpoint(&s.records, &AtomicBool::new(false), Instant::now()),
        Err("cache-payload-bound")
    );
    assert_eq!(cache.last_error, Some("cache-payload-bound"));
    assert_eq!(cache.state, "memory-only");
    for (p, bytes) in before {
        assert_eq!(fs::read(p).unwrap(), bytes);
    }
    let mut recovery =
        cache::Cache::open(&path, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
    assert_eq!(
        serde_json::to_value(recovery.load().unwrap()).unwrap(),
        serde_json::to_value(loaded).unwrap()
    );
}

#[test]
fn repeated_committed_directory_pressure_retains_errors_but_allows_peer_refresh_and_recovery() {
    let f = Fixture::new();
    let mut s = RootSession::default();
    f.finish(&mut s, 1_000_000, 4096);
    let key = s
        .records
        .iter()
        .find(|(_, r)| r.desc.path == f.repos.join("main"))
        .unwrap()
        .0
        .clone();
    let peer = s
        .records
        .iter()
        .find(|(_, r)| r.desc.path == f.trees.join("repo/task"))
        .unwrap()
        .0
        .clone();
    let old = s.records[&key].sample.as_ref().unwrap().end;
    let committed = s
        .records
        .values()
        .filter_map(|r| r.sample.as_ref())
        .map(|v| v.directories.len())
        .sum::<usize>();
    let pressure: Vec<_> = (0..MAX_DIRECTORY_IDS - committed)
        .map(|i| (u64::MAX, i as u64))
        .collect();
    s.directory_index
        .borrow_mut()
        .replace("pressure", &[], &pressure)
        .unwrap();
    fs::create_dir(f.repos.join("main/new-directory")).unwrap();
    for n in 1..=3 {
        let now = 1_000_000 + n * 86_400_001;
        s.records.get_mut(&key).unwrap().policy.dirty = true;
        s.records.get_mut(&peer).unwrap().policy.dirty = true;
        let cycle = f.cycle(&mut s, now, 4096);
        assert_eq!(cycle.outcome, "incomplete");
        let facts = cycle.refresh.unwrap();
        assert_eq!((facts.pending, facts.failed, facts.warned), (0, 1, 1));
        let diagnostic = facts
            .diagnostics
            .into_iter()
            .find(|d| d.root_id == key.chars().take(20).collect::<String>())
            .unwrap();
        assert_eq!(diagnostic.cause, DIRECTORIES_FULL);
        assert_eq!(diagnostic.stage, Some("commit"));
        assert_eq!(diagnostic.resource_limit, Some("accounting"));
        assert_eq!(s.records[&key].sample.as_ref().unwrap().end, old);
        assert_eq!(s.records[&peer].sample.as_ref().unwrap().end, now);
        let retained = f.cycle(&mut s, now + 1, 4096);
        assert_ne!(retained.outcome, "success");
        assert!(retained.rows[0].reasons.contains(&DIRECTORIES_FULL));
        assert!(!s.records[&key].selectable(now + 1, Instant::now()));
    }
    s.directory_index.borrow_mut().remove("pressure", &pressure);
    let recovered = f.finish(&mut s, 1_000_000 + 4 * 86_400_001, 4096);
    assert!(recovered.refresh.unwrap().diagnostics.is_empty());
    assert!(s.records[&key].sample.as_ref().unwrap().end > old);
    let cancelled = s.cycle_at(
        ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
        &AtomicBool::new(true),
        400_000_000,
        Some(4),
        None,
    );
    assert_eq!(cancelled.outcome, "cancelled");
    assert!(s.cursors.is_empty());
    assert!(s.records[&key].sample.is_some());
}

#[test]
fn more_than_the_former_directory_cap_commits_and_reloads() {
    let f = Fixture::new();
    let cache_dir = f.temp.path().canonicalize().unwrap().join("cache");
    let mut s = RootSession::default();
    let run = |session: &mut RootSession, now| {
        session.cycle_at(
            ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
            &AtomicBool::new(false),
            now,
            Some(4096),
            Some(&cache_dir),
        )
    };
    assert_eq!(run(&mut s, 1_000_000).outcome, "success");
    for (device, path) in [
        (u64::MAX, f.repos.join("main")),
        (u64::MAX - 1, f.trees.join("repo/task")),
    ] {
        let (key, record) = s.records.iter().find(|(_, r)| r.desc.path == path).unwrap();
        let key = key.clone();
        let mut sample = record.sample.clone().unwrap();
        sample
            .directories
            .extend((0..150_000).map(|id| (device, id)));
        s.commit(&key, sample, 1_000_001, Instant::now()).unwrap();
    }
    let cache = s.cache.as_mut().unwrap();
    cache.changed();
    cache
        .checkpoint(&s.records, &AtomicBool::new(false), Instant::now())
        .unwrap();
    let mut reloaded = RootSession::default();
    assert_eq!(run(&mut reloaded, 1_000_002).outcome, "success");
    let directories: usize = reloaded
        .records
        .values()
        .filter_map(|r| r.sample.as_ref())
        .map(|s| s.directories.len())
        .sum();
    assert!(directories >= 300_000);
}

#[test]
fn previous_task_layout_checkpoint_does_not_delay_first_measurement() {
    let f = Fixture::new();
    let cache_dir = f.temp.path().canonicalize().unwrap().join("cache");
    let mut previous = RootSession::default();
    f.finish(&mut previous, 1_000_000, 4096);
    let scratch = f.workspace.join("scratch.noindex/E0005/T0001");
    let failed = previous
        .records
        .values_mut()
        .find(|r| r.desc.path == scratch)
        .unwrap();
    failed.sample = None;
    failed.fail("resource-bound", 1_000_000, Instant::now());
    let mut legacy =
        cache::Cache::open(&cache_dir, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
    legacy.use_previous_task_layout();
    legacy.changed();
    legacy
        .checkpoint(&previous.records, &AtomicBool::new(false), Instant::now())
        .unwrap();
    assert!(legacy.load().unwrap().values().any(|r| r.error.is_some()));

    let mut updated = RootSession::default();
    let cycle = updated.cycle_at(
        ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
        &AtomicBool::new(false),
        1_001_000,
        Some(4096),
        Some(&cache_dir),
    );
    assert_eq!(cycle.outcome, "success");
    let sample = updated
        .records
        .values()
        .find(|r| r.desc.path == scratch)
        .unwrap();
    assert_eq!(sample.sample.as_ref().unwrap().end, 1_001_000);
    assert!(sample.error.is_none());
}

#[test]
fn the_first_transient_cause_alone_is_not_a_warning() {
    for (cause, warns) in [
        ("io-error", false),
        ("filesystem-changed", false),
        ("resource-bound", true),
        ("depth-bound", true),
        ("numeric-overflow", true),
        ("unsafe-or-unreadable", true),
        ("unsafe-descendant", true),
        ("device-changed", true),
        ("overlapping-root", true),
    ] {
        let error = RootFailure::from_reason(cause);
        assert_eq!(error.warns(), warns, "{cause}");
        assert!(error.after_previous_failure().warns(), "{cause}");
        assert_eq!(error.after_previous_failure().reason(), cause);
    }
}

#[test]
fn a_first_file_change_is_diagnostic_and_a_failed_retry_warns_after_reload() {
    let f = Fixture::new();
    let cache_dir = f.temp.path().canonicalize().unwrap().join("cache");
    let run = |session: &mut RootSession, now| {
        session.cycle_at(
            ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
            &AtomicBool::new(false),
            now,
            Some(4096),
            Some(&cache_dir),
        )
    };
    let mut s = RootSession::default();
    run(&mut s, 1_000_000);
    let root = f.repos.join("main");
    let lease = crate::workspace_ops::begin_storage_change(&root, &root).unwrap();
    let first = run(&mut s, 1_300_000);
    assert_eq!(first.outcome, "incomplete");
    let first = first.refresh.unwrap();
    assert_eq!((first.pending, first.failed, first.warned), (0, 1, 0));
    assert_eq!(first.diagnostics[0].cause, "filesystem-changed");
    let mut reloaded = RootSession::default();
    let next = run(&mut reloaded, 1_600_000).refresh.unwrap();
    assert_eq!((next.pending, next.failed, next.warned), (0, 1, 1));
    assert_eq!(next.warning_cause, Some("filesystem-changed"));
    drop(lease);
    let recovered = run(&mut RootSession::default(), 1_900_000);
    assert_eq!(recovered.outcome, "success");
    assert_eq!(recovered.refresh.unwrap().failed, 0);
}

#[test]
fn diagnostics_truncation_does_not_change_failed_or_waiting_counts() {
    let f = Fixture::new();
    for i in 0..12 {
        fs::create_dir(f.workspace.join(format!("artifacts/{i}"))).unwrap();
    }
    let mut s = RootSession::default();
    f.finish(&mut s, 1_000_000, 4096);
    let split = f.cycle(&mut s, 1_300_000, 1);
    assert_eq!(split.outcome, "incomplete");
    assert_eq!(split.refresh.unwrap().warned, 0);
    for record in s.records.values_mut() {
        if !record.desc.container && record.desc.category == ScanCategory::Artifacts {
            record.fail("resource-bound", 1_300_000, Instant::now());
        }
        if record.desc.path == f.repos.join("main") {
            record.policy.dirty = true;
        }
    }
    let r = f.cycle(&mut s, 1_300_000, 0).refresh.unwrap();
    assert_eq!((r.pending, r.failed, r.warned), (1, 12, 12));
    assert_eq!(r.diagnostics.len(), 8);
    assert_eq!(r.warning_cause, Some("resource-bound"));
}

#[test]
fn too_many_measurement_folders_is_a_listing_failure() {
    let f = Fixture::new();
    for i in 0..=MAX_ROOTS {
        fs::create_dir(f.workspace.join(format!("artifacts/{i}"))).unwrap();
    }
    let c = f.cycle(&mut RootSession::default(), 1_000_000, MAX_ROOTS + 80);
    assert_eq!(c.outcome, "failure");
    assert_eq!(c.cause, "folder-count-bound");
    assert_eq!(c.refresh.unwrap().failed, 0);
}

#[test]
fn walker_reports_the_bound_without_changing_the_failure_cause() {
    let f = Fixture::new();
    let mut s = RootSession::default();
    f.finish(&mut s, 1_000_000, 4096);
    let key = s
        .records
        .iter()
        .find(|(_, r)| r.desc.path == f.repos.join("main"))
        .unwrap()
        .0
        .clone();
    for _ in 0..3 {
        let mut walk = s.start(&key, 1_000_001).unwrap();
        walk.walker.directory_limit = Some(1);
        let result = walk.walker.cycle_with_budget(
            ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
            &AtomicBool::new(false),
            4096,
            Duration::from_secs(2),
        );
        assert_eq!(result.outcome, "failure");
        assert_eq!(result.cause, "resource-bound");
        assert_eq!(walk.walker.resource_limit, Some("directories"));
        drop(walk);
    }
    let mut walk = s.start(&key, 1_000_002).unwrap();
    let result = walk.walker.cycle_with_budget(
        ScanBinding::new(&f.workspace, 1, Some(&f.repos), Some(&f.trees)),
        &AtomicBool::new(false),
        4096,
        Duration::from_secs(2),
    );
    assert_eq!(result.outcome, "success");
}
