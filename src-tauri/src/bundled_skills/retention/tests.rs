use super::super::{
    context, generation, materialize, materialize_with, preview_path, validate, ASSETS,
    CONTEXT_FILE,
};
use super::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const SKILL: &str = ".agents/skills/task/SKILL.md";
const EXTRA: &str = ".agents/skills/task/added/notes.md";
const DIAGNOSTIC: &str = "diagnostics/skill-cache.txt";

fn prefix(assets: impl IntoIterator<Item = (impl AsRef<str>, impl AsRef<[u8]>)>) -> String {
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(context(Path::new("<generation-root>")).as_bytes());
    for (path, bytes) in assets {
        let bytes = bytes.as_ref();
        digest.update(path.as_ref().as_bytes());
        digest.update([0]);
        digest.update((bytes.len() as u64).to_be_bytes());
        digest.update(bytes);
    }
    format!("{:x}", digest.finalize())
        .chars()
        .take(12)
        .collect()
}

fn seed(cache: &Path, serial: usize) -> PathBuf {
    seed_with(cache, serial, &[], false)
}

fn seed_with(cache: &Path, serial: usize, extra: &[(&str, &[u8])], legacy_order: bool) -> PathBuf {
    let mut assets: Vec<_> = ASSETS.iter().map(|(p, b)| (*p, b.to_vec())).collect();
    assets
        .iter_mut()
        .find(|(p, _)| *p == SKILL)
        .unwrap()
        .1
        .extend_from_slice(format!("\nretained fixture revision {serial}\n").as_bytes());
    assets.extend(extra.iter().map(|(p, b)| (*p, b.to_vec())));
    if !legacy_order {
        assets.sort_unstable_by_key(|(p, _)| *p);
    }
    let root = cache.join(prefix(assets.iter().map(|(p, b)| (*p, b.as_slice()))));
    fs::create_dir_all(cache).unwrap();
    fs::create_dir(&root).unwrap();
    for (relative, bytes) in assets {
        let full = root.join(relative);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(full, bytes).unwrap();
    }
    fs::write(root.join(CONTEXT_FILE), context(&root)).unwrap();
    root
}

fn proven(cache: &Path) -> Vec<Generation> {
    let directory = lock(cache).unwrap();
    inventory(cache, &directory, Path::new(""), &mut Vec::new()).unwrap()
}

#[derive(Debug, PartialEq, Eq)]
enum Saved {
    Directory(BTreeMap<std::ffi::OsString, Saved>),
    Link(PathBuf),
    File(Vec<u8>),
}

fn saved(path: &Path) -> Saved {
    let kind = fs::symlink_metadata(path).unwrap().file_type();
    if kind.is_symlink() {
        Saved::Link(fs::read_link(path).unwrap())
    } else if kind.is_dir() {
        Saved::Directory(
            fs::read_dir(path)
                .unwrap()
                .map(|entry| {
                    let entry = entry.unwrap();
                    (entry.file_name(), saved(&entry.path()))
                })
                .collect(),
        )
    } else {
        Saved::File(fs::read(path).unwrap())
    }
}

#[test]
fn compact_identity_uses_path_sorted_sha256_and_preview_stays_bounded() {
    let support = tempfile::tempdir().unwrap();
    let current = materialize(support.path()).unwrap();
    let mut assets = ASSETS.to_vec();
    assets.sort_unstable_by_key(|(path, _)| *path);
    assert_eq!(
        current.file_name().unwrap().to_str().unwrap(),
        prefix(assets)
    );
    let retained = seed(current.parent().unwrap(), 0);
    let asset = retained.join(".agents/skills/task/task-state.md");
    assert_eq!(
        preview_path(support.path(), &asset),
        Some(asset.canonicalize().unwrap())
    );
    assert!(preview_path(support.path(), &retained.join(CONTEXT_FILE)).is_none());
    for name in [
        "a".repeat(11),
        "A".repeat(12),
        "g".repeat(12),
        "a".repeat(13),
    ] {
        assert!(!generation_name(&name));
    }
}

