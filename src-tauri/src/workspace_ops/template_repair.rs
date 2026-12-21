use super::selection_state::runtime_workspace_slot;
use super::setup::{normalize_template_file_bytes, required_template_files, WorkspaceScaffoldFile};
use pivan_application::workspace::template_repair::{direction, Direction};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

mod files;
mod git;
#[cfg(test)]
mod tests;

static PREVIEW: Mutex<Option<Review>> = Mutex::new(None);
const STALE: &str =
    "The workspace, source setting or reviewed files changed. Open a fresh repair preview.";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PatchBase {
    checkout: PathBuf,
    origin: String,
    commit: String,
    path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct RepairEntry {
    path: &'static str,
    missing: bool,
    #[serde(serialize_with = "serialize_direction")]
    direction: Direction,
    reason: &'static str,
    patch_base: Option<PatchBase>,
}

fn serialize_direction<S: serde::Serializer>(
    direction: &Direction,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(match direction {
        Direction::Restore => "restore",
        Direction::Patch => "patch",
        Direction::Unclear => "unclear",
    })
}

#[derive(Debug, PartialEq, Eq)]
struct ReviewedFile {
    entry: RepairEntry,
    workspace: Option<files::Snapshot>,
    source: Option<files::Snapshot>,
}

#[derive(Debug, PartialEq, Eq)]
struct Inputs {
    workspace: PathBuf,
    identity: (u64, u64),
    workspace_git: Option<git::Checkout>,
    source_git: Option<git::Checkout>,
    files: Vec<ReviewedFile>,
}

struct Review {
    id: String,
    selection_revision: u64,
    inputs: Inputs,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preview {
    id: String,
    workspace_root: PathBuf,
    entries: Vec<RepairEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Effect {
    Restore,
    Patch,
}

#[derive(Serialize)]
#[serde(
    tag = "effect",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Outcome {
    Restore {
        path: String,
        backup: Option<String>,
        error: Option<String>,
    },
    Patch {
        patch: String,
        base: PatchBase,
    },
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

fn inspect(root: PathBuf, source_root: Result<PathBuf, &'static str>) -> Result<Inputs, String> {
    let dir = files::root(&root)
        .map_err(|error| format!("Unsafe or unavailable workspace root: {error}"))?;
    let identity = files::identity(&dir).map_err(|error| error.to_string())?;
    let mut drift = Vec::new();
    for file in required_template_files() {
        let workspace = files::read(&dir, file.path)
            .map_err(|error| format!("Cannot review {}: {error}", file.path))?;
        if workspace.as_ref().is_none_or(|snapshot| {
            normalize_template_file_bytes(&snapshot.bytes)
                != normalize_template_file_bytes(file.bytes)
        }) {
            drift.push((file, workspace));
        }
    }
    let history = git::History::new();
    let has_changed = drift.iter().any(|(_, workspace)| workspace.is_some());
    let workspace_git = has_changed
        .then(|| history.checkout(&root, false))
        .flatten();
    let source_git = has_changed
        .then(|| {
            source_root
                .as_ref()
                .ok()
                .and_then(|path| history.checkout(path, true))
        })
        .flatten();
    let files = drift
        .into_iter()
        .map(|(file, workspace)| {
            let mut source = None;
            let (direction, reason) = if let Some(snapshot) = workspace.as_ref() {
                let (proposal, reason, observed) = provenance(
                    &history,
                    file,
                    &snapshot.bytes,
                    workspace_git.as_ref(),
                    source_git.as_ref(),
                    source_root.as_ref().err().copied(),
                );
                source = observed;
                (proposal, reason)
            } else {
                (
                    Direction::Restore,
                    "This file is missing. Restore creates it from the running app template.",
                )
            };
            let patch_base = source_git
                .as_ref()
                .filter(|_| direction == Direction::Patch)
                .and_then(|repo| {
                    Some(PatchBase {
                        checkout: repo.root.clone(),
                        origin: repo.origin.clone()?,
                        commit: repo.head.clone(),
                        path: git::scaffold_path(file.path),
                    })
                });
            ReviewedFile {
                entry: RepairEntry {
                    path: file.path,
                    missing: workspace.is_none(),
                    direction,
                    reason,
                    patch_base,
                },
                workspace,
                source,
            }
        })
        .collect();
    Ok(Inputs {
        workspace: root,
        identity,
        workspace_git,
        source_git,
        files,
    })
}

fn provenance(
    history: &git::History,
    file: &WorkspaceScaffoldFile,
    workspace: &[u8],
    workspace_git: Option<&git::Checkout>,
    source_git: Option<&git::Checkout>,
    source_unavailable: Option<&'static str>,
) -> (Direction, &'static str, Option<files::Snapshot>) {
    let Some(source_git) = source_git else {
        return (Direction::Unclear, source_unavailable.unwrap_or("No exact local Pivan source checkout with an unambiguous origin and commit was found."), None);
    };
    let path = git::scaffold_path(file.path);
    let Some(source) = files::root(&source_git.root)
        .ok()
        .filter(|dir| files::identity(dir).ok() == Some(source_git.identity))
        .and_then(|dir| files::read(&dir, &path).ok().flatten())
    else {
        return (
            Direction::Unclear,
            "The local scaffold file is absent or unsafe to read.",
            None,
        );
    };
    let Some(source_history) = history.revisions(source_git, &path, &source.bytes) else {
        return (
            Direction::Unclear,
            "Local scaffold bytes or index do not match a verified committed base.",
            Some(source),
        );
    };
    if source.bytes != file.bytes {
        return (Direction::Unclear, "The committed local scaffold differs from the running app template. It is not what Restore installs.", Some(source));
    }
    let Some(workspace_history) =
        workspace_git.and_then(|repo| history.revisions(repo, file.path, workspace))
    else {
        return (Direction::Unclear, "The workspace bytes do not match a verified index and commit, or local history is unavailable.", Some(source));
    };
    let proposal = direction(
        Some(workspace),
        file.bytes,
        &workspace_history,
        &source_history,
    );
    let explanation = match proposal {
        Direction::Restore => "The current workspace bytes match a prior scaffold revision, and the scaffold history records the change to the running template.",
        Direction::Patch => "The workspace history records a change from the running template bytes. The local scaffold base still matches that template.",
        Direction::Unclear => "Local file history does not identify a shared version with a one-sided change.",
    };
    (proposal, explanation, Some(source))
}

fn source_root(root: &str) -> Result<PathBuf, &'static str> {
    match crate::workspace_source_available::get(root) {
        Ok(true) => crate::app_paths::pivan_repositories_root()
            .map(|path| path.join("pivan"))
            .ok_or("The local repositories root is unavailable."),
        Ok(false) => {
            Err("Pivan source available for changes is off; source history was not inspected.")
        }
        Err(_) => {
            Err("Could not verify the saved source setting; source history was not inspected.")
        }
    }
}

pub(crate) fn preview(root: &str) -> Result<Preview, String> {
    let mut slot = PREVIEW
        .try_lock()
        .map_err(|error| format!("Template repair is busy or unavailable: {error}"))?;
    let (workspace, selection_revision) = selected(root)?;
    let inputs = inspect(workspace, source_root(root))?;
    if selected(root)?.1 != selection_revision {
        return Err(STALE.into());
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    let response = Preview {
        id: id.clone(),
        workspace_root: inputs.workspace.clone(),
        entries: inputs.files.iter().map(|file| file.entry.clone()).collect(),
    };
    *slot = Some(Review {
        id,
        selection_revision,
        inputs,
    });
    Ok(response)
}

pub(crate) fn confirm(root: &str, id: &str, path: &str, effect: Effect) -> Result<Outcome, String> {
    let mut slot = PREVIEW
        .try_lock()
        .map_err(|error| format!("Template repair is busy or unavailable: {error}"))?;
    let (selected, selection_revision) = selected(root)?;
    let review = slot
        .as_ref()
        .filter(|review| {
            review.id == id
                && review.inputs.workspace == selected
                && review.selection_revision == selection_revision
        })
        .ok_or(STALE)?;
    let file = required_template_files()
        .find(|file| file.path == path)
        .ok_or("This file is not owned by the workspace template")?;
    let reviewed = review
        .inputs
        .files
        .iter()
        .find(|file| file.entry.path == path)
        .ok_or(STALE)?;
    if matches!(effect, Effect::Patch) && reviewed.entry.patch_base.is_none() {
        return Err("The reviewed direction does not support a scaffold patch".into());
    }
    let review = slot.take().ok_or(STALE)?;
    let fresh = inspect(selected.clone(), source_root(root))?;
    if review.inputs != fresh {
        return Err(STALE.into());
    }
    let reviewed = fresh
        .files
        .into_iter()
        .find(|candidate| candidate.entry.path == path)
        .ok_or(STALE)?;
    let selection = runtime_workspace_slot()
        .lock()
        .map_err(|error| error.to_string())?;
    if selection.root.as_ref() != Some(&selected) || selection.revision != selection_revision {
        return Err(STALE.into());
    }
    let dir = files::root(&selected).map_err(|error| error.to_string())?;
    if files::identity(&dir).map_err(|error| error.to_string())? != fresh.identity {
        return Err(STALE.into());
    }
    match effect {
        Effect::Restore => {
            let install = files::restore(
                &selected,
                &dir,
                path,
                reviewed.workspace.as_ref(),
                file.bytes,
            );
            Ok(Outcome::Restore {
                path: path.into(),
                backup: install.backup,
                error: install.error,
            })
        }
        Effect::Patch => crate::workspace_source_available::with_enabled(&selected, || {
            let base = reviewed.entry.patch_base.ok_or(STALE)?;
            let workspace = reviewed.workspace.ok_or(STALE)?;
            if files::read(&dir, path)
                .map_err(|error| error.to_string())?
                .as_ref()
                != Some(&workspace)
            {
                return Err(STALE.into());
            }
            let patch = git::patch(path, file.bytes, &workspace.bytes)?;
            let history = git::History::new();
            let source = history.checkout(&base.checkout, true).ok_or(STALE)?;
            let source_dir = files::root(&base.checkout).map_err(|error| error.to_string())?;
            let workspace_git = history.checkout(&selected, false).ok_or(STALE)?;
            if Some(&source) != fresh.source_git.as_ref()
                || Some(&workspace_git) != fresh.workspace_git.as_ref()
                || !history.matches(&source, &base.path, file.bytes)
                || !history.matches(&workspace_git, path, &workspace.bytes)
                || files::read(&source_dir, &base.path).ok().flatten() != reviewed.source
                || files::read(&dir, path).ok().flatten().as_ref() != Some(&workspace)
                || files::root(&selected)
                    .and_then(|root| files::identity(&root))
                    .ok()
                    != Some(fresh.identity)
                || files::root(&base.checkout)
                    .and_then(|root| files::identity(&root))
                    .ok()
                    != Some(source.identity)
            {
                return Err(STALE.into());
            }
            Ok(Outcome::Patch { patch, base })
        }),
    }
}
