use super::{asset_paths_for, ASSETS};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, path::Path};

pub(super) const RETIRED_PROMPT: &str = "prompts/rh-hygiene.md";
pub(super) const RETIRED_SKILL_ANCHOR: &str = ".agents/skills/rh-gh-git/SKILL.md";
pub(super) const RETIRED_HELPER_ANCHOR: &str = ".agents/skills/rh-task/SKILL.md";
pub(super) const RETIRED_HELPER: &str = ".agents/skills/rh-task/e0001-proposals.md";
pub(super) const LATER_CANONICAL_SKILL: &str = ".agents/skills/documentation/SKILL.md";
pub(super) const LATER_CANONICAL_HELPER: &str = ".agents/skills/task/task-execution.md";
pub(super) const LATEST_CANONICAL_SKILL: &str = ".agents/skills/ui-design/SKILL.md";
pub(super) const NEWEST_CANONICAL_HELPER: &str = ".agents/skills/task/task-create.md";
pub(super) const COORDINATOR_HELPER: &str = ".agents/skills/task/coordinator.md";
pub(super) const REVIEW_HELPER: &str = ".agents/skills/task/review.md";
pub(super) const RETIRED_SKILL_ASSETS: [&str; 5] = [
    ".agents/skills/rh-gh-git-fleet/SKILL.md",
    ".agents/skills/rh-gh-git-fleet/bulk-config-patterns.md",
    ".agents/skills/rh-gh-git-fleet/protection-patterns.md",
    ".agents/skills/rh-gh-git-fleet/release-patterns.md",
    ".agents/skills/rh-gh-git-fleet/repo-mechanics.md",
];

fn historical_paths() -> Vec<&'static str> {
    vec![
        "package.json",
        RETIRED_PROMPT,
        ".agents/skills/bash-cli/SKILL.md",
        ".agents/skills/ci-design/SKILL.md",
        ".agents/skills/clean-code/SKILL.md",
        ".agents/skills/delivery-engineering/SKILL.md",
        ".agents/skills/pragmatic-engineering/SKILL.md",
        ".agents/skills/rh-epic/SKILL.md",
        ".agents/skills/rh-epic/repo-catalog-schema.md",
        RETIRED_SKILL_ANCHOR,
        RETIRED_SKILL_ASSETS[0],
        RETIRED_SKILL_ASSETS[1],
        RETIRED_SKILL_ASSETS[2],
        RETIRED_SKILL_ASSETS[3],
        RETIRED_SKILL_ASSETS[4],
        ".agents/skills/rh-resolve-conflicts/SKILL.md",
        RETIRED_HELPER_ANCHOR,
        RETIRED_HELPER,
        ".agents/skills/rh-task/checklist-schema.md",
        ".agents/skills/rh-task/kanban-json-schema.md",
        ".agents/skills/rh-task/kanban.schema.json",
        ".agents/skills/rh-task/kanban-stages.md",
        ".agents/skills/rh-task/task-lifecycle.md",
        ".agents/skills/rh-task/task-state.md",
        ".agents/skills/smoke-testing/SKILL.md",
    ]
}

pub(super) fn allowed_paths() -> Vec<&'static str> {
    historical_paths()
        .into_iter()
        .chain(ASSETS.iter().map(|(p, _)| *p))
        .collect()
}

pub(in crate::bundled_skills) fn historical_preview_asset(asset: &str) -> bool {
    historical_paths().contains(&asset)
        && asset != RETIRED_HELPER
        && !RETIRED_SKILL_ASSETS.contains(&asset)
}

fn canonical_owned_paths(
    path: &Path,
    inventory: &std::collections::BTreeSet<String>,
) -> Result<Vec<&'static str>, String> {
    if inventory.contains(LATER_CANONICAL_HELPER) && !inventory.contains(LATER_CANONICAL_SKILL) {
        return Err("unknown additive canonical helper inventory".into());
    }
    if inventory.contains(LATEST_CANONICAL_SKILL) && !inventory.contains(LATER_CANONICAL_HELPER) {
        return Err("unknown additive canonical skill inventory".into());
    }
    if inventory.contains(NEWEST_CANONICAL_HELPER) && !inventory.contains(LATEST_CANONICAL_SKILL) {
        return Err("unknown additive canonical creation helper inventory".into());
    }
    if inventory.contains(COORDINATOR_HELPER) && !inventory.contains(NEWEST_CANONICAL_HELPER) {
        return Err("unknown additive canonical coordinator helper inventory".into());
    }
    if inventory.contains(REVIEW_HELPER) && !inventory.contains(COORDINATOR_HELPER) {
        return Err("unknown additive canonical review helper inventory".into());
    }
    let expected: BTreeSet<_> = ASSETS
        .iter()
        .map(|(p, _)| p.to_string())
        .filter(|p| p != LATER_CANONICAL_SKILL || inventory.contains(LATER_CANONICAL_SKILL))
        .filter(|p| p != LATER_CANONICAL_HELPER || inventory.contains(LATER_CANONICAL_HELPER))
        .filter(|p| p != LATEST_CANONICAL_SKILL || inventory.contains(LATEST_CANONICAL_SKILL))
        .filter(|p| p != NEWEST_CANONICAL_HELPER || inventory.contains(NEWEST_CANONICAL_HELPER))
        .filter(|p| p != COORDINATOR_HELPER || inventory.contains(COORDINATOR_HELPER))
        .filter(|p| p != REVIEW_HELPER || inventory.contains(REVIEW_HELPER))
        .chain(std::iter::once("pivan-skill-context.txt".to_string()))
        .collect();
    if inventory != &expected {
        return Err("incomplete or mixed canonical skill inventory".into());
    }
    for (relative, _) in ASSETS
        .iter()
        .filter(|(p, _)| p.ends_with("/SKILL.md") && inventory.contains(*p))
    {
        let name = Path::new(relative)
            .parent()
            .and_then(Path::file_name)
            .and_then(|p| p.to_str())
            .ok_or("invalid canonical skill path")?;
        let text = fs::read_to_string(path.join(relative)).map_err(|e| e.to_string())?;
        let mut lines = text.lines();
        if lines.next() != Some("---")
            || !lines
                .take_while(|line| *line != "---")
                .any(|line| line == format!("name: {name}"))
        {
            return Err("canonical skill identity does not match its path".into());
        }
    }
    Ok(ASSETS.iter().map(|(p, _)| *p).collect())
}

