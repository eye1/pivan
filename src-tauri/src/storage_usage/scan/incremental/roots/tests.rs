use super::*;
use std::fs;
use std::os::unix::fs::MetadataExt;
#[cfg(test)]
mod categories;
#[cfg(test)]
mod checkpoints;
#[cfg(test)]
mod diagnostics;
#[cfg(test)]
mod invalidation;
#[cfg(test)]
mod owner_invalidation;
#[cfg(test)]
mod recovery;

struct Fixture {
    _temp: tempfile::TempDir,
    workspace: PathBuf,
    repos: PathBuf,
    trees: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let f = Self {
            workspace: root.join("workspace"),
            repos: root.join("repos"),
            trees: root.join("trees"),
            _temp: temp,
        };
        for p in [
            f.workspace.join("epics/E0005-test/T0001-task"),
            f.workspace.join("tmp/E0005/T0001/disposable"),
            f.workspace.join("artifacts"),
            f.repos.join("main/.git"),
            f.trees.join("repo/task/.git"),
        ] {
            fs::create_dir_all(p).unwrap();
        }
        fs::write(
            f.workspace.join("epics/E0005-test/T0001-task/checklist.md"),
            "## Status: ✅ Done\n**Closed at:** 2026-01-01T00:00:00Z\n",
        )
        .unwrap();
        f
    }
    fn cycle(&self, s: &mut RootSession, now: i64, budget: usize) -> Cycle {
        s.cycle_at(
            &self.workspace,
            1,
            Some(&self.repos),
            Some(&self.trees),
            &AtomicBool::new(false),
            now,
            Some(budget),
            None,
        )
    }
    fn finish(&self, s: &mut RootSession, now: i64, budget: usize) -> Cycle {
        for _ in 0..2000 {
            let c = self.cycle(s, now, budget);
            assert_ne!(c.outcome, "failure", "{}", c.cause);
            if c.outcome == "success" {
                return c;
            }
        }
        panic!("fixture did not finish");
    }
}
#[test]
fn closed_scratch_child_deletion_remeasures_surviving_evidence_before_ttl() {
    let f = Fixture::new();
    let root = f.workspace.join("tmp/E0005/T0001");
    let disposable = root.join("disposable");
    fs::write(disposable.join("payload"), vec![1; 32768]).unwrap();
    fs::create_dir(root.join("evidence")).unwrap();
    fs::write(root.join("evidence/keep"), vec![2; 8192]).unwrap();
    let identity = fs::metadata(&root).unwrap().ino();
    let mut s = RootSession::default();
    let cold = f.finish(&mut s, 1_000_000, 10000);
    f.finish(&mut s, 1_000_000 + policy::FINAL_WINDOW + 1, 10000);
    let before = f.finish(&mut s, 3_100_000, 10000);
    assert!(cold.rows[4].allocated_bytes.unwrap() >= 32768);
    fs::remove_dir_all(&disposable).unwrap();
    assert_eq!(fs::metadata(&root).unwrap().ino(), identity);
    assert_eq!(fs::read(root.join("evidence/keep")).unwrap(), vec![2; 8192]);
    let after = f.cycle(&mut s, 3_400_000, 10000);
    eprintln!(
        "child deletion: before={:?} after={:?} steps={} refreshed={:?}",
        before.rows[4].allocated_bytes,
        after.rows[4].allocated_bytes,
        after.steps,
        after.refresh.as_ref().map(|r| r.refreshed)
    );
    assert_eq!(after.outcome, "success");
    assert_eq!(after.rows[4].allocated_bytes, Some(0));
    let expected_other: u64 = [
        f.workspace.join("tmp"),
        f.workspace.join("tmp/E0005"),
        root.clone(),
        root.join("evidence"),
        root.join("evidence/keep"),
    ]
    .iter()
    .map(|p| fs::symlink_metadata(p).unwrap().blocks() * 512)
    .sum();
    assert_eq!(after.rows[5].allocated_bytes, Some(expected_other));
}

