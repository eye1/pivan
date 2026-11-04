use super::*;

#[test]
fn valid_high_identity_count_persists_and_keeps_the_previous_slot() {
    let f = Fixture::new();
    let path = f._temp.path().canonicalize().unwrap().join("cache");
    let mut s = RootSession::default();
    let initial = s.cycle_at(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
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
    sample.shared = (0..65_536)
        .map(|i| Membership {
            node: Node {
                inode: i + 1,
                device: u64::MAX,
                directory: false,
                regular: true,
                links: 2,
                ..sample.identity
            },
            category: 0,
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
    // Genuinely outside the admitted global directory pool; fail before disk mutation.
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
    // Saturate the real committed-index admission seam, not a process/RSS guess.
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
        assert_eq!(cycle.outcome, "failure");
        let diagnostic = cycle
            .refresh
            .unwrap()
            .diagnostics
            .into_iter()
            .find(|d| d.root_id == key.chars().take(20).collect::<String>())
            .unwrap();
        assert_eq!(diagnostic.cause, "resource-bound");
        assert_eq!(diagnostic.stage, Some("commit"));
        assert_eq!(diagnostic.resource_limit, Some("accounting"));
        assert_eq!(s.records[&key].sample.as_ref().unwrap().end, old);
        assert_eq!(s.records[&peer].sample.as_ref().unwrap().end, now);
        let retained = f.cycle(&mut s, now + 1, 4096);
        assert_ne!(retained.outcome, "success");
        assert!(retained.rows[0].reasons.contains(&"resource-bound"));
        assert!(!s.records[&key].selectable(now + 1, Instant::now()));
    }
    s.directory_index.borrow_mut().remove("pressure", &pressure);
    let recovered = f.finish(&mut s, 1_000_000 + 4 * 86_400_001, 4096);
    assert!(recovered.refresh.unwrap().diagnostics.is_empty());
    assert!(s.records[&key].sample.as_ref().unwrap().end > old);
    // Cancel releases staged streams; neither failure nor cancellation removes committed samples.
    let cancelled = s.cycle_at(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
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
        walk.walker.directory_limit = Some(1); // root consumes the one admitted slot
        let result = walk.walker.cycle_with_budget(
            &f.workspace,
            1,
            Some(&f.repos),
            Some(&f.trees),
            &AtomicBool::new(false),
            4096,
            Duration::from_secs(2),
        );
        assert_eq!(result.outcome, "failure");
        assert_eq!(result.cause, "resource-bound");
        assert_eq!(walk.walker.resource_limit, Some("directories"));
        drop(walk); // next start must not inherit staged recognition
    }
    let mut walk = s.start(&key, 1_000_002).unwrap();
    let result = walk.walker.cycle_with_budget(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
        &AtomicBool::new(false),
        4096,
        Duration::from_secs(2),
    );
    assert_eq!(result.outcome, "success");
}
