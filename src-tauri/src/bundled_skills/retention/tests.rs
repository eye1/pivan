use super::super::{context, generation, materialize, preview_path, validate};
use super::generation_compat::{
    COORDINATOR_HELPER, LATER_CANONICAL_HELPER, LATER_CANONICAL_SKILL, LATEST_CANONICAL_SKILL,
    NEWEST_CANONICAL_HELPER, RETIRED_HELPER, RETIRED_HELPER_ANCHOR, RETIRED_SKILL_ANCHOR,
    RETIRED_SKILL_ASSETS, REVIEW_HELPER,
};
use super::*;
use sha2::{Digest, Sha256};

const CANONICAL_ONLY_HELPERS: [&str; 4] = [
    LATER_CANONICAL_HELPER,
    NEWEST_CANONICAL_HELPER,
    COORDINATOR_HELPER,
    REVIEW_HELPER,
];

fn pre_rename_path(path: &str) -> String {
    path.replace("/epic/", "/rh-epic/")
        .replace("/gh-git/", "/rh-gh-git/")
        .replace("/resolve-conflicts/", "/rh-resolve-conflicts/")
        .replace("/task/", "/rh-task/")
}

fn seed(cache: &Path, serial: usize, legacy: bool, prompt: bool) -> PathBuf {
    seed_inventory(cache, serial, legacy, prompt, 8)
}

fn seed_inventory(
    cache: &Path,
    serial: usize,
    legacy: bool,
    prompt: bool,
    skills: usize,
) -> PathBuf {
    seed_inventory_with_retired(cache, serial, legacy, prompt, skills, true)
}

fn seed_inventory_with_retired(
    cache: &Path,
    serial: usize,
    legacy: bool,
    prompt: bool,
    skills: usize,
    retired: bool,
) -> PathBuf {
    fs::create_dir_all(cache).unwrap();
    let suffix = format!("\nretained fixture revision {serial}\n");
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(format!("{}{suffix}", context(Path::new("<generation-root>"))).as_bytes());
    let mut assets: Vec<_> = ASSETS
        .iter()
        .filter(|(p, _)| !CANONICAL_ONLY_HELPERS.contains(p))
        .map(|(p, b)| {
            (
                pre_rename_path(p),
                if *p == ".agents/skills/task/SKILL.md" {
                    [*b, suffix.as_bytes()].concat()
                } else if *p == "package.json" {
                    let mut manifest: serde_json::Value = serde_json::from_slice(b).unwrap();
                    if prompt {
                        manifest["pi"]["prompts"] = serde_json::json!(["./prompts/rh-hygiene.md"]);
                    } else {
                        manifest["pi"].as_object_mut().unwrap().remove("prompts");
                    }
                    serde_json::to_vec(&manifest).unwrap()
                } else {
                    b.to_vec()
                },
            )
        })
        .collect();
    assets.retain(|(p, _)| {
        (*p != ".agents/skills/smoke-testing/SKILL.md" || skills >= 9)
            && (*p != ".agents/skills/pragmatic-engineering/SKILL.md" || skills >= 10)
            && (*p != ".agents/skills/ci-design/SKILL.md" || skills >= 11)
            && (*p != ".agents/skills/rh-epic/repo-catalog-schema.md" || skills >= 12)
            && *p != LATER_CANONICAL_SKILL
            && *p != LATEST_CANONICAL_SKILL
    });
    if retired {
        let anchor = assets
            .iter()
            .position(|(p, _)| *p == RETIRED_SKILL_ANCHOR)
            .unwrap();
        for (offset, p) in RETIRED_SKILL_ASSETS.iter().enumerate() {
            assets.insert(
                anchor + 1 + offset,
                (
                    p.to_string(),
                    format!("Retired skill fixture {p}\n").into_bytes(),
                ),
            );
        }
    }
    if prompt {
        assets.insert(
            1,
            (
                "prompts/rh-hygiene.md".to_string(),
                b"Historical prompt fixture\n".to_vec(),
            ),
        );
        let anchor = assets
            .iter()
            .position(|(p, _)| *p == RETIRED_HELPER_ANCHOR)
            .unwrap();
        assets.insert(
            anchor + 1,
            (
                RETIRED_HELPER.to_string(),
                b"Retired helper fixture\n".to_vec(),
            ),
        );
    }
    for (p, b) in &assets {
        digest.update(p.as_bytes());
        digest.update([0]);
        digest.update((b.len() as u64).to_be_bytes());
        digest.update(b);
    }
    let hash = format!("{:x}", digest.finalize());
    let root = cache.join(if legacy {
        &hash
    } else {
        hash.get(..12).unwrap()
    });
    for (p, b) in assets {
        let full = root.join(p);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(full, b).unwrap();
    }
    fs::write(
        root.join("pivan-skill-context.txt"),
        format!("{}{suffix}", context(&root)),
    )
    .unwrap();
    owned(&root, root.file_name().unwrap().to_str().unwrap()).unwrap();
    root
}

