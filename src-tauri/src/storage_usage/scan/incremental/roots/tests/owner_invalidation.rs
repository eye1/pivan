use super::*;
use crate::storage_usage::{run_with, tests::advance_clock_and_wake, StorageUsageState};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;

#[test]
fn four_category_surviving_child_changes_converge_at_real_owner_opportunities() {
    fn blocks(path: &Path) -> u64 {
        let m = fs::symlink_metadata(path).unwrap();
        m.blocks() * 512
            + if m.is_dir() {
                fs::read_dir(path)
                    .unwrap()
                    .map(|e| blocks(&e.unwrap().path()))
                    .sum()
            } else {
                0
            }
    }
    let f = Fixture::new();
    let roots = [
        f.repos.join("main"),
        f.trees.join("repo/task"),
        f.workspace.join("epics/E0005-test/T0001-task"),
        f.workspace.join("artifacts/E0005"),
    ];
    for root in &roots {
        fs::create_dir_all(root.join("content")).unwrap();
        fs::write(root.join("content/payload"), vec![1; 65536]).unwrap();
        fs::write(root.join("content/keep"), vec![2; 8192]).unwrap();
    }
    let before_blocks: [u64; 4] = std::array::from_fn(|i| blocks(&roots[i]));
    let owner = StorageUsageState::default();
    owner.0.state.lock().unwrap().worker_started = true;
    owner.select(f.workspace.clone()).unwrap();
    let shared = owner.0.clone();
    let clock = Arc::new(AtomicU64::new(0));
    let worker_clock = clock.clone();
    let base = Instant::now();
    let (send, receive) = mpsc::channel();
    let workspace = f.workspace.clone();
    let repos = f.repos.clone();
    let trees = f.trees.clone();
    let worker = std::thread::spawn(move || {
        let session = RefCell::new(RootSession::default());
        run_with(
            shared,
            || base + Duration::from_secs(worker_clock.load(Ordering::Acquire)),
            || {
                session.replace(RootSession::default());
            },
            |root, cancelled, _, generation| {
                assert_eq!(root, workspace);
                let start = worker_clock.load(Ordering::Acquire);
                let cycle = session.borrow_mut().cycle_with_clock(
                    ScanBinding::new(root, generation, Some(&repos), Some(&trees)),
                    cancelled,
                    || {
                        1_000_000
                            + i64::try_from(worker_clock.load(Ordering::Acquire)).unwrap() * 1000
                    },
                    || base + Duration::from_secs(worker_clock.load(Ordering::Acquire)),
                    Some(10000),
                    None,
                );
                worker_clock.fetch_add(10, Ordering::AcqRel);
                send.send((
                    start,
                    std::array::from_fn::<_, 6, _>(|i| cycle.rows[i].allocated_bytes),
                ))
                .unwrap();
                (cycle, Category::empty())
            },
        );
    });
    check_category_surviving_child_cycle(
        &owner,
        &roots,
        &clock,
        base,
        before_blocks,
        worker,
        &receive,
        blocks,
    );
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_category_surviving_child_cycle(
    owner: &StorageUsageState,
    roots: &[std::path::PathBuf; 4],
    clock: &Arc<AtomicU64>,
    base: std::time::Instant,
    before_blocks: [u64; 4],
    worker: std::thread::JoinHandle<()>,
    receive: &std::sync::mpsc::Receiver<(u64, [Option<u64>; 6])>,
    blocks: impl Fn(&std::path::Path) -> u64,
) {
    let published = |expected_next| {
        let state = owner.0.state.lock().unwrap();
        let (state, _) = owner
            .0
            .wake
            .wait_timeout_while(state, Duration::from_secs(3), |s| {
                s.next_at != Some(base + Duration::from_secs(expected_next))
            })
            .unwrap();
        assert_eq!(
            state.next_at,
            Some(base + Duration::from_secs(expected_next))
        );
    };
    let initial = receive.recv_timeout(Duration::from_secs(3)).unwrap().1;
    published(310);
    advance_clock_and_wake(owner, clock, 1810);
    assert_eq!(
        receive.recv_timeout(Duration::from_secs(3)).unwrap(),
        (1810, initial)
    );
    published(2120);
    clock.store(1821, Ordering::Release);
    for root in roots.iter() {
        fs::remove_file(root.join("content/payload")).unwrap();
    }
    let old = owner.snapshot().unwrap().unwrap();
    for _ in 0..100 {
        let current = owner.snapshot().unwrap().unwrap();
        for category in 0..6 {
            assert_eq!(
                current.categories[category].observed_at,
                old.categories[category].observed_at
            );
        }
    }
    assert!(receive.try_recv().is_err());
    advance_clock_and_wake(owner, clock, 2119);
    assert!(receive.try_recv().is_err());
    advance_clock_and_wake(owner, clock, 2120);
    let (at, after) = receive.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(at, 2120);
    published(2430);
    for category in 0..4 {
        assert_eq!(
            after[category],
            initial[category].map(|n| n - before_blocks[category] + blocks(&roots[category]))
        );
        assert_eq!(
            fs::read(roots[category].join("content/keep")).unwrap(),
            vec![2; 8192]
        );
    }
    assert_eq!(after[4..], initial[4..]);
    let snapshot = owner.snapshot().unwrap().unwrap();
    for (category, expected) in after.iter().enumerate() {
        assert_eq!(snapshot.categories[category].allocated_bytes, *expected);
        assert!(!snapshot.categories[category].retained);
    }
    let publication = clock.load(Ordering::Acquire) + 5;
    assert!(publication - 1821 <= 660);
    eprintln!("four-category owner convergence: delete=1821s detection=2120s complete=2130s passive={publication}s elapsed={}s; full 10s maintenance charged, scratch unchanged", publication - 1821);
    owner.shutdown();
    worker.join().unwrap();
}

#[test]
fn warm_external_deletion_converges_through_real_owner_cooldown_and_passive_reads() {
    let f = Fixture::new();
    let scratch = f.workspace.join("scratch.noindex/E0005/T0001");
    fs::write(scratch.join("disposable/data"), vec![1; 32768]).unwrap();
    fs::create_dir(scratch.join("evidence")).unwrap();
    fs::write(scratch.join("evidence/keep"), vec![2; 8192]).unwrap();
    let expected_disposable: u64 = [scratch.join("disposable"), scratch.join("disposable/data")]
        .iter()
        .map(|p| fs::symlink_metadata(p).unwrap().blocks() * 512)
        .sum();
    let owner = StorageUsageState::default();
    owner.0.state.lock().unwrap().worker_started = true;
    owner.select(f.workspace.clone()).unwrap();
    let shared = owner.0.clone();
    let clock = Arc::new(AtomicU64::new(0));
    let worker_clock = clock.clone();
    let base = Instant::now();
    let (send, receive) = mpsc::channel();
    let workspace = f.workspace.clone();
    let repos = f.repos.clone();
    let trees = f.trees.clone();
    let worker = std::thread::spawn(move || {
        let session = RefCell::new(RootSession::default());
        run_with(
            shared,
            || base + Duration::from_secs(worker_clock.load(Ordering::Acquire)),
            || {
                session.replace(RootSession::default());
            },
            |root, cancelled, _, generation| {
                assert_eq!(root, workspace);
                let start = worker_clock.load(Ordering::Acquire);
                let cycle = session.borrow_mut().cycle_with_clock(
                    ScanBinding::new(root, generation, Some(&repos), Some(&trees)),
                    cancelled,
                    || {
                        1_000_000
                            + i64::try_from(worker_clock.load(Ordering::Acquire)).unwrap() * 1000
                    },
                    || base + Duration::from_secs(worker_clock.load(Ordering::Acquire)),
                    Some(10000),
                    None,
                );
                worker_clock.fetch_add(10, Ordering::AcqRel);
                send.send((start, cycle.rows[4].allocated_bytes)).unwrap();
                (cycle, Category::empty())
            },
        );
    });
    let published = |expected_next| {
        let state = owner.0.state.lock().unwrap();
        let (state, _) = owner
            .0
            .wake
            .wait_timeout_while(state, Duration::from_secs(3), |s| {
                s.next_at != Some(base + Duration::from_secs(expected_next))
            })
            .unwrap();
        assert_eq!(
            state.next_at,
            Some(base + Duration::from_secs(expected_next))
        );
    };
    check_warm_external_deletion_cycles(
        &published,
        &owner,
        &clock,
        expected_disposable,
        &scratch,
        worker,
        &receive,
    );
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_warm_external_deletion_cycles(
    published: &impl Fn(u64),
    owner: &StorageUsageState,
    clock: &Arc<AtomicU64>,
    expected_disposable: u64,
    scratch: &Path,
    worker: std::thread::JoinHandle<()>,
    receive: &std::sync::mpsc::Receiver<(u64, Option<u64>)>,
) {
    assert_eq!(
        receive.recv_timeout(Duration::from_secs(3)).unwrap(),
        (0, Some(expected_disposable))
    );
    published(310);
    advance_clock_and_wake(owner, clock, 310);
    assert_eq!(
        receive.recv_timeout(Duration::from_secs(3)).unwrap(),
        (310, Some(expected_disposable))
    );
    published(620);
    let deleted_at = 321;
    clock.store(deleted_at, Ordering::Release);
    fs::remove_dir_all(scratch.join("disposable")).unwrap();
    let old = owner.snapshot().unwrap().unwrap().categories[4].observed_at;
    for _ in 0..100 {
        assert_eq!(
            owner.snapshot().unwrap().unwrap().categories[4].observed_at,
            old
        );
    }
    assert!(receive.try_recv().is_err());
    advance_clock_and_wake(owner, clock, 619);
    assert!(receive.try_recv().is_err());
    advance_clock_and_wake(owner, clock, 620);
    assert_eq!(
        receive.recv_timeout(Duration::from_secs(3)).unwrap(),
        (620, Some(0))
    );
    published(930);
    let published_at = clock.load(Ordering::Acquire) + 5;
    assert!(published_at - deleted_at <= 660);
    let snapshot = owner.snapshot().unwrap().unwrap();
    assert_eq!(snapshot.categories[4].allocated_bytes, Some(0));
    assert!(!snapshot.categories[4].retained);
    assert_eq!(
        fs::read(scratch.join("evidence/keep")).unwrap(),
        vec![2; 8192]
    );
    eprintln!("owner convergence: deletion={deleted_at}s detection=620s completed=630s passive_publication={published_at}s elapsed={}s (full 10s/opportunity charged)", published_at - deleted_at);
    owner.shutdown();
    worker.join().unwrap();
}
