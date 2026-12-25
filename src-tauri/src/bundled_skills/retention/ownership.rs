use super::{asset_paths_for, ASSETS};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, path::Path};

pub(super) const COORDINATOR_HELPER: &str = ".agents/skills/task/coordinator.md";
pub(super) const REVIEW_HELPER: &str = ".agents/skills/task/review.md";
pub(super) const ASSISTANT_HELPER: &str = ".agents/skills/epic/assistant.md";
const CONTEXT: &str = "pivan-skill-context.txt";

pub(super) fn allowed_paths() -> Vec<&'static str> {
    ASSETS.iter().map(|(p, _)| *p).collect()
}

fn owned_paths(path: &Path, inventory: &BTreeSet<String>) -> Result<Vec<&'static str>, String> {
    if inventory.contains(REVIEW_HELPER) && !inventory.contains(COORDINATOR_HELPER) {
        return Err("unknown additive canonical review helper inventory".into());
    }
    if inventory.contains(ASSISTANT_HELPER) && !inventory.contains(REVIEW_HELPER) {
        return Err("unknown additive canonical assistant helper inventory".into());
    }
    let paths: Vec<_> = allowed_paths()
        .into_iter()
        .filter(|p| {
            ![COORDINATOR_HELPER, REVIEW_HELPER, ASSISTANT_HELPER].contains(p)
                || inventory.contains(*p)
        })
        .collect();
    let expected: BTreeSet<_> = paths
        .iter()
        .chain([&CONTEXT])
        .map(|p| p.to_string())
        .collect();
    if inventory != &expected {
        return Err("incomplete or mixed canonical skill inventory".into());
    }
    for relative in paths.iter().filter(|p| p.ends_with("/SKILL.md")) {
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
    Ok(paths)
}

pub(super) fn owned(path: &Path, name: &str) -> Result<(), String> {
    let mut inventory = BTreeSet::new();
    asset_paths_for(path, path, &mut inventory, &allowed_paths())?;
    let paths = owned_paths(path, &inventory)?;
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(path.join("package.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    if manifest.get("name").and_then(serde_json::Value::as_str) != Some("pivan-harness-skills")
        || manifest.get("private").and_then(serde_json::Value::as_bool) != Some(true)
        || manifest.pointer("/pi/skills") != Some(&serde_json::json!(["./.agents/skills"]))
        || manifest.pointer("/pi/extensions") != Some(&serde_json::json!([]))
        || manifest.pointer("/pi/themes") != Some(&serde_json::json!([]))
    {
        return Err("missing native resource-package ownership evidence".into());
    }
    if manifest
        .pointer("/pi/prompts")
        .is_some_and(|prompts| prompts != &serde_json::json!([]))
    {
        return Err("retained prompt manifest does not match known inventory".into());
    }
    let context = fs::read_to_string(path.join(CONTEXT)).map_err(|e| e.to_string())?;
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
        let bytes = fs::read(path.join(relative)).map_err(|e| e.to_string())?;
        digest.update(relative.as_bytes());
        digest.update([0]);
        digest.update((bytes.len() as u64).to_be_bytes());
        digest.update(bytes);
    }
    let digest = format!("{:x}", digest.finalize());
    if !digest.starts_with(name) {
        return Err("retained bytes do not match the generation digest".into());
    }
    Ok(())
}