#[test]
fn compact_identity_is_original_sha256_prefix_and_legacy_preview_stays_bounded() {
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
    let legacy = seed(&support.path().join("harness-skills"), 0, true, false);
    assert_eq!(legacy.file_name().unwrap().len(), 64);
    let asset = legacy.join(".agents/skills/rh-task/task-state.md");
    assert_eq!(
        preview_path(support.path(), &asset),
        Some(asset.canonicalize().unwrap())
    );
    assert!(preview_path(support.path(), &legacy.join("pivan-skill-context.txt")).is_none());
    for name in [
        "a".repeat(11),
        "A".repeat(12),
        "g".repeat(64),
        "a".repeat(13),
    ] {
        assert!(!generation_name(&name));
    }
}

#[test]
fn retired_prompt_generations_coexist_with_prompt_free_current_generation() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let old_long = seed(&cache, 1, true, true);
    let old_short = seed(&cache, 2, false, true);
    let older_without_prompt = seed(&cache, 3, true, false);
    let before = fs::read(old_long.join("prompts/rh-hygiene.md")).unwrap();
    assert!(!old_long.join(".agents/skills/smoke-testing").exists());
    assert!(!old_long
        .join(".agents/skills/rh-epic/repo-catalog-schema.md")
        .exists());
    let current = materialize(support.path()).unwrap();
    assert_eq!(materialize(support.path()).unwrap(), current);
    assert!(!current.join("prompts").exists());
    assert!(current
        .join(".agents/skills/smoke-testing/SKILL.md")
        .is_file());
    assert_eq!(inventory(&cache).unwrap().len(), 4);
    assert_eq!(
        fs::read(old_long.join("prompts/rh-hygiene.md")).unwrap(),
        before
    );
    assert!(old_short.join("prompts/rh-hygiene.md").is_file());
    assert!(!older_without_prompt.join("prompts").exists());
    validate(&current).unwrap();
}

#[test]
fn pre_judgment_inventories_remain_readable_and_byte_preserved() {
    for legacy in [false, true] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        let eight = seed(&cache, 1, legacy, false);
        let nine = seed_inventory(&cache, 2, legacy, false, 9);
        let ten = seed_inventory(&cache, 3, legacy, false, 10);
        assert!(!eight.join(".agents/skills/smoke-testing").exists());
        assert!(!nine.join(".agents/skills/pragmatic-engineering").exists());
        let smoke = nine.join(".agents/skills/smoke-testing/SKILL.md");
        let before = fs::read(&smoke).unwrap();
        let current = materialize(support.path()).unwrap();
        assert_eq!(fs::read(&smoke).unwrap(), before);
        assert_eq!(
            preview_path(support.path(), &smoke),
            Some(smoke.canonicalize().unwrap())
        );
        assert!(ten
            .join(".agents/skills/pragmatic-engineering/SKILL.md")
            .is_file());
        assert_eq!(inventory(&cache).unwrap().len(), 4);
        validate(&current).unwrap();
        assert_eq!(materialize(support.path()).unwrap(), current);
    }
}

