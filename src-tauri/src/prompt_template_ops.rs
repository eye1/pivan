//! Compatibility command for app-owned compiled GUI prompts. No workspace I/O.
use pivan_application::workspace::files::{self, PromptRead};
use pivan_domain::workspace::files::WorkspacePromptTemplate;

// Single text authority for dev and packaged builds. Missing/non-UTF-8 assets fail compilation.
const BUILT_IN_PROMPTS: &[(&str, &str)] = &[
    (
        "harness-prompts/questionnaire-clarification.md",
        include_str!("../harness-prompts/questionnaire-clarification.md"),
    ),
    (
        "harness-prompts/guided-create-task.md",
        include_str!("../harness-prompts/guided-create-task.md"),
    ),
    (
        "harness-prompts/guided-create-image-retention.md",
        include_str!("../harness-prompts/guided-create-image-retention.md"),
    ),
    (
        "harness-prompts/guided-create-autostart-handoff.md",
        include_str!("../harness-prompts/guided-create-autostart-handoff.md"),
    ),
    (
        "harness-prompts/epic-assistant.md",
        include_str!("../harness-prompts/epic-assistant.md"),
    ),
    (
        "harness-prompts/harness-sync-repair.md",
        include_str!("../harness-prompts/harness-sync-repair.md"),
    ),
    (
        "harness-prompts/local-harness-check-repair.md",
        include_str!("../harness-prompts/local-harness-check-repair.md"),
    ),
    (
        "harness-prompts/kanban-dispatcher.md",
        include_str!("../harness-prompts/kanban-dispatcher.md"),
    ),
    (
        "harness-prompts/cockpit-friction-proposal.md",
        include_str!("../harness-prompts/cockpit-friction-proposal.md"),
    ),
    (
        "harness-prompts/cockpit-widget-analysis.md",
        include_str!("../harness-prompts/cockpit-widget-analysis.md"),
    ),
];
const _: () = {
    let mut index = 0;
    while index < BUILT_IN_PROMPTS.len() {
        let text = BUILT_IN_PROMPTS[index].1;
        assert!(!text.is_empty() && text.len() <= 256 * 1024);
        index += 1;
    }
};

struct NativePromptRead;
impl PromptRead for NativePromptRead {
    fn bundled_content(&self, relative_path: &str) -> Result<&'static str, String> {
        BUILT_IN_PROMPTS
            .iter()
            .find(|(path, _)| *path == relative_path)
            .map(|(_, content)| *content)
            .ok_or_else(|| {
                format!("Pivan bundled prompt asset {relative_path} is not enrolled; rebuild Pivan")
            })
    }
}

pub(crate) fn read_workspace_prompt_template(
    id: String,
) -> Result<WorkspacePromptTemplate, String> {
    files::read_prompt(&NativePromptRead, id)
}

/// The browser shares both existing embedded authorities, never a second path list.
fn browser_corpus(
) -> impl Iterator<Item = (pivan_domain::workspace::files::BuiltInAsset, &'static [u8])> {
    use pivan_domain::workspace::files::BuiltInAsset;
    let skills = crate::bundled_skills::browser_assets().map(|(path, bytes)| {
        (
            BuiltInAsset {
                key: format!("pivan-bundled://harness-skills/{path}"),
                category: "skill",
                relative_path: path.trim_start_matches(".agents/skills/").into(),
            },
            bytes,
        )
    });
    let prompts = BUILT_IN_PROMPTS.iter().map(|(path, text)| {
        (
            BuiltInAsset {
                key: format!("pivan-bundled://{path}"),
                category: "prompt",
                relative_path: path.trim_start_matches("harness-prompts/").into(),
            },
            text.as_bytes(),
        )
    });
    skills.chain(prompts)
}

pub(crate) fn list_built_in_assets() -> Vec<pivan_domain::workspace::files::BuiltInAsset> {
    browser_corpus().map(|(asset, _)| asset).collect()
}

