use super::*;
use std::fs;
use std::io::{Seek, SeekFrom, Write};
use std::os::unix::fs::symlink;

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
            workspace: root.join("workspace with spaces"),
            repos: root.join("repositories"),
            trees: root.join("worktrees"),
            _temp: temp,
        };
        for path in [
            &f.workspace.join("epics"),
            &f.workspace.join("tmp"),
            &f.repos.join("primary/.git"),
            &f.trees.join("repo/task/.git"),
        ] {
            fs::create_dir_all(path).unwrap();
        }
        f
    }
    fn scan(&self, proof: Result<Proof, String>) -> [Category; 6] {
        measure(
            &self.workspace,
            Some(&self.repos),
            Some(&self.trees),
            proof,
            &AtomicBool::new(false),
        )
    }
}
fn proof() -> Result<Proof, String> {
    Ok(Proof {
        targets: vec![],
        complete: true,
    })
}
fn blocks(path: &Path) -> u64 {
    fs::symlink_metadata(path).unwrap().blocks() * 512
}

#[test]
fn allocated_sparse_hidden_ignored_hardlinks_and_no_follow_are_read_only() {
    let f = Fixture::new();
    let repo = f.repos.join("primary");
    fs::create_dir_all(repo.join("node_modules/.hidden")).unwrap();
    let sparse = repo.join("node_modules/.hidden/sparse");
    let mut file = File::create(&sparse).unwrap();
    file.seek(SeekFrom::Start(64 * 1024 * 1024)).unwrap();
    file.write_all(b"sentinel").unwrap();
    fs::hard_link(&sparse, repo.join("same-inode")).unwrap();
    let outside = f._temp.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("sentinel"), vec![1; 1024 * 1024]).unwrap();
    symlink(&outside, repo.join("outside alias")).unwrap();
    symlink(&repo, f.workspace.join("tmp/source-worktree")).unwrap();
    fs::write(f.workspace.join("epics/packet.md"), b"unchanged").unwrap();
    let result = f.scan(proof());
    let expected = blocks(&repo)
        + blocks(&repo.join(".git"))
        + blocks(&repo.join("node_modules"))
        + blocks(&repo.join("node_modules/.hidden"))
        + blocks(&sparse)
        + blocks(&repo.join("outside alias"));
    assert_eq!(result[0].allocated_bytes, Some(expected));
    assert!(blocks(&sparse) < fs::metadata(&sparse).unwrap().len());
    assert_eq!(result[3].allocated_bytes, Some(0)); // missing optional artifacts
    assert_eq!(
        result[5].allocated_bytes,
        Some(blocks(&f.workspace.join("tmp")) + blocks(&f.workspace.join("tmp/source-worktree")))
    );
    assert!(result.iter().all(|c| c.status == "complete"));
    assert_eq!(
        fs::read(f.workspace.join("epics/packet.md")).unwrap(),
        b"unchanged"
    );
    assert_eq!(
        fs::metadata(outside.join("sentinel")).unwrap().len(),
        1024 * 1024
    );
    assert!(
        fs::symlink_metadata(f.workspace.join("tmp/source-worktree"))
            .unwrap()
            .file_type()
            .is_symlink()
    );
}

