use super::{escaped_context, GitMutation};
use std::path::Path;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct AheadPath {
    pub path: String,
    pub owner: Option<String>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct AheadCommit {
    pub revision: String,
    pub subject: String,
    pub paths: Vec<AheadPath>,
}

pub(super) fn ahead_blocker_context(effects: &impl GitMutation, root: &Path) -> String {
    let Ok(commits) = effects.local_ahead_details(root) else {
        return "Local-ahead commit details unavailable; inspect Git history before publication."
            .into();
    };
    if commits.is_empty() {
        return "Local-ahead commit details unavailable; inspect the unsafe two-tip paths and Git history before publication.".into();
    }
    let mut entries = Vec::new();
    for commit in commits.iter().take(6) {
        let paths = commit
            .paths
            .iter()
            .take(6)
            .map(|path| {
                let owner = path.owner.as_deref().unwrap_or("unknown/non-task");
                format!(
                    "{} (owner {})",
                    escaped_context(&path.path, 180),
                    escaped_context(owner, 80)
                )
            })
            .collect::<Vec<_>>()
            .join(", ");
        entries.push(format!(
            "{} {}: {paths}{}",
            escaped_context(&commit.revision, 12),
            escaped_context(&commit.subject, 160),
            if commit.paths.len() > 6 {
                "; additional paths/owners omitted"
            } else {
                ""
            }
        ));
    }
    format!("Local-ahead history (up to 6 commits; may include operational entries): {}. Review explicit feature-worktree/PR publication and ancestry-preserving primary reconciliation: docs/git-workflows.md#retained-content-publication-and-primary-reconciliation. Do not directly push deliverables to main or reset/stash unrelated work.", entries.join("; "))
}
