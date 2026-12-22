use super::selection_state::runtime_workspace_slot;
use super::setup::{normalize_template_file_bytes, required_template_files, WorkspaceScaffoldFile};
use base64::{engine::general_purpose::STANDARD, Engine};
use facts::FileFacts;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

mod facts;
mod files;
mod git;
#[cfg(test)]
mod tests;

const STALE: &str = "Selected workspace changed while gathering template repair facts.";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepairEntry {
    path: &'static str,
    app_sha256: String,
    workspace_sha256: Option<String>,
    facts: FileFacts,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RepairFacts {
    workspace_root: PathBuf,
    source_available: Option<bool>,
    source_checkout: Option<git::Checkout>,
    entries: Vec<RepairEntry>,
}

fn selected(expected: &str) -> Result<(PathBuf, u64), String> {
    let selection = runtime_workspace_slot()
        .lock()
        .map_err(|error| error.to_string())?;
    let root = selection
        .root
        .as_ref()
        .filter(|root| *root == Path::new(expected))
        .ok_or(STALE)?;
    Ok((root.clone(), selection.revision))
}

pub(crate) fn observe(root: &str) -> Result<RepairFacts, String> {
    let (workspace, revision) = selected(root)?;
    let source_available = crate::workspace_source_available::get(root).ok();
    let source_root = (source_available == Some(true))
        .then(crate::app_paths::pivan_repositories_root)
        .flatten()
        .map(|path| path.join("pivan"));
    let observed = inspect(workspace, source_available, source_root.as_deref())?;
    if selected(root)?.1 != revision {
        return Err(STALE.into());
    }
    Ok(observed)
}

fn inspect(
    workspace: PathBuf,
    source_available: Option<bool>,
    source_root: Option<&Path>,
) -> Result<RepairFacts, String> {
    let dir = files::root(&workspace)
        .map_err(|error| format!("Unsafe or unavailable workspace root: {error}"))?;
    let identity = files::identity(&dir).map_err(|error| error.to_string())?;
    let mut drift = Vec::new();
    for file in required_template_files() {
        let local = files::read(&dir, file.path)
            .map_err(|error| format!("Cannot inspect {}: {error}", file.path))?;
        if local.as_deref().is_none_or(|bytes| {
            normalize_template_file_bytes(bytes) != normalize_template_file_bytes(file.bytes)
        }) {
            drift.push((file, local));
        }
    }
    let history = git::History::new();
    let has_changed = drift.iter().any(|(_, local)| local.is_some());
    let workspace_git = has_changed
        .then(|| history.checkout(&workspace, false))
        .flatten();
    let source_checkout = (has_changed && source_available == Some(true))
        .then(|| source_root.and_then(|path| history.checkout(path, true)))
        .flatten();
    let entries = drift
        .iter()
        .map(|(file, local)| {
            observe_file(
                &history,
                file,
                local.as_deref(),
                workspace_git.as_ref(),
                source_checkout.as_ref(),
            )
        })
        .collect();
    if files::root(&workspace)
        .and_then(|d| files::identity(&d))
        .ok()
        != Some(identity)
    {
        return Err(STALE.into());
    }
    Ok(RepairFacts {
        workspace_root: workspace,
        source_available,
        source_checkout,
        entries,
    })
}

fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn observe_file(
    history: &git::History,
    file: &WorkspaceScaffoldFile,
    workspace_bytes: Option<&[u8]>,
    workspace_git: Option<&git::Checkout>,
    source_git: Option<&git::Checkout>,
) -> RepairEntry {
    let path = git::scaffold_path(file.path);
    let workspace_history = workspace_bytes
        .and_then(|bytes| workspace_git.and_then(|repo| history.revisions(repo, file.path, bytes)));
    let source_bytes = workspace_bytes.and(source_git).and_then(|repo| {
        files::root(&repo.root)
            .ok()
            .filter(|dir| files::identity(dir).ok() == Some(repo.identity))
            .and_then(|dir| files::read(&dir, &path).ok().flatten())
    });
    let source_history = source_bytes
        .as_deref()
        .and_then(|bytes| source_git.and_then(|repo| history.revisions(repo, &path, bytes)));
    RepairEntry {
        path: file.path,
        app_sha256: sha256(file.bytes),
        workspace_sha256: workspace_bytes.map(sha256),
        facts: FileFacts::observe(
            file.bytes,
            workspace_bytes,
            source_bytes.as_deref(),
            workspace_history.as_deref(),
            source_history.as_deref(),
        ),
    }
}

pub(crate) fn app_template_payload() -> Result<String, String> {
    let files: BTreeMap<_, _> = required_template_files()
        .map(|file| (file.path, STANDARD.encode(file.bytes)))
        .collect();
    serde_json::to_string(&files).map_err(|error| error.to_string())
}