#[cfg(unix)]
#[test]
fn publication_and_reuse_preserve_unverified_siblings_and_report_each_reason() {
    use std::os::unix::fs::symlink;
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let outside = support.path().join("outside");
    fs::write(&outside, b"outside sentinel").unwrap();
    let unverifiable = seed_with(
        &cache,
        1,
        &[(EXTRA, b"new file from a different build")],
        true,
    );
    let added = seed(&cache, 2);
    fs::write(added.join("unexpected"), b"independent bytes").unwrap();
    let missing = seed(&cache, 3);
    fs::remove_file(missing.join(SKILL)).unwrap();
    let damaged = seed(&cache, 4);
    fs::write(damaged.join(SKILL), b"damaged bytes").unwrap();
    let generation_link = cache.join("aaaaaaaaaaaa");
    symlink(&outside, &generation_link).unwrap();
    let internal_link = seed(&cache, 6);
    symlink(&outside, internal_link.join("outside-link")).unwrap();
    let empty = seed(&cache, 7);
    fs::create_dir(empty.join("empty")).unwrap();
    let moved_context = seed(&cache, 8);
    fs::write(
        moved_context.join(CONTEXT_FILE),
        context(&cache.join("wrong-root")),
    )
    .unwrap();
    let hard_link = seed(&cache, 9);
    fs::hard_link(&outside, hard_link.join("linked-bytes")).unwrap();
    let mut preserved: Vec<_> = [
        (unverifiable, "generation digest"),
        (added, "generation digest"),
        (missing, "generation digest"),
        (damaged, "generation digest"),
        (generation_link, "symlink"),
        (internal_link, "symlink"),
        (empty, "empty skill cache directory"),
        (moved_context, "does not identify"),
        (hard_link, "hard-linked"),
    ]
    .into_iter()
    .map(|(p, reason)| {
        let before = saved(&p);
        (p, reason, before)
    })
    .collect();
    let report_path = support.path().join(DIAGNOSTIC);
    let mut roots = Vec::new();
    for _ in 0..2 {
        let root = materialize(support.path()).unwrap();
        validate(&root).unwrap();
        roots.push(root.clone());
        let report = fs::read_to_string(&report_path).unwrap();
        assert_eq!(report.lines().count(), preserved.len() + 1);
        for (path, reason, before) in &preserved {
            assert_eq!(saved(path), *before, "{}", path.display());
            assert!(
                report
                    .lines()
                    .any(|line| line.starts_with(&path.display().to_string())
                        && line.contains(reason)),
                "{report}"
            );
        }
        assert_eq!(fs::read(&outside).unwrap(), b"outside sentinel");
        assert_eq!(proven(&cache).len(), 1);
    }
    assert_eq!(roots[0], roots[1]);
    let backups = support.path().join("reviewed-backups");
    fs::create_dir(&backups).unwrap();
    for (path, _, _) in preserved.drain(..) {
        fs::rename(&path, backups.join(path.file_name().unwrap())).unwrap();
    }
    assert_eq!(materialize(support.path()).unwrap(), roots[0]);
    assert!(!report_path.exists());
}

#[test]
fn different_self_consistent_inventories_are_counted_and_pruned_without_a_rule() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let extras = [
        (EXTRA, b"newer skill helper".as_slice()),
        (
            ".agents/skills/task/added.md",
            b"sorts before added/".as_slice(),
        ),
    ];
    let first = seed_with(&cache, 0, &extras, false);
    let before = saved(&first);
    let current = materialize(support.path()).unwrap();
    assert_eq!(saved(&first), before);
    assert!(!current.join(EXTRA).exists());
    assert_eq!(proven(&cache).len(), 2);
    for serial in 1..13 {
        seed_with(&cache, serial, &extras, false);
    }
    let other_copies: Vec<_> = proven(&cache)
        .into_iter()
        .filter(|g| g.path != current)
        .collect();
    assert_eq!(other_copies.len(), 13);
    assert_eq!(materialize(support.path()).unwrap(), current);
    for (i, copy) in other_copies.iter().enumerate() {
        if i < 4 {
            assert!(!copy.path.exists(), "{}", copy.path.display());
        } else {
            assert_eq!(fs::read(copy.path.join(EXTRA)).unwrap(), extras[0].1);
        }
    }
    assert!(!support.path().join(DIAGNOSTIC).exists());
}

#[test]
fn cache_boundaries_prune_oldest_proven_copies_excluding_unknowns_and_selected() {
    for count in [0usize, 9, 10, 11, 14] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        let unknown = cache.join("aaaaaaaaaaaa");
        fs::create_dir_all(&unknown).unwrap();
        fs::write(unknown.join("sentinel"), b"unowned").unwrap();
        for i in 0..count {
            seed(&cache, i);
        }
        let before = proven(&cache);
        let root = materialize(support.path()).unwrap();
        assert_eq!(proven(&cache).len(), (count + 1).min(10));
        for victim in before.iter().take(count.saturating_sub(9)) {
            assert!(!victim.path.exists());
        }
        let age = fs::metadata(&root).unwrap().modified().unwrap();
        for i in 20..32 {
            seed(&cache, i);
        }
        let candidates: Vec<_> = proven(&cache)
            .into_iter()
            .filter(|g| g.path != root)
            .collect();
        assert_eq!(materialize(support.path()).unwrap(), root);
        assert_eq!(fs::metadata(&root).unwrap().modified().unwrap(), age);
        assert_eq!(proven(&cache).len(), 10);
        for victim in candidates.iter().take(candidates.len() - 9) {
            assert!(!victim.path.exists());
        }
        assert_eq!(fs::read(unknown.join("sentinel")).unwrap(), b"unowned");
        validate(&root).unwrap();
    }
}