#[test]
fn pre_ci_design_history_without_retired_fleet_is_preserved() {
    for legacy in [false, true] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        let old = seed_inventory_with_retired(&cache, 1, legacy, false, 10, false);
        assert!(!old.join(".agents/skills/ci-design").exists());
        assert!(!old.join(".agents/skills/rh-gh-git-fleet").exists());
        let asset = old.join(".agents/skills/pragmatic-engineering/SKILL.md");
        let before = fs::read(&asset).unwrap();
        assert!(validate(&old).is_err(), "history is not current inventory");
        let current = materialize(support.path()).unwrap();
        assert_eq!(fs::read(&asset).unwrap(), before);
        assert!(current.join(".agents/skills/ci-design/SKILL.md").is_file());
        assert_eq!(materialize(support.path()).unwrap(), current);
        assert_eq!(inventory(&cache).unwrap().len(), 2);
    }
}

#[test]
fn complete_pre_rename_packages_keep_all_four_identities_and_helper_previews() {
    for legacy in [false, true] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        let old = seed_inventory_with_retired(&cache, 1, legacy, false, 12, false);
        for relative in [
            "rh-epic/SKILL.md",
            "rh-gh-git/SKILL.md",
            "rh-resolve-conflicts/SKILL.md",
            "rh-task/SKILL.md",
            "rh-epic/repo-catalog-schema.md",
            "rh-task/task-state.md",
        ] {
            let asset = old.join(".agents/skills").join(relative);
            let before = fs::read(&asset).unwrap();
            assert_eq!(
                preview_path(support.path(), &asset),
                Some(asset.canonicalize().unwrap())
            );
            materialize(support.path()).unwrap();
            assert_eq!(fs::read(&asset).unwrap(), before);
        }
        assert!(!old.join(".agents/skills/task").exists());
        assert_eq!(inventory(&cache).unwrap().len(), 2);
    }
}

#[test]
fn mixed_old_and_canonical_assets_fail_closed_without_pruning() {
    for canonical_first in [false, true] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        let root = if canonical_first {
            materialize(support.path()).unwrap()
        } else {
            seed_inventory_with_retired(&cache, 1, false, false, 12, false)
        };
        let unexpected = root.join(if canonical_first {
            ".agents/skills/rh-task/SKILL.md"
        } else {
            ".agents/skills/epic/SKILL.md"
        });
        fs::create_dir_all(unexpected.parent().unwrap()).unwrap();
        fs::write(&unexpected, "independent mixed bytes").unwrap();
        assert!(materialize(support.path()).is_err());
        assert_eq!(
            fs::read_to_string(&unexpected).unwrap(),
            "independent mixed bytes"
        );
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
    let mismatched = String::from_utf8(bytes)
        .unwrap()
        .replacen("name: task", "name: rh-task", 1);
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
        let asset = root.join(relative);
        if relative.ends_with("/SKILL.md") {
            fs::remove_dir_all(asset.parent().unwrap()).unwrap();
        } else {
            fs::remove_file(asset).unwrap();
        }
    }
    let skill = root.join(".agents/skills/task/SKILL.md");
    let mut retained_bytes = fs::read(&skill).unwrap();
    retained_bytes.extend_from_slice(b"\nRetained pre-helper canonical revision\n");
    fs::write(&skill, retained_bytes).unwrap();
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(context(Path::new("<generation-root>")).as_bytes());
    for (relative, _) in ASSETS.iter().filter(|(p, _)| !omitted.contains(p)) {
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
    fs::rename(&root, &retained).unwrap();
    fs::write(retained.join("pivan-skill-context.txt"), context(&retained)).unwrap();
    (retained, name)
}

fn seed_pre_coordinator_canonical(support: &Path, omitted: &[&str]) -> (PathBuf, String) {
    let mut omitted = omitted.to_vec();
    omitted.extend([COORDINATOR_HELPER, REVIEW_HELPER]);
    seed_canonical_without(support, &omitted)
}

#[test]
fn canonical_generation_before_coordinator_helper_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_coordinator_canonical(support.path(), &[]);
    let previous_helper = old.join(NEWEST_CANONICAL_HELPER);
    let before = fs::read(&previous_helper).unwrap();
    owned(&old, &name).unwrap();
    assert!(validate(&old).is_err(), "history is not current inventory");
    let current = materialize(support.path()).unwrap();
    assert!(current.join(COORDINATOR_HELPER).is_file());
    assert_eq!(fs::read(&previous_helper).unwrap(), before);
}

