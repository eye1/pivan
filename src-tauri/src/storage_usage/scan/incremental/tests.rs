use super::*;
use crate::storage_usage::scan::ProofTarget;
use std::fs;
use std::os::unix::fs::{symlink, MetadataExt};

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
            f.workspace.join("epics"),
            f.workspace.join("tmp"),
            f.repos.join("main/.git"),
            f.trees.join("repo/task/.git"),
        ] {
            fs::create_dir_all(p).unwrap();
        }
        f
    }
    fn proof(&self) -> Result<Proof, String> {
        Ok(Proof {
            targets: vec![],
            complete: true,
        })
    }
    fn cycle(&self, session: &mut Session, budget: usize) -> Cycle {
        session.cycle_with_budget(
            &self.workspace,
            1,
            Some(&self.repos),
            Some(&self.trees),
            self.proof(),
            &AtomicBool::new(false),
            budget,
            MAX_TIME,
        )
    }
    fn finish(&self, session: &mut Session, budget: usize) -> (Cycle, usize) {
        for i in 1..=10_000 {
            let cycle = self.cycle(session, budget);
            assert!(cycle.steps <= budget as u64);
            assert!(session.frame_count() <= MAX_FRAMES);
            assert!(session.shared.len() <= MAX_SHARED);
            assert_ne!(cycle.outcome, "failure", "{}", cycle.cause);
            if cycle.outcome == "success" {
                return (cycle, i);
            }
        }
        panic!("stable fixture did not converge");
    }
    fn reference(&self) -> [Category; 6] {
        crate::storage_usage::scan::measure(
            &self.workspace,
            Some(&self.repos),
            Some(&self.trees),
            self.proof(),
            &AtomicBool::new(false),
        )
    }
}
fn allocations(rows: &[Category; 6]) -> Vec<Option<u64>> {
    rows.iter().map(|c| c.allocated_bytes).collect()
}

#[test]
fn wide_checkout_catalog_and_shared_links_converge_above_cycle_budget_and_refresh_decreases() {
    let f = Fixture::new();
    for i in 0..100 {
        fs::write(f.trees.join(format!("repo/task/file-{i}")), vec![1; 4096]).unwrap();
        fs::create_dir_all(f.repos.join(format!("checkout-{i}/.git"))).unwrap();
    }
    let shared = f.repos.join("main/shared");
    fs::write(&shared, vec![2; 8192]).unwrap();
    fs::hard_link(&shared, f.trees.join("repo/task/link")).unwrap();
    fs::hard_link(&shared, f.workspace.join("epics/link")).unwrap();
    fs::hard_link(&shared, f.workspace.join("tmp/link")).unwrap();
    let mut session = Session::default();
    let first = f.cycle(&mut session, 11);
    assert_eq!(first.outcome, "incomplete");
    assert!(first.rows[2].attempted && first.rows[5].attempted); // wide sources do not starve workspace
    let mut progress = first.covered_steps;
    for _ in 0..3 {
        let cycle = f.cycle(&mut session, 11);
        assert!(cycle.covered_steps > progress);
        progress = cycle.covered_steps;
    }
    let (complete, cycles) = f.finish(&mut session, 11);
    assert!(cycles > 10);
    assert_eq!(allocations(&complete.rows), allocations(&f.reference()));
    assert_eq!(complete.stage, "complete");
    assert!(session.frame_count() == 0);
    let old = complete.rows[1].allocated_bytes.unwrap();
    fs::remove_file(f.trees.join("repo/task/file-0")).unwrap();
    let (refresh, _) = f.finish(&mut session, 7);
    assert!(refresh.rows[1].allocated_bytes.unwrap() < old);
    assert_eq!(allocations(&refresh.rows), allocations(&f.reference()));
}

#[test]
fn later_budget_does_not_make_verified_earlier_shared_owner_partial() {
    let f = Fixture::new();
    fs::write(f.repos.join("main/shared"), vec![4; 4096]).unwrap();
    fs::hard_link(f.repos.join("main/shared"), f.trees.join("repo/task/link")).unwrap();
    for i in 0..80 {
        fs::write(f.trees.join(format!("repo/task/f-{i}")), b"x").unwrap();
    }
    let reference = f.reference();
    let mut session = Session::default();
    let mut independent = false;
    for _ in 0..1000 {
        let cycle = f.cycle(&mut session, 5);
        if cycle.stage == "verifying"
            && cycle.rows[0].status == "complete"
            && cycle.rows[1].status != "complete"
        {
            assert_eq!(cycle.rows[0].allocated_bytes, reference[0].allocated_bytes);
            independent = true;
        }
        if cycle.outcome == "success" {
            break;
        }
    }
    assert!(independent);
}

