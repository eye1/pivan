use super::super::{context, generation, materialize, preview_path, validate};
use super::ownership::{ASSISTANT_HELPER, COORDINATOR_HELPER, REVIEW_HELPER};
use super::*;
use sha2::{Digest, Sha256};

fn publish_retained(root: &Path, assets: &[&str]) -> (PathBuf, String) {
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(context(Path::new("<generation-root>")).as_bytes());
    for relative in assets {
        let bytes = fs::read(root.join(relative)).unwrap();
        digest.update(relative.as_bytes());
        digest.update([0]);
        digest.update((bytes.len() as u64).to_be_bytes());
        digest.update(bytes);
    }
    let name = format!("{:x}", digest.finalize())
        .get(..12)
        .unwrap()
        .to_owned();
    let retained = root.parent().unwrap().join(&name);
    fs::rename(root, &retained).unwrap();
    fs::write(retained.join("pivan-skill-context.txt"), context(&retained)).unwrap();
    (retained, name)
}

fn seed(cache: &Path, serial: usize) -> PathBuf {
    fs::create_dir_all(cache).unwrap();
    let root = cache.join(".preparing-seed");
    let mut assets = Vec::new();
    for (relative, bytes) in ASSETS {
        let full = root.join(relative);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(&full, bytes).unwrap();
        assets.push(*relative);
    }
    let skill = root.join(".agents/skills/task/SKILL.md");
    let mut bytes = fs::read(&skill).unwrap();
    bytes.extend_from_slice(format!("\nretained fixture revision {serial}\n").as_bytes());
    fs::write(&skill, bytes).unwrap();
    let (retained, name) = publish_retained(&root, &assets);
    owned(&retained, &name).unwrap();
    retained
}

#[test]
fn compact_identity_is_original_sha256_prefix_and_preview_stays_bounded() {
    let support = tempfile::tempdir().unwrap();
    let current = materialize(support.path()).unwrap();
    assert_eq!(current.file_name().unwrap().len(), 12);
    let mut original = Sha256::new();
    original.update(b"pivan-skill-generation-v1\0");
    original.update(context(Path::new("<generation-root>")).as_bytes());
    for (path, bytes) in ASSETS {
        original.update(path.as_bytes());
        original.update([0]);
        original.update((bytes.len() as u64).to_be_bytes());
        original.update(bytes);
    }
    assert_eq!(
        current.file_name().unwrap().to_str().unwrap(),
        format!("{:x}", original.finalize()).get(..12).unwrap()
    );
    let retained = seed(&support.path().join("harness-skills"), 0);
    let asset = retained.join(".agents/skills/task/task-state.md");
    assert_eq!(
        preview_path(support.path(), &asset),
        Some(asset.canonicalize().unwrap())
    );
    assert!(preview_path(support.path(), &retained.join("pivan-skill-context.txt")).is_none());
    for name in [
        "a".repeat(11),
        "A".repeat(12),
        "g".repeat(12),
        "a".repeat(13),
    ] {
        assert!(!generation_name(&name));
    }
}

#[test]
fn renamed_retained_generation_uses_original_bytes_not_current_compiled_bytes() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    let skill = root.join(".agents/skills/task/SKILL.md");
    let mut bytes = fs::read(&skill).unwrap();
    bytes.extend_from_slice(b"\nRetained canonical revision\n");
    fs::write(&skill, &bytes).unwrap();
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(context(Path::new("<generation-root>")).as_bytes());
    for (relative, _) in ASSETS {
        let bytes = fs::read(root.join(relative)).unwrap();
        digest.update(relative.as_bytes());
        digest.update([0]);
        digest.update((bytes.len() as u64).to_be_bytes());
        digest.update(bytes);
    }
    let hash = format!("{:x}", digest.finalize());
    let short_hash = hash.get(..12).unwrap();
    let retained = root.parent().unwrap().join(short_hash);
    fs::rename(&root, &retained).unwrap();
    fs::write(retained.join("pivan-skill-context.txt"), context(&retained)).unwrap();
    owned(&retained, short_hash).unwrap();
    assert!(validate(&retained).is_err());
    let current = materialize(support.path()).unwrap();
    assert_ne!(current, retained);
    assert_eq!(
        fs::read(retained.join(".agents/skills/task/SKILL.md")).unwrap(),
        bytes
    );
    let mismatched =
        String::from_utf8(bytes)
            .unwrap()
            .replacen("name: task", "name: other-task", 1);
    fs::write(retained.join(".agents/skills/task/SKILL.md"), &mismatched).unwrap();
    assert!(owned(&retained, short_hash)
        .unwrap_err()
        .contains("canonical skill identity does not match its path"));
    assert_eq!(
        fs::read_to_string(retained.join(".agents/skills/task/SKILL.md")).unwrap(),
        mismatched
    );
}