#[test]
fn canonical_generation_before_review_helper_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_canonical_without(support.path(), &[REVIEW_HELPER]);
    owned(&old, &name).unwrap();
    assert!(materialize(support.path())
        .unwrap()
        .join(REVIEW_HELPER)
        .is_file());
}

#[test]
fn coordinator_helper_without_creation_helper_is_not_historical() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) =
        seed_canonical_without(support.path(), &[NEWEST_CANONICAL_HELPER, REVIEW_HELPER]);
    assert!(owned(&old, &name)
        .unwrap_err()
        .contains("unknown additive canonical coordinator helper inventory"));
}

fn seed_pre_documentation_canonical(support: &Path) -> (PathBuf, String) {
    seed_pre_coordinator_canonical(
        support,
        &[
            LATER_CANONICAL_SKILL,
            LATER_CANONICAL_HELPER,
            LATEST_CANONICAL_SKILL,
            NEWEST_CANONICAL_HELPER,
        ],
    )
}

#[test]
fn canonical_generation_before_creation_helper_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_coordinator_canonical(support.path(), &[NEWEST_CANONICAL_HELPER]);
    owned(&old, &name).unwrap();
    assert!(validate(&old).is_err(), "history is not current inventory");
    let skill = old.join(".agents/skills/task/SKILL.md");
    let before = fs::read(&skill).unwrap();
    let current = materialize(support.path()).unwrap();
    assert_ne!(current, old);
    assert!(old.join(LATEST_CANONICAL_SKILL).is_file());
    assert!(!old.join(NEWEST_CANONICAL_HELPER).exists());
    assert!(current.join(NEWEST_CANONICAL_HELPER).is_file());
    assert_eq!(fs::read(&skill).unwrap(), before);
    assert_eq!(
        preview_path(support.path(), &skill),
        Some(skill.canonicalize().unwrap())
    );
    assert_eq!(materialize(support.path()).unwrap(), current);
}

#[test]
fn creation_helper_without_its_preceding_skill_is_not_historical() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_coordinator_canonical(support.path(), &[LATEST_CANONICAL_SKILL]);
    let helper = old.join(NEWEST_CANONICAL_HELPER);
    let before = fs::read(&helper).unwrap();
    assert!(owned(&old, &name)
        .unwrap_err()
        .contains("unknown additive canonical creation helper inventory"));
    assert!(materialize(support.path()).is_err());
    assert_eq!(fs::read(&helper).unwrap(), before);
}

#[test]
fn canonical_generation_before_ui_design_skill_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_coordinator_canonical(
        support.path(),
        &[LATEST_CANONICAL_SKILL, NEWEST_CANONICAL_HELPER],
    );
    owned(&old, &name).unwrap();
    assert!(validate(&old).is_err(), "history is not current inventory");
    let skill = old.join(".agents/skills/task/SKILL.md");
    let before = fs::read(&skill).unwrap();
    let current = materialize(support.path()).unwrap();
    assert_ne!(current, old);
    assert!(old.join(LATER_CANONICAL_HELPER).is_file());
    assert!(!old.join(".agents/skills/ui-design").exists());
    assert!(current.join(LATEST_CANONICAL_SKILL).is_file());
    assert_eq!(fs::read(&skill).unwrap(), before);
    assert_eq!(
        preview_path(support.path(), &skill),
        Some(skill.canonicalize().unwrap())
    );
    assert_eq!(materialize(support.path()).unwrap(), current);
}

#[test]
fn ui_design_skill_without_its_preceding_helper_is_not_historical() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_coordinator_canonical(
        support.path(),
        &[LATER_CANONICAL_HELPER, NEWEST_CANONICAL_HELPER],
    );
    let skill = old.join(LATEST_CANONICAL_SKILL);
    let before = fs::read(&skill).unwrap();
    assert!(owned(&old, &name)
        .unwrap_err()
        .contains("unknown additive canonical skill inventory"));
    assert!(materialize(support.path()).is_err());
    assert_eq!(fs::read(&skill).unwrap(), before);
}

