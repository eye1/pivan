//! Compatibility command for app-owned compiled GUI prompts. No workspace I/O.
use pivan_application::workspace::files::{self, PromptRead};
use pivan_domain::workspace::files::WorkspacePromptTemplate;

// Single text authority for dev and packaged builds. Missing/non-UTF-8 assets fail compilation.
const BUILT_IN_PROMPTS: &[(&str, &str)] = &[
    (
        "harness-prompts/guided-create-task.md",
        include_str!("../harness-prompts/guided-create-task.md"),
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
        "harness-prompts/remote-ci-repair.md",
        include_str!("../harness-prompts/remote-ci-repair.md"),
    ),
    (
        "harness-prompts/kanban-dispatcher.md",
        include_str!("../harness-prompts/kanban-dispatcher.md"),
    ),
    (
        "harness-prompts/kanban-preflight-resume.md",
        include_str!("../harness-prompts/kanban-preflight-resume.md"),
    ),
    (
        "harness-prompts/kanban-running-resume.md",
        include_str!("../harness-prompts/kanban-running-resume.md"),
    ),
    (
        "harness-prompts/kanban-clean-session-resume.md",
        include_str!("../harness-prompts/kanban-clean-session-resume.md"),
    ),
    (
        "harness-prompts/kanban-interrupted-resume.md",
        include_str!("../harness-prompts/kanban-interrupted-resume.md"),
    ),
    (
        "harness-prompts/kanban-transition-resume.md",
        include_str!("../harness-prompts/kanban-transition-resume.md"),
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

#[cfg(test)]
mod tests {
    use super::*;
    use pivan_domain::workspace::files::prompt_relative_path;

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
        assert_eq!(expected.len(), 11);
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