#[test]
fn churn_at_live_cursor_and_completed_file_allocation_is_invalidated_then_stabilizes() {
    let f = Fixture::new();
    for i in 0..30 {
        fs::write(f.workspace.join(format!("epics/file-{i}")), b"x").unwrap();
    }
    let mut session = Session::default();
    f.cycle(&mut session, 8);
    fs::write(f.workspace.join("epics/inserted"), b"new").unwrap();
    let invalid = f.cycle(&mut session, 8);
    assert_eq!(invalid.cause, "filesystem-changed");
    assert_eq!(invalid.stage, "invalidated");
    assert_eq!(session.frame_count(), 0);
    f.finish(&mut session, 9);
    // Modify an already completed leaf without changing its parent directory mtime.
    loop {
        f.cycle(&mut session, 9);
        if session.baseline.is_some() {
            break;
        }
    }
    let before = fs::metadata(f.workspace.join("epics"))
        .unwrap()
        .mtime_nsec();
    fs::write(f.workspace.join("epics/file-0"), vec![8; 32768]).unwrap();
    assert_eq!(
        fs::metadata(f.workspace.join("epics"))
            .unwrap()
            .mtime_nsec(),
        before
    );
    let mut invalidated = false;
    for _ in 0..100 {
        let cycle = f.cycle(&mut session, 9);
        invalidated |= cycle.cause == "filesystem-changed";
        if cycle.outcome == "success" {
            break;
        }
    }
    assert!(invalidated);
    let (stable, _) = f.finish(&mut session, 9);
    assert_eq!(allocations(&stable.rows), allocations(&f.reference()));
}

#[test]
fn proof_changes_rebind_generation_cancel_and_replaced_ancestors_release_streams() {
    let f = Fixture::new();
    let target = f.workspace.join("tmp/disposable");
    fs::create_dir(&target).unwrap();
    fs::write(target.join("build"), vec![3; 8192]).unwrap();
    let info = fs::metadata(&target).unwrap();
    let proof = || {
        Ok(Proof {
            complete: true,
            targets: vec![ProofTarget {
                path: target.clone(),
                device: info.dev(),
                inode: info.ino(),
            }],
        })
    };
    let mut session = Session::default();
    let cancel = AtomicBool::new(false);
    session.cycle_with_budget(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &cancel,
        7,
        MAX_TIME,
    );
    let changed = f.cycle(&mut session, 7);
    assert_eq!(changed.cause, "proof-changed");
    assert_eq!(session.frame_count(), 0);
    f.finish(&mut session, 7);
    f.cycle(&mut session, 7);
    fs::rename(f.workspace.join("epics"), f.workspace.join("old-epics")).unwrap();
    symlink(f._temp.path(), f.workspace.join("epics")).unwrap();
    let changed = f.cycle(&mut session, 7);
    assert_eq!(changed.stage, "invalidated");
    cancel.store(true, Ordering::Release);
    let cancelled = session.cycle_with_budget(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
        f.proof(),
        &cancel,
        7,
        MAX_TIME,
    );
    assert_eq!(cancelled.outcome, "cancelled");
    assert_eq!(session.frame_count(), 0);
    // Same path under a new generation cannot inherit old coverage.
    let rebound = session.cycle_with_budget(
        &f.workspace,
        2,
        Some(&f.repos),
        Some(&f.trees),
        f.proof(),
        &AtomicBool::new(false),
        0,
        MAX_TIME,
    );
    assert_eq!(rebound.covered_steps, 0);
    assert!(rebound.rows.iter().all(|r| r.allocated_bytes.is_none()));
}

#[test]
fn zero_time_zero_entries_unsafe_roots_and_proof_fallback_are_truthful() {
    let f = Fixture::new();
    let mut session = Session::default();
    let zero = f.cycle(&mut session, 0);
    assert_eq!(zero.cause, "entry-budget");
    assert!(zero
        .rows
        .iter()
        .all(|r| !r.attempted && r.allocated_bytes.is_none()));
    let timed = session.cycle_with_budget(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
        f.proof(),
        &AtomicBool::new(false),
        10,
        Duration::ZERO,
    );
    assert_eq!(timed.cause, "time-budget");
    assert_eq!(timed.steps, 0);
    let unsafe_scope = session.cycle_with_budget(
        &f.workspace,
        1,
        Some(&f.workspace),
        Some(&f.trees),
        f.proof(),
        &AtomicBool::new(false),
        10,
        MAX_TIME,
    );
    assert_eq!(unsafe_scope.outcome, "failure");
    for _ in 0..10 {
        let cycle = session.cycle_with_budget(
            &f.workspace,
            3,
            Some(&f.repos),
            Some(&f.trees),
            Err("unavailable".into()),
            &AtomicBool::new(false),
            100,
            MAX_TIME,
        );
        assert_eq!(cycle.outcome, "unavailable");
        assert!(cycle.rows[4].allocated_bytes.is_none());
        if cycle.rows[0].status == "complete" {
            assert_eq!(cycle.rows[5].status, "partial");
            return;
        }
    }
    panic!("unrelated rows failed to complete under proof fallback");
}