#[test]
fn physical_disposable_is_independent_of_absent_stale_or_unavailable_proof() {
    let f = Fixture::new();
    let target = f.workspace.join("tmp/E0005/T0001/disposable");
    let orphan = f.workspace.join("tmp/orphan/disposable");
    fs::create_dir_all(&target).unwrap();
    fs::create_dir_all(&orphan).unwrap();
    fs::write(target.join("build"), vec![2; 8192]).unwrap();
    fs::write(orphan.join("recovery"), vec![3; 16384]).unwrap();
    let info = fs::metadata(&target).unwrap();
    let result = f.scan(Ok(Proof {
        targets: vec![ProofTarget {
            path: target.clone(),
            device: info.dev(),
            inode: info.ino(),
        }],
        complete: true,
    }));
    assert_eq!(
        result[4].allocated_bytes,
        Some(blocks(&target) + blocks(&target.join("build")))
    );
    let stale = f.scan(Ok(Proof {
        targets: vec![ProofTarget {
            path: target,
            device: info.dev(),
            inode: info.ino() + 1,
        }],
        complete: true,
    }));
    let absent = f.scan(proof());
    let unavailable = f.scan(Err("unsupported proof".into()));
    for rows in [stale, absent, unavailable] {
        assert!(rows.iter().all(|r| r.status == "complete"));
        assert_eq!(rows[4].allocated_bytes, result[4].allocated_bytes);
        assert_eq!(rows[5].allocated_bytes, result[5].allocated_bytes);
    }
    assert_eq!(
        result[5].allocated_bytes,
        Some(
            blocks(&f.workspace.join("tmp"))
                + blocks(&f.workspace.join("tmp/E0005"))
                + blocks(&f.workspace.join("tmp/E0005/T0001"))
                + blocks(&f.workspace.join("tmp/orphan"))
                + blocks(&orphan)
                + blocks(&orphan.join("recovery"))
        )
    );
}

#[test]
fn app_wide_sources_and_workspace_local_data_do_not_mix() {
    let f = Fixture::new();
    fs::create_dir_all(f.repos.join("another-workspace/.git")).unwrap();
    fs::create_dir_all(f.trees.join("other-repo/other-task/.git")).unwrap();
    fs::write(f.repos.join("another-workspace/dependency"), vec![4; 16384]).unwrap();
    fs::write(f.trees.join("other-repo/other-task/build"), vec![5; 32768]).unwrap();
    let other = f._temp.path().join("other-workspace/epics");
    fs::create_dir_all(&other).unwrap();
    fs::write(other.join("not selected"), vec![6; 65536]).unwrap();
    let result = f.scan(proof());
    assert!(result[0].allocated_bytes.unwrap() >= 16384);
    assert!(result[1].allocated_bytes.unwrap() >= 32768);
    assert_eq!(
        result[2].allocated_bytes,
        Some(blocks(&f.workspace.join("epics")))
    );
}

#[test]
fn unsafe_roots_overlap_symlink_ancestors_and_budgets_are_not_complete_zero() {
    let f = Fixture::new();
    let overlap = measure(
        &f.workspace,
        Some(&f.workspace),
        Some(&f.trees),
        proof(),
        &AtomicBool::new(false),
    );
    assert!(overlap
        .iter()
        .all(|c| c.status == "unavailable" && c.allocated_bytes.is_none()));
    let alias = f._temp.path().join("aliased");
    symlink(&f.repos, &alias).unwrap();
    let result = measure(
        &f.workspace,
        Some(&alias),
        Some(&f.trees),
        proof(),
        &AtomicBool::new(false),
    );
    assert_eq!(result[0].status, "unavailable");
    let result = measure_with_limit(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &AtomicBool::new(false),
        0,
    );
    assert!(result
        .iter()
        .all(|c| c.allocated_bytes.is_none() && !c.attempted));
    assert!(result.iter().all(|c| c.reasons.contains(&"entry-budget")));
    let cancelled = measure(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &AtomicBool::new(true),
    );
    assert!(cancelled[2].allocated_bytes.is_none());
    assert!(cancelled[2].reasons.contains(&"cancelled"));
}

#[test]
fn ordered_exhaustion_makes_progress_without_freshening_skipped_rows() {
    let f = Fixture::new();
    fs::write(f.repos.join("primary/large"), vec![1; 8192]).unwrap();
    let cancel = AtomicBool::new(false);
    let mut rows = std::array::from_fn(|_| Category::unknown());
    let first = measure_with_budget(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &cancel,
        (super::super::work_order(&rows), 1, MAX_TIME),
    );
    assert!(first[0].attempted);
    assert!(!first[1].attempted);
    assert!(first[2].allocated_bytes.is_none());
    assert!(first[4].allocated_bytes.is_none());
    fs::write(f.workspace.join("tmp/evidence"), vec![1; 4096]).unwrap();
    let scratch_first = measure_with_budget(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &cancel,
        ([5, 0, 1, 2, 3], 1, MAX_TIME),
    );
    assert!(scratch_first[5].attempted);
    assert_eq!(scratch_first[5].status, "partial");
    assert!(scratch_first[4].allocated_bytes.is_none()); // unvisited carve is not a fresh zero
    for i in 0..6 {
        rows[i] = super::super::merge_category(&rows[i], first[i].clone(), 100, 1);
    }
    assert_eq!(super::super::work_order(&rows)[0], 1);
    let second = measure_with_budget(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &cancel,
        (super::super::work_order(&rows), 1, MAX_TIME),
    );
    assert!(second[1].attempted);
    assert!(!second[0].attempted);
    let timed = measure_with_budget(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &cancel,
        ([5, 3, 2, 1, 0], usize::MAX, Duration::ZERO),
    );
    assert!(timed
        .iter()
        .all(|c| c.allocated_bytes.is_none() && !c.attempted));
    assert!(timed.iter().all(|c| c.reasons.contains(&"time-budget")));
    assert_eq!(MAX_TIME, Duration::from_secs(60));
}

