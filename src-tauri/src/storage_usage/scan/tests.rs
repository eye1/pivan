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
fn proof_identity_carves_disposable_but_orphans_named_disposable_stay_evidence() {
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
    assert_eq!(stale[4].allocated_bytes, Some(0));
    assert_eq!(
        result[4].allocated_bytes.unwrap() + result[5].allocated_bytes.unwrap(),
        stale[5].allocated_bytes.unwrap()
    );
    let unavailable = f.scan(Err("unsupported proof".into()));
    assert_eq!(unavailable[4].status, "partial");
    assert_eq!(unavailable[5].status, "partial");
    assert_eq!(unavailable[5].allocated_bytes, stale[5].allocated_bytes);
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
    assert!(result.iter().any(|c| c.status == "partial"));
    let cancelled = measure(
        &f.workspace,
        Some(&f.repos),
        Some(&f.trees),
        proof(),
        &AtomicBool::new(true),
    );
    assert_eq!(cancelled[2].status, "partial");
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
        seen: HashSet::new(),
        disposable: HashMap::new(),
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
        seen: HashSet::new(),
        disposable: HashMap::new(),
        categories: std::array::from_fn(|_| Category::empty()),
    };
    scan.count(
        Node {
            device: 1,
            inode: 1,
            blocks: Some(MAX_BYTES),
            directory: false,
            regular: true,
        },
        0,
    );
    scan.count(
        Node {
            device: 1,
            inode: 2,
            blocks: Some(512),
            directory: false,
            regular: true,
        },
        0,
    );
    assert!(scan.categories[0].allocated_bytes.is_none());
    assert_eq!(scan.categories[0].status, "unavailable");
}
