use super::{ahead_blocker_context, escaped_context, GitMutation};
use pivan_domain::git_sync::{local_ahead_path, LocalAheadPath};
use std::collections::BTreeSet;
use std::path::Path;

#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct LocalAheadClassification {
    pub(super) count: u32,
    pub(super) paths: Vec<String>,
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

    let output = effects.local_ahead_paths(root)?;
    let paths = output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToString::to_string)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();

    let mut unsafe_paths = Vec::new();
    for rel in &paths {
        if !is_operational_local_ahead_path(effects, root, rel)? {
            unsafe_paths.push(rel.clone());
        }
    }

    Ok(LocalAheadClassification {
        count,
        paths,
        unsafe_paths,
    })
}

pub fn is_operational_local_ahead_path(
    effects: &impl GitMutation,
    root: &Path,
    rel: &str,
) -> Result<bool, String> {
    match local_ahead_path(rel) {
        LocalAheadPath::Operational => Ok(true),
        LocalAheadPath::NeedsStatusOnlyDiff => {
            effects.epic_status_commit_diff_is_status_only(root, rel)
        }
        LocalAheadPath::Unsafe => Ok(false),
    }
}