#[test]
fn root_coverage_reuse_removal_and_shared_transfer_match_reference() {
    let f = Fixture::new();
    let source = f.repos.join("main/shared");
    fs::write(&source, vec![1; 8192]).unwrap();
    fs::hard_link(&source, f.workspace.join("tmp/E0005/T0001/disposable/link")).unwrap();
    fs::write(f.workspace.join("tmp/loose"), vec![2; 4096]).unwrap();
    fs::create_dir_all(f.workspace.join("tmp/noncanonical/build")).unwrap();
    fs::write(f.workspace.join("tmp/noncanonical/build/f"), vec![3; 4096]).unwrap();
    let mut s = RootSession::default();
    let cold = f.finish(&mut s, 1_000_000, 7);
    // Resolve hints deferred by the deliberately tiny bootstrap budget, including
    // its one final-close opportunity, before asserting stable maintenance.
    f.finish(&mut s, 1_000_000, 4096);
    let disposable_directory = fs::metadata(f.workspace.join("tmp/E0005/T0001/disposable"))
        .unwrap()
        .blocks()
        * 512;
    assert_eq!(cold.rows[4].allocated_bytes, Some(disposable_directory)); // earlier Main owns link
    let shared_bytes = fs::metadata(&source).unwrap().blocks() * 512;
    let warm = f.finish(&mut s, 1_001_000, 4096);
    assert_eq!(cold.rows[0].allocated_bytes, warm.rows[0].allocated_bytes);
    assert!(warm.refresh.as_ref().unwrap().refreshed == 0);
    let old = s
        .records
        .values()
        .find(|r| r.desc.path == f.repos.join("main"))
        .unwrap()
        .sample
        .as_ref()
        .unwrap()
        .end;
    assert_eq!(old, 1_000_000);
    fs::remove_file(&source).unwrap();
    fs::remove_dir_all(f.repos.join("main")).unwrap();
    let removed = f.finish(&mut s, 1_300_000, 4096);
    assert_eq!(
        removed.rows[4].allocated_bytes,
        Some(shared_bytes + disposable_directory)
    );
    assert!(removed.refresh.unwrap().removed > 0);
}
#[test]
fn cache_reload_preserves_times_and_corruption_contention_and_aliases_are_bounded() {
    use std::io::Write;
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    let path = f._temp.path().canonicalize().unwrap().join("cache");
    let mut first = RootSession::default();
    let cold = first.cycle_at(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
        &AtomicBool::new(false),
        1_000_000,
        Some(10000),
        Some(&path),
    );
    assert_eq!(cold.outcome, "success");
    assert_eq!(cold.refresh.unwrap().cache_state, "persisted");
    let original = first
        .records
        .values()
        .filter(|r| !r.desc.container)
        .filter_map(|r| r.sample.as_ref().map(|s| s.end))
        .collect::<Vec<_>>();
    let mut second = RootSession::default();
    let warm = second.cycle_at(
        &f.workspace,
        2,
        Some(&f.repos),
        Some(&f.trees),
        &AtomicBool::new(false),
        1_001_000,
        Some(10000),
        Some(&path),
    );
    assert_eq!(warm.outcome, "success");
    assert_eq!(warm.refresh.unwrap().refreshed, 0);
    assert_eq!(
        original,
        second
            .records
            .values()
            .filter(|r| !r.desc.container)
            .filter_map(|r| r.sample.as_ref().map(|s| s.end))
            .collect::<Vec<_>>()
    );
    let file = fs::read_dir(&path)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.extension().is_some_and(|e| e == "cache"))
        .unwrap();
    let saved = fs::read(&file).unwrap();
    let lease = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path.join("writer.lock"))
        .unwrap();
    assert_eq!(
        unsafe { libc::flock(lease.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    let retry_clock = Instant::now();
    let c = second.cache.as_mut().unwrap();
    c.changed();
    assert!(c
        .checkpoint(&second.records, &AtomicBool::new(false), retry_clock)
        .is_err());
    assert_eq!(fs::read(&file).unwrap(), saved);
    assert!(c.write_error);
    assert_eq!(c.last_error, Some("cache-writer-busy"));
    drop(lease);
    c.checkpoint(
        &second.records,
        &AtomicBool::new(false),
        retry_clock + Duration::from_secs(3600),
    )
    .unwrap();
    assert!(!c.write_error);
    fs::OpenOptions::new()
        .write(true)
        .open(&file)
        .unwrap()
        .write_all(b"corrupt!")
        .unwrap();
    let mut cache =
        cache::Cache::open(&path, &f.workspace, Some(&f.repos), Some(&f.trees)).unwrap();
    assert!(cache.load().is_ok()); // other complete slot survives corruption
    for entry in fs::read_dir(&path).unwrap() {
        let p = entry.unwrap().path();
        if p.extension().is_some_and(|e| e == "cache") {
            fs::write(p, b"corrupt!").unwrap();
        }
    }
    assert!(cache.load().is_err());
    assert_eq!(cache.state, "rejected");
    fs::remove_file(&file).unwrap();
    symlink(f.workspace.join("epics"), &file).unwrap();
    assert!(cache.load().is_err());
    assert!(cache::Cache::open(&f.workspace.join("cache"), &f.workspace, None, None).is_err());
}
#[test]
fn stable_closed_cost_is_catalog_only_and_active_nested_changes_are_eventually_measured() {
    let f = Fixture::new();
    let scratch = f.workspace.join("tmp/E0005/T0001/disposable");
    for i in 0..4096 {
        fs::write(scratch.join(format!("f{i}")), b"allocated").unwrap();
    }
    let mut s = RootSession::default();
    let path = f._temp.path().canonicalize().unwrap().join("cache");
    let run = |state: &mut RootSession, now: i64| {
        state.cycle_at(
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
    let start = Instant::now();
    let cold = run(&mut s, 1_000_000);
    assert_eq!(cold.outcome, "success");
    let cold_time = start.elapsed();
    let old = cold.rows[4].observed_at;
    let start = Instant::now();
    let mut restarted = RootSession::default();
    let reload = run(&mut restarted, 1_001_000);
    let reload_time = start.elapsed();
    assert_eq!(reload.outcome, "success");
    assert_eq!(reload.refresh.as_ref().unwrap().refreshed, 0);
    assert_eq!(reload.rows[4].observed_at, old);
    assert!(reload.steps < cold.steps / 10);
    let mut steps = Vec::new();
    let mut warm_us = Vec::new();
    for t in 1..=3 {
        let start = Instant::now();
        let c = run(&mut s, 1_000_000 + t * 300_000);
        warm_us.push(start.elapsed().as_micros());
        steps.push(c.steps);
        assert_eq!(c.rows[4].observed_at, old);
        assert_eq!(c.refresh.unwrap().refreshed, 0);
    }
    assert!(steps.iter().all(|n| *n < cold.steps / 10));
    let metadata = fs::metadata(&scratch).unwrap();
    fs::write(scratch.join("f0"), vec![2; 32768]).unwrap();
    assert_eq!(
        fs::metadata(&scratch).unwrap().mtime_nsec(),
        metadata.mtime_nsec()
    );
    let changed = run(&mut s, 1_000_000 + policy::CLOSED_AGE);
    assert!(changed.rows[4].allocated_bytes > cold.rows[4].allocated_bytes);
    let disk_bytes: u64 = fs::read_dir(&path)
        .unwrap()
        .map(|p| p.unwrap().metadata().unwrap().len())
        .sum();
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::uninit();
    assert_eq!(
        unsafe { libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) },
        0
    );
    let usage = unsafe { usage.assume_init() };
    eprintln!("root cache sample: files=4096 cold_steps={} cold_us={} stable_closed_steps={steps:?} warm_us={warm_us:?} reload_steps={} reload_us={} records={} memberships={} record_bytes={} cache_disk_bytes={disk_bytes} peak_rss_os_units={} input_blocks={} output_blocks={} limits=fixture-not-live",cold.steps,cold_time.as_micros(),reload.steps,reload_time.as_micros(),s.records.len(),s.records.values().filter_map(|r|r.sample.as_ref()).map(|s|s.shared.len()).sum::<usize>(),serde_json::to_vec(&s.records).unwrap().len(),usage.ru_maxrss,usage.ru_inblock,usage.ru_oublock);
}