#[test]
fn canonical_generation_before_execution_helper_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_coordinator_canonical(
        support.path(),
        &[
            LATER_CANONICAL_HELPER,
            LATEST_CANONICAL_SKILL,
            NEWEST_CANONICAL_HELPER,
        ],
    );
    owned(&old, &name).unwrap();
    assert!(validate(&old).is_err(), "history is not current inventory");
    let skill = old.join(".agents/skills/task/SKILL.md");
    let before = fs::read(&skill).unwrap();
    let current = materialize(support.path()).unwrap();
    assert_ne!(current, old);
    assert!(old.join(LATER_CANONICAL_SKILL).is_file());
    assert!(!old.join(LATER_CANONICAL_HELPER).exists());
    assert!(current.join(LATER_CANONICAL_HELPER).is_file());
    assert_eq!(fs::read(&skill).unwrap(), before);
    assert_eq!(
        preview_path(support.path(), &skill),
        Some(skill.canonicalize().unwrap())
    );
    assert_eq!(materialize(support.path()).unwrap(), current);
}

#[test]
fn execution_helper_without_its_preceding_skill_is_not_historical() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_coordinator_canonical(
        support.path(),
        &[
            LATER_CANONICAL_SKILL,
            LATEST_CANONICAL_SKILL,
            NEWEST_CANONICAL_HELPER,
        ],
    );
    let helper = old.join(LATER_CANONICAL_HELPER);
    let before = fs::read(&helper).unwrap();
    assert!(owned(&old, &name)
        .unwrap_err()
        .contains("unknown additive canonical helper inventory"));
    assert!(materialize(support.path()).is_err());
    assert_eq!(fs::read(&helper).unwrap(), before);
}

#[test]
fn canonical_generation_without_the_later_documentation_skill_is_preserved() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_documentation_canonical(support.path());
    owned(&old, &name).unwrap();
    assert!(validate(&old).is_err(), "history is not current inventory");
    let asset = old.join(".agents/skills/task/SKILL.md");
    let before = fs::read(&asset).unwrap();
    let current = materialize(support.path()).unwrap();
    assert_ne!(current, old);
    assert!(current.join(LATER_CANONICAL_SKILL).is_file());
    assert!(!old.join(".agents/skills/documentation").exists());
    assert_eq!(fs::read(&asset).unwrap(), before);
    assert_eq!(
        preview_path(support.path(), &asset),
        Some(asset.canonicalize().unwrap())
    );
    assert_eq!(
        inventory(&support.path().join("harness-skills"))
            .unwrap()
            .len(),
        2
    );
    assert_eq!(materialize(support.path()).unwrap(), current);
}

#[test]
fn canonical_generation_missing_any_other_skill_is_not_historical() {
    let support = tempfile::tempdir().unwrap();
    let (old, name) = seed_pre_documentation_canonical(support.path());
    fs::remove_file(old.join(".agents/skills/smoke-testing/SKILL.md")).unwrap();
    assert!(owned(&old, &name)
        .unwrap_err()
        .contains("incomplete or mixed canonical skill inventory"));
    assert!(materialize(support.path()).is_err());
    assert!(old.join(".agents/skills/task/SKILL.md").is_file());
}

#[test]
fn ci_design_without_preceding_additive_skills_is_not_historical() {
    for missing in ["smoke-testing", "pragmatic-engineering"] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        let old = seed_inventory_with_retired(&cache, 1, false, false, 11, false);
        fs::remove_file(old.join(format!(".agents/skills/{missing}/SKILL.md"))).unwrap();
        assert!(owned(&old, old.file_name().unwrap().to_str().unwrap())
            .unwrap_err()
            .contains("unknown additive skill inventory"));
        assert!(materialize(support.path()).is_err());
        assert!(old.join(".agents/skills/ci-design/SKILL.md").is_file());
    }
}

#[test]
fn retired_skill_generations_remain_recognized_and_byte_preserved() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let old = seed_inventory(&cache, 1, false, false, 10);
    let retired = old.join(".agents/skills/rh-gh-git-fleet/SKILL.md");
    let before = fs::read(&retired).unwrap();
    let current = materialize(support.path()).unwrap();
    assert!(!current.join(".agents/skills/rh-gh-git-fleet").exists());
    assert_eq!(fs::read(&retired).unwrap(), before);
    assert_eq!(inventory(&cache).unwrap().len(), 2);
    assert!(preview_path(support.path(), &retired).is_none());
    validate(&current).unwrap();
}