#[test]
fn equal_publication_age_uses_lexical_order() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path();
    let mut entries = [seed(cache, 1), seed(cache, 2)];
    entries.sort();
    let mut generations = proven(cache);
    for g in &mut generations {
        g.published = SystemTime::UNIX_EPOCH;
    }
    sort(&mut generations);
    assert_eq!(
        generations.iter().map(|g| &g.path).collect::<Vec<_>>(),
        entries.iter().collect::<Vec<_>>()
    );
}

#[test]
fn a_damaged_current_generation_fails_without_overwrite_or_pruning() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    fs::write(root.join("package.json"), b"collision").unwrap();
    let cache = root.parent().unwrap();
    for i in 0..11 {
        seed(cache, i);
    }
    let before = saved(cache);
    assert!(materialize(support.path())
        .unwrap_err()
        .contains("changed bundled asset"));
    assert_eq!(saved(cache), before);
}

#[test]
fn reuse_does_not_return_a_selected_copy_damaged_during_pruning() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    let asset = root.join(SKILL);
    let error = materialize_with(support.path(), |cache, directory, selected, issues| {
        prune(cache, directory, selected, issues)?;
        fs::write(&asset, b"changed during pruning").unwrap();
        Ok(())
    })
    .unwrap_err();
    assert!(error.contains("changed bundled asset"));
    assert_eq!(fs::read(asset).unwrap(), b"changed during pruning");
}

#[test]
fn removal_failures_do_not_prevent_publication_and_reuse_can_prune_past_them() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    for i in 0..10 {
        seed(&cache, i);
    }
    let oldest = proven(&cache).remove(0).path;
    let before = saved(&cache);
    let root = materialize_with(support.path(), |cache, directory, selected, issues| {
        prune_with(cache, directory, selected, issues, |_, _| {
            Err("injected permission failure".into())
        })
    })
    .unwrap();
    validate(&root).unwrap();
    assert_eq!(
        proven(&cache).len(),
        11,
        "a failed cap must not block publication"
    );
    let Saved::Directory(mut after) = saved(&cache) else {
        panic!("expected a directory")
    };
    after.remove(root.file_name().unwrap());
    assert_eq!(Saved::Directory(after), before);
    let report = fs::read_to_string(support.path().join(DIAGNOSTIC)).unwrap();
    assert_eq!(report.matches("injected permission failure").count(), 10);

    let before = saved(&oldest);
    let reused = materialize_with(support.path(), |cache, directory, selected, issues| {
        prune_with(cache, directory, selected, issues, |p, tree| {
            if p == oldest {
                Err("still cannot remove oldest".into())
            } else {
                remove(directory, p, tree)
            }
        })
    })
    .unwrap();
    assert_eq!(root, reused);
    assert_eq!(saved(&oldest), before);
    assert_eq!(proven(&cache).len(), 10);
    let report = fs::read_to_string(support.path().join(DIAGNOSTIC)).unwrap();
    assert_eq!(report.lines().count(), 2);
    assert!(report.contains(&oldest.display().to_string()));
    assert!(report.contains("still cannot remove oldest"));
    assert!(!report.contains("injected permission failure"));
}

#[cfg(unix)]
#[test]
fn diagnostic_never_follows_a_link_and_failure_does_not_block_preparation() {
    use std::os::unix::fs::symlink;
    let support = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let sentinel = outside.path().join("skill-cache.txt");
    fs::write(&sentinel, b"outside diagnostic").unwrap();
    let cache = support.path().join("harness-skills");
    fs::write(seed(&cache, 1).join(SKILL), b"changed").unwrap();
    let diagnostics = support.path().join("diagnostics");
    symlink(outside.path(), &diagnostics).unwrap();
    let root = materialize(support.path()).unwrap();
    assert_eq!(fs::read_link(&diagnostics).unwrap(), outside.path());
    assert_eq!(fs::read(&sentinel).unwrap(), b"outside diagnostic");
    fs::remove_file(&diagnostics).unwrap();
    fs::create_dir(&diagnostics).unwrap();
    let report = support.path().join(DIAGNOSTIC);
    symlink(&sentinel, &report).unwrap();
    assert_eq!(materialize(support.path()).unwrap(), root);
    assert!(!report.is_symlink());
    assert!(fs::read_to_string(&report)
        .unwrap()
        .contains("generation digest"));
    assert_eq!(fs::read(&sentinel).unwrap(), b"outside diagnostic");
}

