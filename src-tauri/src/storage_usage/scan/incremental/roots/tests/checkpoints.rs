use super::*;

// Count-derived, wide-number observations; never read an operator inventory.
fn inventory(
    f: &Fixture,
    roots: usize,
    directories: usize,
    identities: usize,
) -> BTreeMap<String, Record> {
    let mut session = RootSession::default();
    f.finish(&mut session, 1_800_000_000_000, 10000);
    let template = serde_json::to_vec(
        session
            .records
            .values()
            .find(|r| !r.desc.container)
            .unwrap(),
    )
    .unwrap();
    let mut records = BTreeMap::new();
    for i in 0..roots {
        let mut r: Record = serde_json::from_slice(&template).unwrap();
        r.desc.path = f.repos.join(format!(
            "checkout-{i:04}-{}",
            "representative-path-".repeat(9)
        ));
        r.desc.category = 0;
        r.desc.container = false;
        r.desc.identity.device = u64::MAX - 7;
        r.desc.identity.inode = u64::MAX - i as u64;
        let sample = r.sample.as_mut().unwrap();
        sample.identity = r.desc.identity;
        sample.start = 1_799_999_990_000 + i as i64;
        sample.end = sample.start + 237;
        sample.sequence = (roots - i) as u64;
        sample.non_shared_sample_bytes = [4096, 0, 0, 0, 0, 0];
        sample.clock_changed = i % 11 == 0;
        sample.churn = i % 7 == 0;
        sample.directories = (i..directories)
            .step_by(roots)
            .map(|n| (u64::MAX - 7, 1_000_000_000_000 + n as u64))
            .collect();
        sample.shared = (i..identities * 2)
            .step_by(roots)
            .map(|n| {
                let id = if n < identities {
                    n
                } else {
                    (n - identities + 1) % identities
                }; // second observation belongs to another root
                Membership {
                    node: Node {
                        device: u64::MAX - 3,
                        inode: 8_000_000_000_000 + id as u64,
                        blocks: Some(4096 + (n % 83) as u64 * 512),
                        links: 2 + n as u64 % 13,
                        directory: false,
                        regular: id % 17 != 0,
                        stamp: [
                            1_799_999_999,
                            987_654_321,
                            1_799_999_997,
                            123_456_789,
                            n as i64,
                        ],
                        birth: Some([1_700_000_000 + (id % 29) as i64, 999_999_999]),
                    },
                    category: n % 6,
                    uncertain: id % 53 == 0,
                }
            })
            .collect();
        r.policy.life = Life::Closed("2026-11-04T21:00:00+00:00".into());
        r.policy.final_episode = Some("2026-11-04T21:00:00+00:00".into());
        r.policy.final_until = Some(1_800_000_123_456);
        r.policy.selected = i as u64;
        r.error = (i % 19 == 0).then_some(RootFailure::IoError);
        r.last_attempt = Some(1_800_000_000_000);
        r.retry_at = Some(1_800_000_300_000);
        records.insert(r.desc.key(), r);
    }
    records
}