#[test]
fn retired_helper_generations_remain_recognized_and_byte_preserved() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let old = seed(&cache, 1, false, true);
    let helper = old.join(RETIRED_HELPER);
    let before = fs::read(&helper).unwrap();
    let current = materialize(support.path()).unwrap();
    assert!(!current.join(RETIRED_HELPER).exists());
    assert_eq!(fs::read(&helper).unwrap(), before);
    assert_eq!(inventory(&cache).unwrap().len(), 2);
    assert!(preview_path(support.path(), &helper).is_none());
}

#[test]
fn partial_retired_skill_inventory_is_not_historical() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let old = seed_inventory(&cache, 1, false, false, 10);
    fs::remove_file(old.join(RETIRED_SKILL_ASSETS[4])).unwrap();
    assert!(owned(&old, old.file_name().unwrap().to_str().unwrap())
        .unwrap_err()
        .contains("partial retired skill inventory"));
    assert!(materialize(support.path()).is_err());
    assert!(old.join(RETIRED_SKILL_ASSETS[0]).is_file());
}

#[test]
fn unknown_additive_combination_is_not_a_historical_inventory() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let old = seed_inventory(&cache, 1, false, false, 10);
    fs::remove_file(old.join(".agents/skills/smoke-testing/SKILL.md")).unwrap();
    assert!(owned(&old, old.file_name().unwrap().to_str().unwrap())
        .unwrap_err()
        .contains("unknown additive skill inventory"));
    assert!(materialize(support.path()).is_err());
    assert!(old
        .join(".agents/skills/pragmatic-engineering/SKILL.md")
        .is_file());
}

#[test]
fn historical_prompt_recognition_remains_finite_and_digest_verified() {
    for damage in ["bytes", "missing", "manifest", "unknown", "symlink"] {
        let support = tempfile::tempdir().unwrap();
        let cache = support.path().join("harness-skills");
        let old = seed(&cache, 1, true, true);
        let prompt = old.join("prompts/rh-hygiene.md");
        match damage {
            "bytes" => fs::write(&prompt, "changed historical bytes").unwrap(),
            "missing" => fs::remove_file(&prompt).unwrap(),
            "manifest" => {
                let mut manifest: serde_json::Value =
                    serde_json::from_slice(&fs::read(old.join("package.json")).unwrap()).unwrap();
                manifest["pi"]["prompts"] = serde_json::json!(["./prompts/unknown.md"]);
                fs::write(
                    old.join("package.json"),
                    serde_json::to_vec(&manifest).unwrap(),
                )
                .unwrap();
            }
            "unknown" => fs::write(old.join("prompts/unknown.md"), "unowned").unwrap(),
            "symlink" => {
                #[cfg(unix)]
                {
                    fs::remove_file(&prompt).unwrap();
                    std::os::unix::fs::symlink(old.join("package.json"), &prompt).unwrap();
                }
                #[cfg(not(unix))]
                continue;
            }
            _ => unreachable!(),
        }
        assert!(materialize(support.path()).is_err(), "{damage}");
        assert!(old.is_dir(), "preserve damaged historical generation");
        assert!(!cache.join(generation()).exists());
    }
}

#[test]
fn prompt_free_generation_accepts_an_absent_prompts_field_but_not_null() {
    let support = tempfile::tempdir().unwrap();
    let cache = support.path().join("harness-skills");
    let old = seed(&cache, 1, true, false);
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
            seed(&cache, i, i % 2 == 0, i % 3 != 0);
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
            seed(&cache, i, i % 2 == 0, true);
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
    let mut entries = [seed(cache, 1, true, true), seed(cache, 2, false, true)];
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
        seed(cache, i, true, true);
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
        seed(cache, i, i % 2 == 0, true);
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
    let victim = seed(&cache, 1, true, true);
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
    let skill = victim.join(".agents/skills/rh-task/SKILL.md");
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
    let victim = seed(cache, 1, true, true);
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
        seed(&cache, i, i % 2 == 0, true);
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
        seed(&cache, i, i % 2 == 0, true);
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
