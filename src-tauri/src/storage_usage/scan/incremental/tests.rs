use super::*;
use std::fs;
use std::os::unix::fs::{symlink, MetadataExt};
#[cfg(test)]
mod localized;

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
    fn cycle(&self, session: &mut Session, budget: usize) -> Cycle {
        session.cycle_with_budget(
            &self.workspace,
            1,
            Some(&self.repos),
            Some(&self.trees),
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
            Err("No deletion proof required for physical observation".into()),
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
fn later_budget_does_not_make_completed_earlier_shared_owner_partial() {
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
        if cycle.rows[0].status == "complete" && cycle.rows[1].status != "complete" {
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
fn additions_and_completed_leaf_allocation_changes_preserve_the_walk() {
    let f = Fixture::new();
    for i in 0..30 {
        fs::write(f.workspace.join(format!("epics/file-{i}")), b"x").unwrap();
    }
    let mut session = Session::default();
    f.cycle(&mut session, 8);
    fs::write(f.workspace.join("epics/inserted"), b"new").unwrap();
    let progress = f.cycle(&mut session, 8);
    assert_ne!(progress.stage, "invalidated");
    assert!(progress.covered_steps > 8);
    f.finish(&mut session, 9);
    // Start a new interval then change a leaf without changing parent mtime.
    f.cycle(&mut session, 9);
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
    for _ in 0..100 {
        let cycle = f.cycle(&mut session, 9);
        assert_ne!(cycle.stage, "invalidated");
        if cycle.outcome == "success" {
            break;
        }
    }
    let (stable, _) = f.finish(&mut session, 9);
    assert_eq!(allocations(&stable.rows), allocations(&f.reference()));
}

#[test]
fn ordinary_descendant_churn_finishes_without_a_quiet_cycle() {
    let f = Fixture::new();
    let root = f.workspace.join("epics");
    for i in 0..80 {
        fs::write(root.join(format!("file-{i}")), vec![1; 4096]).unwrap();
    }
    let mut session = Session::default();
    let mut previous_steps = 0;
    let mut completed = false;
    for i in 0..200 {
        // Mutate between every bounded yield, including allocation-only writes.
        fs::write(root.join("changing"), vec![2; 4096 * (1 + i % 4)]).unwrap();
        let transient = root.join(format!("arrival-{i}"));
        fs::write(&transient, b"new").unwrap();
        if i > 0 {
            fs::remove_file(root.join(format!("arrival-{}", i - 1))).unwrap();
        }
        let cycle = f.cycle(&mut session, 7);
        assert_ne!(
            cycle.stage, "invalidated",
            "ordinary churn discarded progress"
        );
        assert_ne!(cycle.outcome, "failure", "{}", cycle.cause);
        if i > 0 {
            assert!(cycle.churn_observed);
        }
        assert!(cycle.covered_steps > previous_steps);
        previous_steps = cycle.covered_steps;
        if cycle.outcome == "success" {
            completed = true;
            break;
        }
    }
    assert!(completed, "finite active-churn walk must complete");
    let (stable, _) = f.finish(&mut session, 7);
    assert_eq!(allocations(&stable.rows), allocations(&f.reference()));
    fs::remove_file(root.join("changing")).unwrap();
    let (lower, _) = f.finish(&mut session, 7);
    assert!(lower.rows[2].allocated_bytes < stable.rows[2].allocated_bytes);
    eprintln!("native churn smoke: bounded_steps=7 completed_steps={previous_steps} continuous_between_yield_add_remove_write=true fresh_stable_bytes={:?} decreasing_refresh_bytes={:?} os={}", stable.rows[2].allocated_bytes, lower.rows[2].allocated_bytes, std::env::consts::OS);
}

#[test]
fn rebind_generation_cancel_and_replaced_ancestors_release_streams() {
    let f = Fixture::new();
    let mut session = Session::default();
    let cancel = AtomicBool::new(false);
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
        &AtomicBool::new(false),
        0,
        MAX_TIME,
    );
    assert_eq!(rebound.covered_steps, 0);
    assert!(rebound.rows.iter().all(|r| r.allocated_bytes.is_none()));
}

#[test]
fn zero_time_zero_entries_and_unsafe_roots_are_truthful() {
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
        &AtomicBool::new(false),
        10,
        MAX_TIME,
    );
    assert_eq!(unsafe_scope.outcome, "failure");
    let (complete, _) = f.finish(&mut session, 100);
    assert!(complete.rows.iter().all(|r| r.status == "complete"));
    assert_eq!(complete.rows[4].allocated_bytes, Some(0));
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
fn physical_carving_and_cross_scratch_links_match_reference_across_cycles() {
    let f = Fixture::new();
    let target = f.workspace.join("tmp/E0005/T0001/disposable");
    fs::create_dir_all(&target).unwrap();
    for i in 0..40 {
        fs::write(target.join(format!("build-{i}")), b"x").unwrap();
    }
    fs::hard_link(
        target.join("build-0"),
        f.workspace.join("tmp/evidence-link"),
    )
    .unwrap();
    let reference = f.reference();
    let expected = fs::metadata(&target).unwrap().blocks() * 512
        + (0..40)
            .map(|i| {
                fs::metadata(target.join(format!("build-{i}")))
                    .unwrap()
                    .blocks()
                    * 512
            })
            .sum::<u64>();
    assert_eq!(reference[4].allocated_bytes, Some(expected));
    let mut session = Session::default();
    for _ in 0..1000 {
        let cycle = session.cycle_with_budget(
            &f.workspace,
            1,
            Some(&f.repos),
            Some(&f.trees),
            &AtomicBool::new(false),
            7,
            MAX_TIME,
        );
        if cycle.outcome == "success" {
            assert_eq!(allocations(&cycle.rows), allocations(&reference));
            return;
        }
    }
    panic!("physical scratch scope did not converge");
}

#[test]
fn physical_partition_ignores_receipts_holds_and_lookalikes_without_writes() {
    let f = Fixture::new();
    let tmp = f.workspace.join("tmp");
    let canonical = tmp.join("E0005/T0001/disposable");
    fs::create_dir_all(canonical.join("nested")).unwrap();
    let data = canonical.join("nested/build");
    fs::write(&data, vec![7; 16384]).unwrap();
    let marker = canonical.join(".pivan-category-synthetic");
    fs::write(&marker, b"preserve-recovery-v1\n").unwrap();
    let receipt = f.workspace.join("synthetic-registration.json");
    fs::write(&receipt, b"{malformed stale foreign proof}").unwrap();
    let lookalikes = [
        "orphan/disposable",
        "disposable",
        "E0005/T0001/nested/disposable",
        "e0105/T0021/disposable",
        "E0005/t0022/disposable",
        "E00005/T0002/disposable",
        "E0005/T002/disposable",
        "E0005/T0002/disposable-extra",
        "E0005/T０００３/disposable",
        "E0005/T0002/evidence",
    ];
    for path in lookalikes {
        fs::create_dir_all(tmp.join(path)).unwrap();
        fs::write(tmp.join(path).join("other"), b"not disposable").unwrap();
    }
    // Aliases at every boundary (including a dangling root source alias) never
    // turn the target's blocks into either partition's data.
    let outside = f._temp.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("sentinel"), vec![5; 32768]).unwrap();
    symlink(&outside, tmp.join("E0006")).unwrap();
    symlink(&outside, tmp.join("E0005/T0003")).unwrap();
    fs::create_dir(tmp.join("E0005/T0004")).unwrap();
    symlink(&outside, tmp.join("E0005/T0004/disposable")).unwrap();
    symlink("missing-worktree", tmp.join("source-worktree")).unwrap();
    fs::hard_link(&data, tmp.join("other-link")).unwrap();
    // Non-scratch ownership wins over both scratch occurrences.
    let earlier = f.repos.join("main/shared");
    fs::write(&earlier, vec![2; 8192]).unwrap();
    fs::hard_link(&earlier, canonical.join("earlier-link")).unwrap();
    fs::hard_link(&earlier, tmp.join("earlier-link")).unwrap();
    let blocks = |p: &Path| fs::symlink_metadata(p).unwrap().blocks() * 512;
    let expected_disposable =
        blocks(&canonical) + blocks(&canonical.join("nested")) + blocks(&data) + blocks(&marker);
    // Independent physical reference for this synthetic admitted tree only.
    fn unique_blocks(path: &Path, seen: &mut HashSet<(u64, u64)>) -> u64 {
        let m = fs::symlink_metadata(path).unwrap();
        let mut total = if seen.insert((m.dev(), m.ino())) {
            m.blocks() * 512
        } else {
            0
        };
        if m.is_dir() {
            for child in fs::read_dir(path).unwrap() {
                total += unique_blocks(&child.unwrap().path(), seen);
            }
        }
        total
    }
    let total = unique_blocks(&tmp, &mut HashSet::new());
    for budget in [1, 7, 1000] {
        let mut session = Session::default();
        f.cycle(&mut session, 0);
        session.next_unit = if budget == 7 { 4 } else { 0 };
        let (complete, _) = f.finish(&mut session, budget);
        assert_eq!(complete.rows[4].allocated_bytes, Some(expected_disposable));
        assert_eq!(
            complete.rows[5].allocated_bytes,
            Some(total - expected_disposable - blocks(&earlier))
        );
        assert_eq!(fs::read(&marker).unwrap(), b"preserve-recovery-v1\n");
        assert_eq!(
            fs::read(&receipt).unwrap(),
            b"{malformed stale foreign proof}"
        );
        assert_eq!(fs::read(outside.join("sentinel")).unwrap(), vec![5; 32768]);
    }
    // Same physical location stays Disposable after removing the synthetic hold
    // and receipt: only their own physical blocks can change, never the payload.
    fs::remove_file(&marker).unwrap();
    fs::remove_file(&receipt).unwrap();
    let (normal, _) = f.finish(&mut Session::default(), 7);
    assert_eq!(
        normal.rows[4].allocated_bytes,
        Some(blocks(&canonical) + blocks(&canonical.join("nested")) + blocks(&data))
    );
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
fn link_creation_and_leaf_replacement_are_interval_samples_across_schedules() {
    let f = Fixture::new();
    let source = f.repos.join("main/shared");
    fs::write(&source, vec![9; 8192]).unwrap();
    let mut session = Session::default();
    f.cycle(&mut session, 0);
    session.next_unit = 4;
    f.cycle(&mut session, 7);
    fs::hard_link(&source, f.workspace.join("epics/new-link")).unwrap();
    let mut invalidated = false;
    for _ in 0..100 {
        let cycle = f.cycle(&mut session, 3);
        invalidated |= cycle.stage == "invalidated";
        if cycle.outcome == "success" {
            break;
        }
    }
    assert!(!invalidated);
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
fn known_shared_mutation_and_link_demotion_use_first_sample_without_underflow() {
    let f = Fixture::new();
    let source = f.workspace.join("epics/shared");
    fs::write(&source, vec![3; 8192]).unwrap();
    let link = f.workspace.join("tmp/link");
    fs::hard_link(&source, &link).unwrap();
    let file = File::open(&source).unwrap();
    let first = Node::file(&file).unwrap();
    let bytes = first.blocks.unwrap();
    let mut session = Session {
        rows: std::array::from_fn(|_| Category::empty()),
        ..Session::default()
    };
    session.record(&link, first, 5, true).unwrap();
    fs::write(&source, vec![4; 32768]).unwrap();
    fs::remove_file(&link).unwrap();
    let changed = Node::file(&file).unwrap();
    assert_eq!(changed.links, 1);
    assert_ne!(changed.blocks, first.blocks);
    session.record(&source, changed, 2, true).unwrap();
    session.record(&source, changed, 2, true).unwrap();
    assert_eq!(session.shared.len(), 1);
    assert!(session.churn_observed);
    assert_eq!(session.shared_bytes, [0, 0, bytes, 0, 0, 0]);
    assert_eq!(session.shared_counts, [0, 0, 1, 0, 0, 0]);
    assert_eq!(session.rows[2].allocated_bytes, Some(0));
}

#[test]
fn vanished_enumerated_entry_keeps_parent_cursor_and_remaining_entries() {
    let f = Fixture::new();
    let root = f.workspace.join("epics");
    fs::write(root.join("vanished"), b"gone").unwrap();
    fs::write(root.join("survivor"), vec![2; 4096]).unwrap();
    let mut session = Session::default();
    f.cycle(&mut session, 0);
    session.step(2).unwrap(); // Pin the epics stream.
    let frame = session.units[2].frames.pop().unwrap();
    fs::remove_file(root.join("vanished")).unwrap();
    session.visit(2, frame, "vanished".into()).unwrap();
    assert_eq!(session.units[2].frames.len(), 1);
    assert!(session.churn_observed);
    let (done, _) = f.finish(&mut session, 3);
    assert_eq!(allocations(&done.rows), allocations(&f.reference()));
}

#[test]
fn replaced_live_directory_is_failed_without_discarding_unrelated_progress() {
    let f = Fixture::new();
    for i in 0..20 {
        fs::write(f.workspace.join(format!("epics/file-{i}")), b"x").unwrap();
    }
    let mut session = Session::default();
    f.cycle(&mut session, 8);
    let old = f.workspace.join("old-epics");
    fs::rename(f.workspace.join("epics"), &old).unwrap();
    fs::create_dir(f.workspace.join("epics")).unwrap();
    let cycle = f.cycle(&mut session, 3);
    assert_eq!(cycle.outcome, "failure");
    assert_eq!(cycle.rows[2].allocated_bytes, None);
    assert!(cycle.rows[2].attempted);
    assert!(cycle.rows[2].reasons.contains(&"filesystem-changed"));
    assert!(cycle.covered_steps >= 8);
    assert!(session
        .units
        .iter()
        .filter(|u| u.category == 2)
        .all(|u| u.frames.is_empty()));
    // A subsequent fresh interval can safely measure the new root.
    for _ in 0..100 {
        if session.restart {
            break;
        }
        f.cycle(&mut session, 7);
    }
    let (done, _) = f.finish(&mut session, 7);
    assert_eq!(allocations(&done.rows), allocations(&f.reference()));
}

#[test]
fn deferred_shared_completion_publishes_even_without_another_step_in_that_row() {
    let f = Fixture::new();
    for i in 0..40 {
        fs::write(f.repos.join(format!("main/file-{i}")), b"x").unwrap();
    }
    let source = f.workspace.join("tmp/shared");
    fs::write(&source, vec![1; 8192]).unwrap();
    fs::hard_link(&source, f._temp.path().join("outside-link")).unwrap();
    let mut session = Session::default();
    let mut deferred = false;
    for _ in 0..200 {
        let cycle = f.cycle(&mut session, 1);
        deferred |= session.units.iter().any(|u| u.category == 5 && u.done)
            && cycle.rows[5].status == "partial";
        if cycle.outcome == "success" {
            assert!(deferred);
            assert!(
                cycle.rows[5].attempted,
                "newly resolved value must reach merge_category"
            );
            assert_eq!(allocations(&cycle.rows), allocations(&f.reference()));
            return;
        }
    }
    panic!("deferred shared owner never completed");
}

#[test]
fn failed_shared_transfer_keeps_ledger_consistent_and_numeric_limits_fail_closed() {
    let f = Fixture::new();
    let mut node = Node::file(&pin(&f.workspace.join("epics")).unwrap()).unwrap();
    node.directory = false;
    node.regular = true;
    node.links = 2;
    node.blocks = Some(512);
    let mut session = Session {
        rows: std::array::from_fn(|_| Category::empty()),
        ..Session::default()
    };
    session.record(Path::new("/shared"), node, 5, true).unwrap();
    session.shared_bytes[0] = MAX_BYTES;
    assert_eq!(
        session.record(Path::new("/overflow"), node, 0, true),
        Err("numeric-overflow")
    );
    assert_eq!(session.shared_bytes[5], 512);
    assert_eq!(session.shared_counts[5], 1);
    assert_eq!(session.shared[&node.identity()].owner, 5);
    session.shared_bytes[0] = 0;
    session.record(Path::new("/safe"), node, 0, true).unwrap();
    assert_eq!(session.shared_bytes[5], 0);
    node.links = 1;
    node.inode += 1;
    node.blocks = Some(MAX_BYTES + 1);
    assert_eq!(
        session.record(Path::new("/huge"), node, 2, true),
        Err("numeric-overflow")
    );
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
    // The baseline has no lifecycle/cache distinction: even unchanged closed
    // content is enumerated again at every maintenance opportunity.
    let mut repeated = Vec::new();
    for _ in 0..3 {
        let mut steps = 0;
        for _ in 0..10_000 {
            let cycle = f.cycle(&mut session, 257);
            steps += cycle.steps;
            if cycle.outcome == "success" {
                break;
            }
        }
        assert_eq!(steps, work);
        repeated.push(steps);
    }
    eprintln!("storage full-rescan baseline: cold_steps={work} stable_closed_cycles={repeated:?} active_and_closed_policy=identical");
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
