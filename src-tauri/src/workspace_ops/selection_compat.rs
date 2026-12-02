use super::{
    expand_home_path, is_workspace_root, persist_workspace_selection,
    persisted_workspace_state_path, persisted_workspace_state_path_for,
};
use crate::workspace_selection_diagnostics::SelectionReadAttempt;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(super) const LEGACY_REPOHUB_APP_SUPPORT_RELATIVE_DIR: &str =
    "Library/Application Support/com.repohub.gui";

pub(super) fn restore_missing_selection(attempt: &mut SelectionReadAttempt) -> Option<PathBuf> {
    match read_legacy_repohub_workspace_root() {
        Some(root) => match persist_workspace_selection(&root) {
            Ok(()) => {
                attempt.legacy_recovery = Some("Restored validated legacy selection.".into());
                Some(root)
            }
            Err(error) => {
                attempt.legacy_recovery = Some(error);
                None
            }
        },
        None => {
            attempt.legacy_recovery = Some("No valid legacy selection available.".into());
            None
        }
    }
}

pub(crate) fn legacy_auto_sync_workspace() -> Option<PathBuf> {
    let current = persisted_workspace_state_path()?;
    let root = match fs::metadata(&current) {
        Ok(_) => read_workspace_root_from_state_file(&current),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            read_legacy_repohub_workspace_root()
        }
        Err(_) => None,
    }?;
    is_workspace_root(&root).then_some(root)
}

fn read_legacy_repohub_workspace_root() -> Option<PathBuf> {
    let path = persisted_workspace_state_path_for(LEGACY_REPOHUB_APP_SUPPORT_RELATIVE_DIR)?;
    let root = read_workspace_root_from_state_file(&path)?;
    is_workspace_root(&root).then_some(root)
}

pub(super) fn read_workspace_root_from_state_file(state_path: &Path) -> Option<PathBuf> {
    let contents = fs::read_to_string(state_path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&contents).ok()?;
    let root = value.get("workspaceRoot")?.as_str()?.trim();
    if root.is_empty() {
        return None;
    }
    Some(expand_home_path(root))
}
