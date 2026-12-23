use super::{ahead_blocker_context, escaped_context, GitMutation};
use pivan_domain::git_sync::{path_class, PathClass};
use std::collections::BTreeSet;
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalChange {
    pub revision: String,
    pub base: Option<String>,
    pub path: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct LocalAheadClassification {
    pub(super) count: u32,
    pub(super) unsafe_paths: Vec<String>,
}

pub(super) fn check_operational_local_ahead(
    effects: &impl GitMutation,
    root: &Path,
) -> Result<LocalAheadClassification, String> {
    let ahead = classify_local_ahead_commits(effects, root)?;
    if ahead.unsafe_paths.is_empty() {
        return Ok(ahead);
    }
    Err(unsafe_ahead_refusal(effects, root, &ahead))
}

pub(super) fn check_pi_flush_local_ahead(
    effects: &impl GitMutation,
    root: &Path,
) -> Result<(), String> {
    let ahead = classify_local_ahead_commits(effects, root)?;
    if ahead.unsafe_paths.is_empty() {
        return Ok(());
    }
    match effects
        .fetch_main(root)
        .and_then(|()| effects.unpushed_commit_count(root))
    {
        Ok(0) => Ok(()),
        Ok(_) => Err(unsafe_ahead_refusal(effects, root, &ahead)),
        Err(error) => Err(format!(
            "{} Could not confirm against refreshed origin/main: {error}",
            unsafe_ahead_refusal(effects, root, &ahead)
        )),
    }
}

fn unsafe_ahead_refusal(
    effects: &impl GitMutation,
    root: &Path,
    ahead: &LocalAheadClassification,
) -> String {
    format!(
        "Primary checkout has {} unpushed commit(s) touching non-operational or ambiguous path(s): {}; harness sync skipped. Pivan only auto-rebases operational harness state commits. {}",
        ahead.count,
        ahead.unsafe_paths.iter().take(10).map(|p| escaped_context(p, 180)).collect::<Vec<_>>().join(", "),
        ahead_blocker_context(effects, root)
    )
}

pub(super) fn classify_local_ahead_commits(
    effects: &impl GitMutation,
    root: &Path,
) -> Result<LocalAheadClassification, String> {
    let count = effects.unpushed_commit_count(root)?;
    if count == 0 {
        return Ok(LocalAheadClassification::default());
    }

    let mut unsafe_paths = BTreeSet::new();
    for change in effects.local_ahead_changes(root)? {
        if !unsafe_paths.contains(&change.path) && !is_operational_change(effects, root, &change)? {
            unsafe_paths.insert(change.path);
        }
    }

    Ok(LocalAheadClassification {
        count,
        unsafe_paths: unsafe_paths.into_iter().collect(),
    })
}

fn is_operational_change(
    effects: &impl GitMutation,
    root: &Path,
    change: &LocalChange,
) -> Result<bool, String> {
    let Some(base) = change.base.as_deref() else {
        return Ok(false);
    };
    match path_class(&change.path) {
        PathClass::State => Ok(true),
        PathClass::EpicStatus => effects.epic_status_commit_diff_is_status_only(
            root,
            base,
            &change.revision,
            &change.path,
        ),
        PathClass::Authored | PathClass::Other => Ok(false),
    }
}
