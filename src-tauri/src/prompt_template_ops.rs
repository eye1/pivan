//! Native canonicalization/UTF-8 adapter for fixed workspace prompt reads.
use pivan_application::workspace::files::{self, PromptRead};
pub(crate) use pivan_domain::workspace::files::WorkspacePromptTemplate;
use pivan_domain::workspace::files::PROMPT_ROOT;
use std::path::{Path, PathBuf};

struct NativePromptRead;

fn canonical_inside(path: &Path, root: &Path) -> Result<PathBuf, String> {
    let canonical = path
        .canonicalize()
        .map_err(|err| format!("Failed to resolve {}: {err}", path.display()))?;
    let canonical_root = root
        .canonicalize()
        .map_err(|err| format!("Failed to resolve workspace root {}: {err}", root.display()))?;
    if !canonical.starts_with(&canonical_root) {
        return Err(format!(
            "Prompt template path escapes the selected workspace: {}",
            path.display()
        ));
    }
    Ok(canonical)
}

impl PromptRead for NativePromptRead {
    fn selected_root(&self) -> Result<PathBuf, String> {
        crate::workspace_ops::current_workspace_root()
    }
    fn resolve_inside_workspace(&self, path: &Path, root: &Path) -> Result<PathBuf, String> {
        canonical_inside(path, root)
    }
    fn resolve_prompt_folder(&self, path: &Path) -> Result<PathBuf, String> {
        path.canonicalize()
            .map_err(|err| format!("Prompt template folder {PROMPT_ROOT} is unavailable: {err}"))
    }
    fn prompt_is_file(&self, path: &Path) -> bool {
        path.is_file()
    }
    fn prompt_size(&self, path: &Path, id: &str, relative: &str) -> Result<u64, String> {
        path.metadata()
            .map(|metadata| metadata.len())
            .map_err(|err| format!("Failed to stat prompt template {id} at {relative}: {err}"))
    }
    fn read_prompt(&self, path: &Path, id: &str, relative: &str) -> Result<String, String> {
        std::fs::read_to_string(path).map_err(|err| {
            format!("Failed to read UTF-8 prompt template {id} at {relative}: {err}")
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
    use pivan_domain::workspace::files::prompt_relative_path;
    #[test]
    fn fixed_prompt_ids_resolve_to_prompt_folder() {
        assert_eq!(
            prompt_relative_path("kanban-running-resume"),
            Some(".agents/prompts/kanban-running-resume.md")
        );
        assert_eq!(prompt_relative_path("../../escape"), None);
    }
}