#[test]
fn same_cycle_verification_clock_yields_and_session_envelope_are_bounded() {
    let f = Fixture::new();
    let mut session = Session::default();
    assert_eq!(f.cycle(&mut session, 1000).outcome, "success");
    let ticks = std::cell::Cell::new(0);
    let timed = session.cycle_with_clock(
        &f.workspace,
        1,
        Some(&f.repos),
        Some(&f.trees),
        f.proof(),
        &AtomicBool::new(false),
        1000,
        Duration::from_millis(4),
        || {
            let tick = ticks.get();
            ticks.set(tick + 1);
            Duration::from_millis(tick)
        },
    );
    assert_eq!(timed.cause, "time-budget");
    assert!((1..=4).contains(&timed.steps));
    let progress = timed.covered_steps;
    let next = f.cycle(&mut session, 1);
    assert!(next.covered_steps > progress);
    session.sweep_steps = MAX_SWEEP_STEPS;
    let bounded = f.cycle(&mut session, 1);
    assert_eq!(bounded.cause, "resource-bound");
    assert_eq!(bounded.outcome, "failure");
    assert_eq!(session.frame_count(), 0);
}

#[test]
fn verified_proof_carving_and_cross_scratch_links_match_reference_across_cycles() {
    let f = Fixture::new();
    let target = f.workspace.join("tmp/disposable");
    fs::create_dir(&target).unwrap();
    for i in 0..40 {
        fs::write(target.join(format!("build-{i}")), b"x").unwrap();
    }
    fs::hard_link(
        target.join("build-0"),
        f.workspace.join("tmp/evidence-link"),
    )
    .unwrap();
    let info = fs::metadata(&target).unwrap();
    let proof = || {
        Ok(Proof {
            complete: true,
            targets: vec![ProofTarget {
                path: target.clone(),
                device: info.dev(),
                inode: info.ino(),
            }],
        })
    };
    let reference = crate::storage_usage::scan::measure(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &AtomicBool::new(false),
    );
    let mut session = Session::default();
    for _ in 0..1000 {
        let cycle = session.cycle_with_budget(
            &f.workspace,
            1,
            Some(&f.repos),
            Some(&f.trees),
            proof(),
            &AtomicBool::new(false),
            7,
            MAX_TIME,
        );
        if cycle.outcome == "success" {
            assert_eq!(allocations(&cycle.rows), allocations(&reference));
            return;
        }
    }
    panic!("proof-carved stable scope did not converge");
}

#[test]
fn shared_ledger_cap_and_physical_directory_duplicates_fail_closed() {
    let f = Fixture::new();
    let node = Node::file(&pin(&f.workspace.join("epics")).unwrap()).unwrap();
    let mut session = Session {
        rows: std::array::from_fn(|_| Category::empty()),
        ..Session::default()
    };
    session
        .record(Path::new("/synthetic"), node, 2, true)
        .unwrap();
    assert_eq!(
        session.record(Path::new("/synthetic-alias"), node, 2, true),
        Err("unsafe-or-unreadable")
    );
    for i in 0..MAX_SHARED {
        session
            .record(
                Path::new("/synthetic-shared"),
                Node {
                    inode: i as u64,
                    directory: false,
                    regular: true,
                    links: 2,
                    blocks: Some(0),
                    ..node
                },
                0,
                true,
            )
            .unwrap();
    }
    assert_eq!(
        session.record(
            Path::new("/overflow"),
            Node {
                inode: MAX_SHARED as u64,
                directory: false,
                regular: true,
                links: 2,
                blocks: Some(0),
                ..node
            },
            0,
            true
        ),
        Err("resource-bound")
    );
    assert_eq!(session.shared.len(), MAX_SHARED);
    assert!(session.shared.capacity() <= 458_752);
    eprintln!("storage ledger envelope: records={} capacity={} entry_bytes={} table_bucket_upper_bytes={}", session.shared.len(), session.shared.capacity(), std::mem::size_of::<((u64,u64), Shared)>(), 524_288 * (std::mem::size_of::<((u64,u64), Shared)>() + 1));
}

