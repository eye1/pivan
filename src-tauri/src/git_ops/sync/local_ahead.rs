use super::run_git;
use pivan_application::git_sync::execution::{AheadCommit, AheadPath, LocalChange};
use pivan_domain::task::identity::canonical_task_owner;
use std::collections::{BTreeSet, HashSet};
use std::path::Path;

struct LocalCommit {
    revision: String,
    parents: Vec<String>,
}

pub(super) fn changes(root: &Path) -> Result<Vec<LocalChange>, String> {
    let commits = local_commits(root)?;
    let local = local_revisions(&commits);
    let mut changes = Vec::new();
    for commit in &commits {
        changes.extend(commit_changes(root, commit, &local)?);
    }
    Ok(changes)
}

pub(super) fn details(root: &Path) -> Result<Vec<AheadCommit>, String> {
    let commits = local_commits(root)?;
    let local = local_revisions(&commits);
    commits
        .iter()
        .take(6)
        .map(|commit| {
            let subject = run_git(root, ["log", "-1", "--format=%s", &commit.revision])?;
            let paths = commit_changes(root, commit, &local)?
                .into_iter()
                .map(|change| change.path)
                .collect::<BTreeSet<_>>();
            Ok(AheadCommit {
                revision: commit.revision.clone(),
                subject: subject.trim_end_matches('\n').to_string(),
                paths: paths
                    .into_iter()
                    .map(|path| AheadPath {
                        owner: canonical_task_owner(&path),
                        path,
                    })
                    .collect(),
            })
        })
        .collect()
}

fn local_commits(root: &Path) -> Result<Vec<LocalCommit>, String> {
    let output = run_git(root, ["rev-list", "--parents", "origin/main..HEAD"])?;
    Ok(output
        .lines()
        .filter_map(|line| {
            let mut ids = line.split_whitespace().map(str::to_string);
            Some(LocalCommit {
                revision: ids.next()?,
                parents: ids.collect(),
            })
        })
        .collect())
}

fn local_revisions(commits: &[LocalCommit]) -> HashSet<&str> {
    commits
        .iter()
        .map(|commit| commit.revision.as_str())
        .collect()
}

fn commit_changes(
    root: &Path,
    commit: &LocalCommit,
    local: &HashSet<&str>,
) -> Result<Vec<LocalChange>, String> {
    let reviewed = commit
        .parents
        .iter()
        .filter(|parent| !local.contains(parent.as_str()))
        .collect::<Vec<_>>();
    let (against, trusted) = match commit.parents.as_slice() {
        [parent] => (vec![parent], true),
        parents if parents.len() > 1 && !reviewed.is_empty() => (reviewed, true),
        parents => (parents.iter().collect(), false),
    };
    let mut changes = Vec::new();
    for base in against {
        let paths = run_git(
            root,
            [
                "diff-tree",
                "-r",
                "--no-renames",
                "--name-only",
                "-z",
                base,
                &commit.revision,
                "--",
            ],
        )?;
        changes.extend(
            paths
                .split('\0')
                .filter(|path| !path.is_empty())
                .map(|path| LocalChange {
                    revision: commit.revision.clone(),
                    base: trusted.then(|| base.clone()),
                    path: path.to_string(),
                }),
        );
    }
    if !trusted && changes.is_empty() {
        changes.push(LocalChange {
            revision: commit.revision.clone(),
            base: None,
            path: format!("commit {} with no parent on origin/main", commit.revision),
        });
    }
    Ok(changes)
}