fn seed_canonical_without(support: &Path, omitted: &[&str]) -> (PathBuf, String) {
    let root = materialize(support).unwrap();
    for relative in omitted {
        fs::remove_file(root.join(relative)).unwrap();
    }
    let skill = root.join(".agents/skills/task/SKILL.md");
    let mut retained_bytes = fs::read(&skill).unwrap();
    retained_bytes.extend_from_slice(b"\nRetained pre-helper canonical revision\n");
    fs::write(&skill, retained_bytes).unwrap();
    let assets: Vec<_> = ASSETS
        .iter()
        .map(|(p, _)| *p)
        .filter(|p| !omitted.contains(p))
        .collect();
    publish_retained(&root, &assets)
}

#[test]
fn canonical_generation_before_coordinator_helper_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_canonical_without(
        support.path(),
        &[COORDINATOR_HELPER, REVIEW_HELPER, ASSISTANT_HELPER],
    );
    let skill = old.join(".agents/skills/task/SKILL.md");
    let before = fs::read(&skill).unwrap();
    owned(&old, &name).unwrap();
    assert!(validate(&old).is_err(), "history is not current inventory");
    let current = materialize(support.path()).unwrap();
    assert!(current.join(COORDINATOR_HELPER).is_file());
    assert_eq!(fs::read(&skill).unwrap(), before);
}

#[test]
fn canonical_generation_before_review_helper_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_canonical_without(support.path(), &[REVIEW_HELPER, ASSISTANT_HELPER]);
    owned(&old, &name).unwrap();
    assert!(materialize(support.path())
        .unwrap()
        .join(REVIEW_HELPER)
        .is_file());
}

#[test]
fn canonical_generation_before_assistant_helper_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_canonical_without(support.path(), &[ASSISTANT_HELPER]);
    let skill = old.join(".agents/skills/epic/SKILL.md");
    let before = fs::read(&skill).unwrap();
    owned(&old, &name).unwrap();
    let current = materialize(support.path()).unwrap();
    assert!(current.join(ASSISTANT_HELPER).is_file());
    assert!(!old.join(ASSISTANT_HELPER).exists());
    assert_eq!(fs::read(&skill).unwrap(), before);
}

#[test]
fn assistant_helper_without_review_helper_is_refused() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_canonical_without(support.path(), &[REVIEW_HELPER]);
    assert!(owned(&old, &name)
        .unwrap_err()
        .contains("unknown additive canonical assistant helper inventory"));
}

#[test]
fn review_helper_without_coordinator_helper_is_refused() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) =
        seed_canonical_without(support.path(), &[COORDINATOR_HELPER, ASSISTANT_HELPER]);
    assert!(owned(&old, &name)
        .unwrap_err()
        .contains("unknown additive canonical review helper inventory"));
}

#[test]
fn incomplete_or_mixed_generation_fails_closed_without_pruning() {
    for damage in [
        ".agents/skills/smoke-testing/SKILL.md",
        "prompts/unexpected.md",
    ] {
        let support = tempfile::tempdir().unwrap();
        let root = materialize(support.path()).unwrap();
        let target = root.join(damage);
        if target.exists() {
            fs::remove_file(&target).unwrap();
        } else {
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(&target, "independent mixed bytes").unwrap();
        }
        assert!(materialize(support.path()).is_err(), "{damage}");
        assert!(root.join(".agents/skills/task/SKILL.md").is_file());
    }
}

