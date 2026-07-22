use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::workspace_ops;

const PROMPT_TEMPLATE_MAX_BYTES: u64 = 256 * 1024;
const PROMPT_ROOT: &str = ".agents/prompts";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspacePromptTemplate {
    id: String,
    relative_path: String,
    path: String,
    content: String,
}

fn prompt_relative_path(id: &str) -> Option<&'static str> {
    match id {
        "guided-create-task" => Some(".agents/prompts/guided-create-task.md"),
        "epic-assistant" => Some(".agents/prompts/epic-assistant.md"),
        "harness-sync-repair" => Some(".agents/prompts/harness-sync-repair.md"),
        "local-harness-check-repair" => Some(".agents/prompts/local-harness-check-repair.md"),
        "remote-ci-repair" => Some(".agents/prompts/remote-ci-repair.md"),
        "kanban-dispatcher" => Some(".agents/prompts/kanban-dispatcher.md"),
        "kanban-preflight-resume" => Some(".agents/prompts/kanban-preflight-resume.md"),
        "kanban-running-resume" => Some(".agents/prompts/kanban-running-resume.md"),
        "kanban-clean-session-resume" => Some(".agents/prompts/kanban-clean-session-resume.md"),
        "kanban-interrupted-resume" => Some(".agents/prompts/kanban-interrupted-resume.md"),
        "kanban-transition-resume" => Some(".agents/prompts/kanban-transition-resume.md"),
        _ => None,
    }
}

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

pub(crate) fn read_workspace_prompt_template(
    id: String,
) -> Result<WorkspacePromptTemplate, String> {
    let relative_path = prompt_relative_path(&id).ok_or_else(|| {
        format!("Unknown Pivan prompt template id {id:?}; use a fixed GUI-owned prompt id")
    })?;
    let workspace_root = workspace_ops::current_workspace_root()?;
    let prompt_root = workspace_root.join(PROMPT_ROOT);
    let path = workspace_root.join(relative_path);
    let canonical = canonical_inside(&path, &workspace_root)?;
    let canonical_prompt_root = prompt_root
        .canonicalize()
        .map_err(|err| format!("Prompt template folder {PROMPT_ROOT} is unavailable: {err}"))?;
    if !canonical.starts_with(&canonical_prompt_root) {
        return Err(format!(
            "Prompt template {id} must live under {PROMPT_ROOT}: {}",
            path.display()
        ));
    }
    if !canonical.is_file() {
        return Err(format!(
            "Prompt template {id} is missing at {relative_path}; restore the file and retry"
        ));
    }
    let size = canonical
        .metadata()
        .map_err(|err| format!("Failed to stat prompt template {id} at {relative_path}: {err}"))?
        .len();
    if size > PROMPT_TEMPLATE_MAX_BYTES {
        return Err(format!(
            "Prompt template {id} at {relative_path} is too large ({size} bytes; limit {PROMPT_TEMPLATE_MAX_BYTES})"
        ));
    }
    let content = std::fs::read_to_string(&canonical).map_err(|err| {
        format!("Failed to read UTF-8 prompt template {id} at {relative_path}: {err}")
    })?;
    Ok(WorkspacePromptTemplate {
        id,
        relative_path: relative_path.to_string(),
        path: canonical.display().to_string(),
        content,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_prompt_ids_resolve_to_prompt_folder() {
        assert_eq!(
            prompt_relative_path("kanban-running-resume"),
            Some(".agents/prompts/kanban-running-resume.md")
        );
        assert_eq!(prompt_relative_path("../../escape"), None);
    }
}