#[test]
fn frame_bound_releases_streams_and_io_errors_stay_failures() {
    let f = Fixture::new();
    let mut a = f.workspace.join("epics");
    let mut b = f.trees.join("repo/task");
    for _ in 0..100 {
        a = a.join("a");
        b = b.join("b");
        fs::create_dir(&a).unwrap();
        fs::create_dir(&b).unwrap();
    }
    let mut session = Session::default();
    let mut failed = false;
    for _ in 0..300 {
        let cycle = f.cycle(&mut session, 7);
        assert!(session.frame_count() <= MAX_FRAMES);
        if cycle.outcome == "failure" {
            assert_eq!(cycle.cause, "resource-bound");
            failed = true;
            break;
        }
    }
    assert!(failed);
    let fds: Vec<_> = session
        .units
        .iter()
        .flat_map(|u| &u.frames)
        .map(Frame::fd)
        .collect();
    session.invalidate();
    for fd in fds {
        assert_eq!(unsafe { libc::fcntl(fd, libc::F_GETFD) }, -1);
    }
    // Unsafe optional roots are execution errors, not healthy budget progress.
    let fresh = Fixture::new();
    fs::write(fresh.workspace.join("artifacts"), b"not a directory").unwrap();
    let cycle = fresh.cycle(&mut session, 1000);
    assert_eq!(cycle.outcome, "failure");
    assert_eq!(cycle.cause, "unsafe-or-unreadable");
}

#[test]
fn changed_links_replacement_and_schedule_variation_cannot_mix_epochs() {
    let f = Fixture::new();
    let source = f.repos.join("main/shared");
    fs::write(&source, vec![9; 8192]).unwrap();
    let mut session = Session::default();
    f.cycle(&mut session, 0);
    session.next_unit = 4;
    for _ in 0..50 {
        f.cycle(&mut session, 1);
        if session.baseline.is_some() {
            break;
        }
    }
    assert!(session.baseline.is_some());
    fs::hard_link(&source, f.workspace.join("epics/new-link")).unwrap();
    let mut invalidated = false;
    for _ in 0..100 {
        let cycle = f.cycle(&mut session, 3);
        invalidated |= cycle.stage == "invalidated";
        if cycle.outcome == "success" {
            break;
        }
    }
    assert!(invalidated);
    for budget in [1, 7, 37] {
        let (result, _) = f.finish(&mut session, budget);
        assert_eq!(allocations(&result.rows), allocations(&f.reference()));
    }
    fs::remove_file(&source).unwrap();
    fs::write(&source, vec![8; 4096]).unwrap();
    let (result, _) = f.finish(&mut session, 7);
    assert_eq!(allocations(&result.rows), allocations(&f.reference()));
}

#[test]
fn supported_scale_resource_sample() {
    let f = Fixture::new();
    let files: usize = std::env::var("PIVAN_STORAGE_SAMPLE_FILES")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(4096);
    assert!((4096..=131_072).contains(&files));
    for i in 0..files {
        fs::write(f.trees.join(format!("repo/task/f-{i}")), b"allocated").unwrap();
    }
    let usage = || {
        let mut value = std::mem::MaybeUninit::<libc::rusage>::uninit();
        assert_eq!(
            unsafe { libc::getrusage(libc::RUSAGE_SELF, value.as_mut_ptr()) },
            0
        );
        unsafe { value.assume_init() }
    };
    let before = usage();
    let mut session = Session::default();
    let start = Instant::now();
    let (mut peak_frames, mut peak_dirs, mut work) = (0, 0, 0);
    let mut result = None;
    for cycles in 1..=10_000 {
        let cycle = f.cycle(&mut session, 257);
        work += cycle.steps;
        peak_frames = peak_frames.max(session.frame_count());
        peak_dirs = peak_dirs.max(session.directories.len());
        if cycle.outcome == "success" {
            result = Some((cycle, cycles));
            break;
        }
        assert_eq!(cycle.outcome, "incomplete");
    }
    let elapsed = start.elapsed().as_millis();
    let after = usage();
    let (complete, cycles) = result.expect("scale fixture converges");
    assert_eq!(allocations(&complete.rows), allocations(&f.reference()));
    #[cfg(target_os = "linux")]
    let micros = |t: libc::timeval| t.tv_sec * 1_000_000 + t.tv_usec;
    #[cfg(not(target_os = "linux"))]
    let micros = |t: libc::timeval| t.tv_sec * 1_000_000 + i64::from(t.tv_usec);
    eprintln!("storage sample: files={files} budget=257 cycles={cycles} work_steps={work} elapsed_ms={elapsed} peak_streams={peak_frames} peak_directories={peak_dirs} user_us={} system_us={} input_blocks={} output_blocks={} peak_rss_os_units={} os={}",
        micros(after.ru_utime) - micros(before.ru_utime), micros(after.ru_stime) - micros(before.ru_stime),
        after.ru_inblock - before.ru_inblock, after.ru_oublock - before.ru_oublock, after.ru_maxrss, std::env::consts::OS);
}