#[test]
fn reordered_shared_inodes_and_coupled_scratch_are_disjoint_even_after_partial_cycle() {
    let f = Fixture::new();
    let source = f.repos.join("primary/shared");
    fs::write(&source, vec![4; 16384]).unwrap();
    fs::hard_link(&source, f.workspace.join("epics/shared")).unwrap();
    let target = f.workspace.join("tmp/E0005/T0001/disposable");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("shared"), vec![3; 8192]).unwrap();
    fs::hard_link(target.join("shared"), f.workspace.join("tmp/evidence-link")).unwrap();
    let metadata = fs::metadata(&target).unwrap();
    let make_proof = || {
        Ok(Proof {
            complete: true,
            targets: vec![ProofTarget {
                path: target.clone(),
                device: metadata.dev(),
                inode: metadata.ino(),
            }],
        })
    };
    let cancel = AtomicBool::new(false);
    let scan = |order, max_entries| {
        measure_with_budget(
            &f.workspace,
            Some(&f.repos),
            Some(&f.trees),
            make_proof(),
            &cancel,
            (order, max_entries, MAX_TIME),
        )
    };
    let normal = scan([0, 1, 2, 3, 5], MAX_ENTRIES);
    let reversed = scan([5, 3, 2, 1, 0], MAX_ENTRIES);
    for i in 0..6 {
        assert_eq!(normal[i].allocated_bytes, reversed[i].allocated_bytes);
        assert_eq!(normal[i].status, "complete");
    }
    assert_eq!(
        normal[2].allocated_bytes,
        Some(blocks(&f.workspace.join("epics")))
    );
    assert_eq!(
        normal[4].allocated_bytes,
        Some(blocks(&target) + blocks(&target.join("shared")))
    );
    assert_eq!(
        normal[5].allocated_bytes,
        Some(
            blocks(&f.workspace.join("tmp"))
                + blocks(&f.workspace.join("tmp/E0005"))
                + blocks(&f.workspace.join("tmp/E0005/T0001"))
        )
    );
    // Visit all five tmp entries (E0005, T0001, disposable, shared,
    // evidence-link), regardless of readdir order. The old budget of three
    // could stop at the new canonical ancestors before observing any link.
    // Earlier non-scratch coverage is still unvisited, so sharing is unresolved.
    let partial = scan([5, 0, 1, 2, 3], 5);
    for row in &partial[4..6] {
        assert_ne!(row.status, "complete");
        assert!(row.reasons.contains(&"shared-links-unresolved"));
    }
    assert_eq!(partial[4].allocated_bytes, Some(blocks(&target)));
    assert_eq!(partial[5].allocated_bytes, normal[5].allocated_bytes);
    let full = scan([2, 1, 0, 3, 5], MAX_ENTRIES);
    for i in 0..6 {
        assert_eq!(full[i].allocated_bytes, normal[i].allocated_bytes);
    }
}

#[test]
fn descriptor_stat_identity_matches_standard_metadata_on_each_platform() {
    let f = Fixture::new();
    let root = f.repos.join("primary");
    fs::write(root.join("physical-file"), b"allocated").unwrap();
    let directory = pin(&root).unwrap();
    let observed = Node::at(
        directory.as_raw_fd(),
        &CString::new("physical-file").unwrap(),
    )
    .unwrap();
    let standard = fs::symlink_metadata(root.join("physical-file")).unwrap();
    assert_eq!(observed.identity(), (standard.dev(), standard.ino()));
    assert_eq!(observed.blocks, Some(standard.blocks() * 512));
}

