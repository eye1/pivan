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
mod tests;
