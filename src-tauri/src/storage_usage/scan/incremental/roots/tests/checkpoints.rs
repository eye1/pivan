use super::*;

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
        r.desc.category = ScanCategory::MainRepos;
        r.desc.container = false;
        r.desc.identity.device = u64::MAX - 7;
        r.desc.identity.inode = u64::MAX - i as u64;
        let sample = r.sample.as_mut().unwrap();
        sample.identity = r.desc.identity;
        sample.start = 1_799_999_990_000 + i64::try_from(i).unwrap();
        sample.end = sample.start + 237;
        sample.sequence = (roots - i) as u64;
        sample.non_shared_sample_bytes = [4096, 0, 0, 0, 0, 0].into();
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
                };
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
                            i64::try_from(n).unwrap(),
                        ],
                        birth: Some([1_700_000_000 + i64::try_from(id % 29).unwrap(), 999_999_999]),
                    },
                    category: ScanCategory::ALL[n % 6],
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
    let path = f.temp.path().canonicalize().unwrap().join("cache");
    for (roots, dirs, shared) in [
        (16, 0, 0),
        (16, 32, 0),
        (16, 0, 32),
        (MAX_ROOTS, 4_096, 1_024),
        (1, 4_096, 0),
    ] {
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
        if roots == MAX_ROOTS {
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
        }
        eprintln!("T1595 roundtrip roots={roots} dirs={dirs} shared={shared} checkpoint_us={write_us} load_us={read_us}");
    }
}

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
            workspace.join("scratch.noindex"),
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
            workspace.join("scratch.noindex/shared"),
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
    check_checkpoint_cycle_smoke(
        &mut session,
        &repos,
        &trees,
        &workspace,
        &flag,
        now,
        &phase,
        &root,
        &cache_path,
    );
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_checkpoint_cycle_smoke(
    session: &mut RootSession,
    repos: &Path,
    trees: &Path,
    workspace: &Path,
    flag: &AtomicBool,
    now: u64,
    phase: &str,
    root: &Path,
    cache_path: &Path,
) {
    let cycle = session.cycle_at(
        ScanBinding::new(workspace, 77, Some(repos), Some(trees)),
        flag,
        i64::try_from(now).unwrap() + if phase == "seed" { 0 } else { 1000 },
        Some(100000),
        Some(cache_path),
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
            .checkpoint(&session.records, flag, Instant::now())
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
            ScanBinding::new(workspace, 77, Some(repos), Some(trees)),
            flag,
            i64::try_from(now).unwrap() + 601000,
            Some(100000),
            Some(cache_path),
        );
        assert_eq!(replaced.outcome, "success");
        assert!(!session.records[&key]
            .desc
            .identity
            .same_directory(old_identity));
        assert_eq!(
            session.records[&key].sample.as_ref().unwrap().end,
            i64::try_from(now).unwrap() + 601000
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