#[test]
fn scalable_checkpoint_roundtrip() {
    let f = Fixture::new();
    let path = f._temp.path().canonicalize().unwrap().join("cache");
    for (roots, dirs, shared) in [(2539, 262144, 18287), (4096, 262144, 65536), (1, 262144, 0)] {
        let records = inventory(&f, roots, dirs, shared);
        let reference = serde_json::to_value(&records).unwrap();
        let mut cache =
            cache::Cache::open(&path, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
        cache.changed();
        let start = Instant::now();
        cache
            .checkpoint(&records, &AtomicBool::new(false), Instant::now())
            .unwrap();
        let write_us = start.elapsed().as_micros();
        assert_eq!(cache.state, "persisted");
        let mut fresh =
            cache::Cache::open(&path, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
        let start = Instant::now();
        let loaded = fresh.load().unwrap();
        let read_us = start.elapsed().as_micros();
        assert_eq!(fresh.state, "loaded");
        assert!(
            serde_json::to_value(&loaded).unwrap() == reference,
            "round-trip mismatch roots={roots} dirs={dirs} shared={shared}"
        );
        assert!(loaded
            .values()
            .all(|r| !r.admitted && r.sampled_mono.is_none()));
        eprintln!("T1595 roundtrip roots={roots} dirs={dirs} shared={shared} checkpoint_us={write_us} load_us={read_us}");
    }
}

// Explicit multi-process native smoke entry. The caller supplies a fresh disposable
// root; separate seed/reload/recover invocations exercise the real filesystem owner.
#[test]
#[ignore = "requires an explicit isolated smoke root and phase"]
fn native_checkpoint_process_smoke() {
    let root = PathBuf::from(std::env::var_os("PIVAN_STORAGE_SMOKE_ROOT").expect("isolated root"));
    let phase = std::env::var("PIVAN_STORAGE_SMOKE_PHASE").unwrap();
    let workspace = root.join("workspace");
    let repos = root.join("repos");
    let trees = root.join("trees");
    let cache_path = root.join("cache");
    let flag = AtomicBool::new(false);
    let now = 1_800_000_000_000;
    if phase == "seed" {
        for path in [
            workspace.join("epics"),
            workspace.join("artifacts"),
            workspace.join("tmp"),
            trees.clone(),
        ] {
            fs::create_dir_all(path).unwrap();
        }
        for i in 0..32 {
            fs::create_dir_all(repos.join(format!("repo{i:02}/.git"))).unwrap();
            for j in 0..32 {
                let path = repos.join(format!("repo{i:02}/directory{j:02}"));
                fs::create_dir(&path).unwrap();
                fs::write(path.join("allocated"), vec![1; 4096]).unwrap();
            }
        }
        fs::hard_link(
            repos.join("repo00/directory00/allocated"),
            repos.join("repo01/shared"),
        )
        .unwrap();
        fs::hard_link(
            repos.join("repo00/directory00/allocated"),
            workspace.join("tmp/shared"),
        )
        .unwrap();
    }
    if phase == "recover" {
        let newest = fs::read_dir(&cache_path)
            .unwrap()
            .filter_map(|e| {
                let path = e.unwrap().path();
                if path.extension().is_none_or(|e| e != "cache") {
                    return None;
                }
                let bytes = fs::read(&path).unwrap();
                Some((u64::from_le_bytes(bytes[8..16].try_into().unwrap()), path))
            })
            .max()
            .unwrap()
            .1;
        fs::write(newest, b"interrupted checkpoint").unwrap();
    }
    let mut session = RootSession::default();
    let cycle = session.cycle_at(
        &workspace,
        77,
        Some(&repos),
        Some(&trees),
        &flag,
        now + if phase == "seed" { 0 } else { 1000 },
        Some(100000),
        Some(&cache_path),
    );
    assert_eq!(cycle.outcome, "success", "{}", cycle.cause);
    let facts = cycle.refresh.as_ref().unwrap();
    assert!(matches!(facts.cache_state, "persisted" | "loaded"));
    let key = session
        .records
        .iter()
        .find(|(_, r)| r.desc.path == repos.join("repo00"))
        .unwrap()
        .0
        .clone();
    let observation = serde_json::to_vec(session.records[&key].sample.as_ref().unwrap()).unwrap();
    if phase == "seed" {
        fs::write(root.join("oracle.json"), &observation).unwrap();
        let cache = session.cache.as_mut().unwrap();
        cache.changed();
        cache
            .checkpoint(&session.records, &flag, Instant::now())
            .unwrap();
    } else {
        assert_eq!(facts.refreshed, 0);
        assert!(facts.reused >= 32);
        assert_eq!(observation, fs::read(root.join("oracle.json")).unwrap());
        assert!(session.records[&key].admitted);
    }
    if phase == "recover" {
        let old_identity = session.records[&key].desc.identity;
        fs::rename(repos.join("repo00"), root.join("retired-repo00")).unwrap();
        fs::create_dir_all(repos.join("repo00/.git")).unwrap();
        fs::write(repos.join("repo00/new"), vec![2; 8192]).unwrap();
        let replaced = session.cycle_at(
            &workspace,
            77,
            Some(&repos),
            Some(&trees),
            &flag,
            now + 601000,
            Some(100000),
            Some(&cache_path),
        );
        assert_eq!(replaced.outcome, "success");
        assert!(!session.records[&key]
            .desc
            .identity
            .same_directory(old_identity));
        assert_eq!(
            session.records[&key].sample.as_ref().unwrap().end,
            now + 601000
        );
        let sample = session.records[&key].sample.as_ref().unwrap();
        assert!(sample.shared.is_empty());
        assert!(aggregate(
            session
                .records
                .iter()
                .filter_map(|(k, r)| r.sample.as_ref().map(|s| (k.as_str(), s)))
        )
        .is_ok());
    }
    eprintln!("T1595 native process smoke phase={phase}: roots={} steps={} refreshed={} reused={} cache={} shared={} recovery_and_replacement={}", session.records.len(), cycle.steps, facts.refreshed, facts.reused, facts.cache_state, cycle.shared_inodes, phase == "recover");
}

#[test]
fn checkpoint_resource_envelope() {
    let f = Fixture::new();
    let records = inventory(&f, 4096, 262144, 65536);
    let path = f._temp.path().canonicalize().unwrap().join("cache");
    let mut cache =
        cache::Cache::open(&path, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
    cache.changed();
    cache
        .checkpoint(&records, &AtomicBool::new(false), Instant::now())
        .unwrap();
    let loaded = cache.load().unwrap();
    let reference = aggregate(
        records
            .iter()
            .map(|(k, r)| (k.as_str(), r.sample.as_ref().unwrap())),
    )
    .unwrap();
    let result = aggregate(
        loaded
            .iter()
            .map(|(k, r)| (k.as_str(), r.sample.as_ref().unwrap())),
    )
    .unwrap();
    assert_eq!(reference.bytes, result.bytes);
    assert_eq!(reference.uncertain, result.uncertain);
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    assert_eq!(unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) }, 0);
    eprintln!("T1595 isolated full-envelope checkpoint/load process: peak_rss_os_units={} os={} records={} memberships=131072 directories=262144; process RSS is not a whole-app or owner-allocation certificate", usage.ru_maxrss, std::env::consts::OS, loaded.len());
}

#[test]
fn checkpoint_composition_measurements() {
    let f = Fixture::new();
    for (label, roots, dirs, shared) in [
        ("metadata", 2539, 0, 0),
        ("directories", 2539, 262144, 0),
        ("shared", 2539, 0, 18287),
        ("combined", 2539, 262144, 18287),
        ("envelope", 4096, 262144, 65536),
    ] {
        let records = inventory(&f, roots, dirs, shared);
        assert!(aggregate(
            records
                .iter()
                .map(|(k, r)| (k.as_str(), r.sample.as_ref().unwrap()))
        )
        .is_ok());
        let start = Instant::now();
        let legacy = serde_json::to_vec(&records).unwrap();
        eprintln!("T1595 baseline {label}: roots={roots} dirs={dirs} identities={shared} memberships={} json_bytes={} encode_us={}", shared * 2, legacy.len(), start.elapsed().as_micros());
        if label == "combined" {
            assert!(legacy.len() > 8 * 1024 * 1024);
        }
        drop(legacy);
        let cache = cache::Cache::open(
            &f._temp.path().canonicalize().unwrap().join("metrics-cache"),
            &f.workspace,
            Some(&f.repos),
            Some(&f.trees),
        )
        .unwrap();
        cache.measure(&records);
    }
}