#[test]
fn prompt_free_generation_accepts_an_absent_prompts_field_but_not_null() {
    let support = tempfile::tempdir().unwrap();
    let old = seed(&support.path().join("harness-skills"), 1);
    let name = old.file_name().unwrap().to_str().unwrap();
    owned(&old, name).unwrap();
    let manifest = old.join("package.json");
    let mut value: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    value["pi"]["prompts"] = serde_json::Value::Null;
    fs::write(&manifest, serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(owned(&old, name)
        .unwrap_err()
        .contains("retained prompt manifest does not match known inventory"));
}

#[test]
fn mixed_cache_boundaries_prune_oldest_before_publication_and_on_reuse() {
    for count in [0, 9, 10, 11, 14] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        fs::create_dir(&cache).unwrap();
        for i in 0..count {
            seed(&cache, i);
        }
        let before = inventory(&cache).unwrap();
        let expected_removed: Vec<_> = before
            .iter()
            .take(count.saturating_sub(9))
            .map(|g| g.path.clone())
            .collect();
        let root = materialize(support.path()).unwrap();
        assert_eq!(inventory(&cache).unwrap().len(), (count + 1).min(10));
        for path in expected_removed {
            assert!(!path.exists());
        }
        validate(&root).unwrap();
        let age = fs::metadata(&root).unwrap().modified().unwrap();
        assert_eq!(root, materialize(support.path()).unwrap());
        assert_eq!(age, fs::metadata(&root).unwrap().modified().unwrap());
        for i in 20..32 {
            seed(&cache, i);
        }
        let candidates: Vec<_> = inventory(&cache)
            .unwrap()
            .into_iter()
            .filter(|g| g.path != root)
            .collect();
        let victims: Vec<_> = candidates
            .iter()
            .take(candidates.len() - 9)
            .map(|g| g.path.clone())
            .collect();
        assert_eq!(materialize(support.path()).unwrap(), root);
        assert_eq!(inventory(&cache).unwrap().len(), 10);
        for path in victims {
            assert!(!path.exists());
        }
        validate(&root).unwrap();
    }
}

#[test]
fn equal_publication_age_uses_lexical_order() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path();
    let mut entries = [seed(cache, 1), seed(cache, 2)];
    entries.sort();
    let mut generations = inventory(cache).unwrap();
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
fn collision_and_ambiguous_ownership_preserve_bytes_without_pruning() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    fs::write(root.join("package.json"), b"collision").unwrap();
    let cache = root.parent().unwrap();
    for i in 0..11 {
        seed(cache, i);
    }
    assert!(materialize(support.path()).is_err());
    assert_eq!(fs::read(root.join("package.json")).unwrap(), b"collision");
    assert_eq!(fs::read_dir(cache).unwrap().count(), 12);
    let support = tempfile::tempdir().unwrap();
    let unknown = support.path().join("harness-skills/aaaaaaaaaaaa");
    fs::create_dir_all(&unknown).unwrap();
    fs::write(unknown.join("sentinel"), b"unowned").unwrap();
    assert!(materialize(support.path()).is_err());
    assert_eq!(fs::read(unknown.join("sentinel")).unwrap(), b"unowned");
    assert!(!support
        .path()
        .join("harness-skills")
        .join(generation())
        .exists());
}

#[test]
fn partial_prune_failure_is_truthful_and_reserves_no_publication() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path();
    for i in 0..12 {
        seed(cache, i);
    }
    let directory = lock(cache).unwrap();
    let mut calls = 0;
    let error = prune_with(cache, &cache.join(generation()), true, |p, tree| {
        calls += 1;
        if calls == 2 {
            return Err("injected permission failure".into());
        }
        remove(&directory, p, tree)
    })
    .unwrap_err();
    assert!(error.contains("after 1 complete removals"));
    assert!(error.contains("injected permission failure"));
    assert_eq!(inventory(cache).unwrap().len(), 11);
    assert!(!cache.join(generation()).exists());
}

#[cfg(unix)]
#[test]
fn unsafe_unowned_and_replaced_targets_never_follow_outside_links() {
    use std::os::unix::fs::symlink;
    let support = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("sentinel"), b"outside").unwrap();
    let cache = support.path().join("harness-skills");
    fs::create_dir(&cache).unwrap();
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
    assert!(fs::symlink_metadata(&victim)
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(inventory(&cache).is_err());
    fs::remove_file(&victim).unwrap();
    fs::rename(&moved, &victim).unwrap();
    let skill = victim.join(".agents/skills/task/SKILL.md");
    fs::remove_file(&skill).unwrap();
    symlink(outside.path().join("sentinel"), &skill).unwrap();
    assert!(remove(&directory, &victim, &tree).is_err());
    assert!(skill.is_symlink());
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
    fs::create_dir(&cache).unwrap();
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
    let mut children: Vec<_> = (0..6)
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
    for child in children.drain(..) {
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    assert_eq!(inventory(&cache).unwrap().len(), 10);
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
    let before: Vec<_> = inventory(&cache)
        .unwrap()
        .iter()
        .map(|g| g.path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    let root = materialize(&support).unwrap();
    let after: Vec<_> = inventory(&cache)
        .unwrap()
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