#[cfg(unix)]
#[test]
fn replaced_targets_never_follow_outside_links() {
    use std::os::unix::fs::symlink;
    let support = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("sentinel"), b"outside").unwrap();
    let cache = support.path().join("harness-skills");
    let victim = seed(&cache, 1);
    let tree = snapshot(&victim).unwrap();
    let directory = lock(&cache).unwrap();
    let unrelated = cache.join("operator-notes");
    fs::create_dir(&unrelated).unwrap();
    fs::write(unrelated.join("sentinel"), b"unowned notes").unwrap();
    let moved = cache.join("reviewed-backup");
    fs::rename(&victim, &moved).unwrap();
    symlink(outside.path(), &victim).unwrap();
    assert!(remove(&directory, &victim, &tree).is_err());
    assert_eq!(fs::read_link(&victim).unwrap(), outside.path());
    fs::remove_file(&victim).unwrap();
    fs::rename(&moved, &victim).unwrap();
    let skill = victim.join(SKILL);
    fs::remove_file(&skill).unwrap();
    symlink(outside.path().join("sentinel"), &skill).unwrap();
    assert!(remove(&directory, &victim, &tree).is_err());
    assert_eq!(
        fs::read_link(&skill).unwrap(),
        outside.path().join("sentinel")
    );
    assert_eq!(
        fs::read(outside.path().join("sentinel")).unwrap(),
        b"outside"
    );
    assert_eq!(
        fs::read(unrelated.join("sentinel")).unwrap(),
        b"unowned notes"
    );
}

#[cfg(unix)]
#[test]
fn inserted_unowned_descendant_is_not_swept_and_no_replace_publication_is_atomic() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path();
    let victim = seed(cache, 1);
    let tree = snapshot(&victim).unwrap();
    fs::write(victim.join("unowned"), b"keep").unwrap();
    let directory = lock(cache).unwrap();
    assert!(remove(&directory, &victim, &tree).is_err());
    assert_eq!(fs::read(victim.join("unowned")).unwrap(), b"keep");
    let staging = tempfile::Builder::new()
        .prefix(".preparing-")
        .tempdir_in(cache)
        .unwrap();
    let target = cache.join("aaaaaaaaaaaa");
    fs::create_dir(&target).unwrap();
    assert!(publish(&directory, staging.path(), &target).is_err());
    assert!(target.is_dir());
    assert!(staging.path().is_dir());
}

#[test]
#[ignore = "subprocess entrypoint; invoked by process coordination regression"]
fn process_materialize_helper() {
    let support = PathBuf::from(std::env::var_os("PIVAN_SKILL_TEST_SUPPORT").unwrap());
    let root = materialize(&support).unwrap();
    validate(&root).unwrap();
}

#[test]
fn independent_processes_reconcile_one_cache_and_share_the_directory_lock() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    for i in 0..14 {
        seed(&cache, i);
    }
    let executable = std::env::current_exe().unwrap();
    let lock = lock(&cache).unwrap();
    let mut child = std::process::Command::new("python3")
        .args(["-c", "import fcntl,os,sys; fd=os.open(sys.argv[1],os.O_RDONLY)\ntry: fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(0)\nsys.exit(1)"])
        .arg(&cache).spawn().unwrap();
    assert!(
        child.wait().unwrap().success(),
        "another process must observe the same lock inode"
    );
    drop(lock);
    let children: Vec<_> = (0..6)
        .map(|_| {
            std::process::Command::new(&executable)
                .args([
                    "--exact",
                    "bundled_skills::retention::tests::process_materialize_helper",
                    "--ignored",
                ])
                .env("PIVAN_SKILL_TEST_SUPPORT", support.path())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::piped())
                .spawn()
                .unwrap()
        })
        .collect();
    for child in children {
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    assert_eq!(proven(&cache).len(), 10);
    validate(&cache.join(generation())).unwrap();
}

#[test]
#[ignore = "explicit disposable nonvisual smoke; requires a fresh exact scratch root"]
fn disposable_retention_smoke() {
    let support = PathBuf::from(std::env::var_os("PIVAN_SKILL_SMOKE_ROOT").unwrap());
    fs::create_dir(&support).expect("smoke root must be fresh");
    let cache = support.join("harness-skills");
    for i in 0..13 {
        seed(&cache, i);
    }
    let before: Vec<_> = proven(&cache)
        .iter()
        .map(|g| g.path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    let root = materialize(&support).unwrap();
    let after: Vec<_> = proven(&cache)
        .iter()
        .map(|g| g.path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    assert_eq!(after.len(), 10);
    assert_eq!(materialize(&support).unwrap(), root);
    validate(&root).unwrap();
    println!(
        "{}",
        serde_json::json!({"beforeOldestFirst":before,"afterOldestFirst":after,"count":10,"reused":true,"current":root,"currentInventoryValidated":true,"sourceRouteReference":"NativeStartDriver::prepare -> bundled_skills::materialize (source inspected; no app launch)"})
    );
}
