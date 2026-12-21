use super::setup::{expand_home_path, is_workspace_root};
use crate::app_paths::{pivan_app_support_home_dir, PIVAN_APP_SUPPORT_RELATIVE_DIR};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

pub(super) const WORKSPACE_STATE_FILE_NAME: &str = "workspace.json";
#[derive(Default)]
pub(super) struct RuntimeWorkspaceSelection {
    pub(super) root: Option<PathBuf>,
    pub(super) revision: u64,
}

pub(super) fn runtime_workspace_slot() -> &'static Mutex<RuntimeWorkspaceSelection> {
    static SLOT: OnceLock<Mutex<RuntimeWorkspaceSelection>> = OnceLock::new();
    SLOT.get_or_init(Mutex::default)
}

pub(crate) fn runtime_workspace_root() -> Option<PathBuf> {
    runtime_workspace_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .root
        .clone()
}

fn replace_runtime_workspace_root(path: Option<PathBuf>) {
    let mut slot = runtime_workspace_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if slot.root != path {
        slot.root = path;
        slot.revision = slot.revision.wrapping_add(1);
    }
}

pub(super) fn set_runtime_workspace_root(path: PathBuf) {
    crate::frontend_recovery::workspace_changed(Some(path.to_string_lossy().into_owned()));
    replace_runtime_workspace_root(Some(path));
}

pub(super) fn clear_runtime_workspace_root() {
    crate::frontend_recovery::workspace_changed(None);
    replace_runtime_workspace_root(None);
    crate::workspace_scan::clear_cache();
}

pub(super) fn persisted_workspace_state_path() -> Option<PathBuf> {
    pivan_app_support_home_dir().map(|home| {
        home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join(WORKSPACE_STATE_FILE_NAME)
    })
}

pub(super) fn persist_workspace_selection(path: &Path) -> Result<(), String> {
    let state_path = persisted_workspace_state_path()
        .ok_or_else(|| "Failed to persist workspace selection: HOME is not set".to_string())?;
    if let Some(parent) = state_path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "Failed to create workspace state dir {}: {}",
                parent.display(),
                err
            )
        })?;
    }
    let payload = format!(
        "{{\n  \"workspaceRoot\": {}\n}}\n",
        json_string(&path.display().to_string())
    );
    crate::atomic_file::replace(&state_path, payload.as_bytes()).map_err(|error| {
        format!(
            "Failed to write workspace state {}: {error}",
            state_path.display()
        )
    })?;
    Ok(())
}

pub(super) fn load_persisted_workspace_root() -> Option<PathBuf> {
    use crate::workspace_selection_diagnostics as diagnostics;
    let Some(state_path) = persisted_workspace_state_path() else {
        diagnostics::record(diagnostics::SelectionReadAttempt::home_unavailable());
        return None;
    };
    let mut attempt = diagnostics::read_selection(&state_path);
    let selected = attempt.workspace_root.as_deref().map(expand_home_path);
    if let Some(root) = selected.as_ref() {
        attempt.workspace_root = Some(root.display().to_string());
        attempt.workspace_valid = Some(is_workspace_root(root));
    }
    diagnostics::record(attempt);
    selected
}

pub(super) fn json_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub(super) fn resolve_workspace_root(start_dir: &Path) -> Result<PathBuf, String> {
    for candidate in start_dir.ancestors() {
        if is_workspace_root(candidate) {
            return Ok(candidate.to_path_buf());
        }
    }

    Err(format!(
        "Could not resolve Pivan workspace root from {}",
        start_dir.display()
    ))
}