#[test]
fn git_pointer_files_and_aliases_never_follow_common_or_outside_data() {
    let f = Fixture::new();
    let pointer = f.trees.join("repo/task/.git");
    fs::remove_dir(&pointer).unwrap();
    fs::write(
        &pointer,
        format!("gitdir: {}\n", f.repos.join("primary/.git").display()),
    )
    .unwrap();
    let alias = f.repos.join("foreign");
    fs::create_dir(&alias).unwrap();
    symlink(f.repos.join("primary/.git"), alias.join(".git")).unwrap();
    fs::write(alias.join("not admitted"), vec![8; 8192]).unwrap();
    let result = f.scan(proof());
    assert_eq!(
        result[0].allocated_bytes,
        Some(blocks(&f.repos.join("primary")) + blocks(&f.repos.join("primary/.git")))
    );
    assert_eq!(
        result[1].allocated_bytes,
        Some(blocks(&f.trees.join("repo/task")) + blocks(&pointer))
    );
    assert_eq!(
        fs::read(&pointer).unwrap(),
        format!("gitdir: {}\n", f.repos.join("primary/.git").display()).as_bytes()
    );
}

#[test]
fn pinned_directory_replacement_and_device_rejection_never_escape() {
    let f = Fixture::new();
    let root = f.workspace.join("artifacts");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("owned\nfile"), vec![9; 4096]).unwrap();
    let pinned = pin(&root).unwrap();
    let node = Node::file(&pinned).unwrap();
    let outside = f._temp.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("untouched"), vec![9; 32768]).unwrap();
    fs::rename(&root, f.workspace.join("old-artifacts")).unwrap();
    symlink(&outside, &root).unwrap();
    let cancel = AtomicBool::new(false);
    let mut scan = Scan {
        cancelled: &cancel,
        started: Instant::now(),
        entries: 0,
        max_entries: 100,
        max_time: MAX_TIME,
        shared: HashMap::new(),
        disposable_visited: false,
        seen: HashSet::new(),
        tmp: f.workspace.join("tmp"),
        categories: std::array::from_fn(|_| Category::empty()),
    };
    scan.walk(&pinned, &root, 3, node.device, 0);
    assert_eq!(
        scan.categories[3].allocated_bytes,
        Some(
            blocks(&f.workspace.join("old-artifacts"))
                + blocks(&f.workspace.join("old-artifacts/owned\nfile"))
        )
    );
    scan.walk(&pinned, &root, 2, node.device.wrapping_add(1), 0);
    assert_eq!(scan.categories[2].status, "partial");
    assert_eq!(scan.categories[2].allocated_bytes, Some(0));
    assert_eq!(fs::read(outside.join("untouched")).unwrap(), vec![9; 32768]);
}

#[test]
fn checked_allocations_cannot_cross_json_integer_precision() {
    let cancel = AtomicBool::new(false);
    let mut scan = Scan {
        cancelled: &cancel,
        started: Instant::now(),
        entries: 0,
        max_entries: 2,
        max_time: MAX_TIME,
        shared: HashMap::new(),
        disposable_visited: false,
        seen: HashSet::new(),
        tmp: PathBuf::new(),
        categories: std::array::from_fn(|_| Category::empty()),
    };
    scan.count(
        Node {
            device: 1,
            inode: 1,
            birth: None,
            blocks: Some(MAX_BYTES),
            directory: false,
            regular: true,
            links: 1,
            stamp: [0; 5],
        },
        0,
    );
    scan.count(
        Node {
            device: 1,
            inode: 2,
            birth: None,
            blocks: Some(512),
            directory: false,
            regular: true,
            links: 1,
            stamp: [0; 5],
        },
        0,
    );
    assert!(scan.categories[0].allocated_bytes.is_none());
    assert_eq!(scan.categories[0].status, "unavailable");
}