pub(crate) fn read_built_in_asset(
    key: String,
) -> Result<pivan_domain::workspace::files::BuiltInContent, String> {
    let (asset, bytes) = browser_corpus()
        .find(|(asset, _)| asset.key == key)
        .ok_or_else(|| "Unknown built-in asset".to_string())?;
    let content = std::str::from_utf8(bytes)
        .map_err(|_| "Invalid built-in text")?
        .to_string();
    Ok(pivan_domain::workspace::files::BuiltInContent { asset, content })
}

#[cfg(test)]
mod tests {
    use super::*;
    use pivan_domain::workspace::files::prompt_relative_path;

    #[test]
    fn browser_corpus_is_complete_exact_and_finite_without_a_session() {
        let assets = list_built_in_assets();
        let keys: std::collections::BTreeSet<_> = assets.iter().map(|asset| &asset.key).collect();
        assert_eq!(keys.len(), assets.len());
        assert_eq!(
            assets.len(),
            crate::bundled_skills::browser_assets().count() + BUILT_IN_PROMPTS.len()
        );
        for asset in assets {
            let read = read_built_in_asset(asset.key.clone()).unwrap();
            assert_eq!(read.asset, asset);
            let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
            let path = if asset.category == "skill" {
                root.join("harness-skills/.agents/skills")
                    .join(&asset.relative_path)
            } else {
                root.join("harness-prompts").join(&asset.relative_path)
            };
            assert_eq!(read.content.as_bytes(), std::fs::read(path).unwrap());
        }
        for name in ["epic", "gh-git", "resolve-conflicts", "task"] {
            let key = format!("pivan-bundled://harness-skills/.agents/skills/{name}/SKILL.md");
            let read = read_built_in_asset(key).unwrap();
            assert!(read.content.starts_with(&format!("---\nname: {name}\n")));
            assert!(read_built_in_asset(format!(
                "pivan-bundled://harness-skills/.agents/skills/rh-{name}/SKILL.md"
            ))
            .is_err());
        }
        for key in [
            "",
            "../task/SKILL.md",
            "/etc/passwd",
            "pivan-bundled://harness-skills/package.json",
            "pivan-bundled://harness-skills/pivan-skill-context.txt",
            "pivan-bundled://harness-prompts/../kanban-dispatcher.md",
            "pivan-bundled://harness-prompts/missing.md",
            "pivan-bundled:\\harness-prompts\\kanban-dispatcher.md",
        ] {
            assert!(read_built_in_asset(key.into()).is_err(), "{key}");
        }
        let dispatcher =
            read_built_in_asset("pivan-bundled://harness-prompts/kanban-dispatcher.md".into())
                .unwrap();
        assert!(dispatcher.content.contains("{{"));
    }

    #[test]
    fn complete_fixed_corpus_has_truthful_identity_and_exact_compiled_bytes() {
        let asset_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("harness-prompts");
        let mut expected = Vec::new();
        for (relative, text) in BUILT_IN_PROMPTS {
            let filename = relative.strip_prefix("harness-prompts/").unwrap();
            let id = filename.strip_suffix(".md").unwrap();
            assert_eq!(prompt_relative_path(id), Some(*relative));
            expected.push(filename.to_string());
            let template = read_workspace_prompt_template(id.into()).unwrap();
            assert_eq!(template.id, id);
            assert_eq!(template.relative_path, *relative);
            assert_eq!(template.path, format!("pivan-bundled://{relative}"));
            assert_eq!(template.content, *text);
            assert_eq!(
                template.content,
                std::fs::read_to_string(asset_root.join(filename)).unwrap()
            );
            assert!(!text.trim().is_empty());
            assert!(text.len() <= 256 * 1024);
        }
        expected.sort();
        let mut actual: Vec<_> = std::fs::read_dir(asset_root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        actual.sort();
        assert_eq!(actual, expected);
        assert_eq!(expected.len(), 10);
        assert_eq!(prompt_relative_path("artifact-backup-setup"), None);
        assert!(read_workspace_prompt_template("artifact-backup-setup".into()).is_err());
        assert!(NativePromptRead
            .bundled_content("harness-prompts/artifact-backup-setup.md")
            .is_err());
        assert!(read_workspace_prompt_template("../../escape".into()).is_err());
        assert!(NativePromptRead
            .bundled_content("harness-prompts/missing.md")
            .is_err());
    }
}