pub(super) fn owned(path: &Path, name: &str) -> Result<(), String> {
    let mut inventory = BTreeSet::new();
    let allowed = allowed_paths();
    asset_paths_for(path, path, &mut inventory, &allowed)?;
    let canonical = inventory.contains(".agents/skills/task/SKILL.md");
    let paths: Vec<&'static str> = if canonical {
        canonical_owned_paths(path, &inventory)?
    } else {
        historical_paths()
    };
    if inventory
        .iter()
        .any(|p| p != "pivan-skill-context.txt" && !paths.contains(&p.as_str()))
    {
        return Err("mixed old and canonical skill inventory".into());
    }
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(path.join("package.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    if manifest.get("name").and_then(serde_json::Value::as_str) != Some("pivan-harness-skills")
        || manifest.get("private").and_then(serde_json::Value::as_bool) != Some(true)
        || manifest.pointer("/pi/skills") != Some(&serde_json::json!(["./.agents/skills"]))
        || manifest.pointer("/pi/extensions") != Some(&serde_json::json!([]))
        || manifest.pointer("/pi/themes") != Some(&serde_json::json!([]))
        || !paths
            .iter()
            .filter(|p| {
                p.ends_with("SKILL.md")
                    && !matches!(
                        **p,
                        ".agents/skills/smoke-testing/SKILL.md"
                            | ".agents/skills/pragmatic-engineering/SKILL.md"
                            | ".agents/skills/ci-design/SKILL.md"
                            | LATER_CANONICAL_SKILL
                            | LATEST_CANONICAL_SKILL
                    )
                    && !RETIRED_SKILL_ASSETS.contains(p)
            })
            .all(|p| inventory.contains(*p))
    {
        return Err("missing native resource-package ownership evidence".into());
    }
    if (inventory.contains(".agents/skills/pragmatic-engineering/SKILL.md")
        && !inventory.contains(".agents/skills/smoke-testing/SKILL.md"))
        || (inventory.contains(".agents/skills/ci-design/SKILL.md")
            && !inventory.contains(".agents/skills/pragmatic-engineering/SKILL.md"))
    {
        return Err("unknown additive skill inventory".into());
    }
    let retired = RETIRED_SKILL_ASSETS
        .iter()
        .filter(|p| inventory.contains(**p))
        .count();
    if retired != 0 && retired != RETIRED_SKILL_ASSETS.len() {
        return Err("partial retired skill inventory".into());
    }
    let prompts = manifest.pointer("/pi/prompts");
    let has_prompt = inventory.contains(RETIRED_PROMPT);
    if (has_prompt && prompts != Some(&serde_json::json!(["./prompts/rh-hygiene.md"])))
        || (!has_prompt && prompts.is_some_and(|prompts| prompts != &serde_json::json!([])))
    {
        return Err("retained prompt manifest does not match known inventory".into());
    }
    let context =
        fs::read_to_string(path.join("pivan-skill-context.txt")).map_err(|e| e.to_string())?;
    let skills = path.join(".agents/skills").display().to_string();
    if !context.contains(&skills) {
        return Err("retained context does not identify this package path".into());
    }
    let mut digest = Sha256::new();
    digest.update(b"pivan-skill-generation-v1\0");
    digest.update(
        context
            .replace(&skills, "<generation-root>/.agents/skills")
            .as_bytes(),
    );
    for relative in paths {
        if inventory.contains(relative) {
            let bytes = fs::read(path.join(relative)).map_err(|e| e.to_string())?;
            digest.update(relative.as_bytes());
            digest.update([0]);
            digest.update((bytes.len() as u64).to_be_bytes());
            digest.update(bytes);
        }
    }
    let digest = format!("{:x}", digest.finalize());
    if !digest.starts_with(name) {
        return Err("retained bytes do not match the generation digest".into());
    }
    Ok(())
}
