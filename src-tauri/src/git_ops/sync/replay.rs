use super::super::reject_redirected_git_environment;
use super::{run_git, run_git_command, run_git_output};
use pivan_application::git_sync::execution::Replay;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::io::Write;
use std::path::Path;
use std::process::Stdio;

pub(in crate::git_ops) struct ReplayPlan {
    old: String,
    new: String,
}

enum Replayed {
    Commit(String),
    Empty,
    Unavailable,
}

pub(super) fn replay_local_commits(root: &Path) -> Result<Replay, String> {
    let Some(plan) = plan(root)? else {
        return Ok(Replay::Unavailable);
    };
    apply(root, &plan)?;
    Ok(Replay::Combined)
}

pub(in crate::git_ops) fn plan(root: &Path) -> Result<Option<ReplayPlan>, String> {
    if !main_checked_out(root)? || operation_in_progress(root)? || has_pre_rebase_hook(root)? {
        return Ok(None);
    }
    let old = revision(root, "HEAD")?;
    let upstream = revision(root, "refs/remotes/origin/main")?;
    let merge_base = run_git(root, ["merge-base", &upstream, &old])?;
    if merge_base.trim() == upstream {
        return Ok(Some(ReplayPlan {
            new: old.clone(),
            old,
        }));
    }
    let range = format!("{upstream}..{old}");
    let commits = run_git(
        root,
        ["rev-list", "--reverse", "--topo-order", "--parents", &range],
    )?;
    let mut tip = upstream;
    for line in commits.lines() {
        let ids = line.split_whitespace().collect::<Vec<_>>();
        let [commit, parent] = ids.as_slice() else {
            return Ok(None);
        };
        match replay_commit(root, commit, parent, &tip)? {
            Replayed::Commit(id) => tip = id,
            Replayed::Empty => {}
            Replayed::Unavailable => return Ok(None),
        }
    }
    Ok(Some(ReplayPlan { old, new: tip }))
}

pub(in crate::git_ops) fn apply(root: &Path, plan: &ReplayPlan) -> Result<(), String> {
    let ReplayPlan { old, new } = plan;
    if old == new {
        return Ok(());
    }
    refuse_overlapping_local_changes(root, old, new)?;
    run_git_output(root, ["update-index", "-q", "--refresh"])?;
    if !main_checked_out(root)? || revision(root, "HEAD")? != *old {
        return Err("main changed while combining with origin/main; nothing was changed.".into());
    }
    run_git_command(root, ["read-tree", "-m", "-u", old, new]).map_err(|error| {
        format!("Could not combine with origin/main; main did not move. {error}")
    })?;
    let moved = run_git_command(
        root,
        [
            "update-ref",
            "-m",
            "pivan sync: replay onto origin/main",
            "refs/heads/main",
            new,
            old,
        ],
    );
    let Err(error) = moved else {
        return Ok(());
    };
    Err(match run_git_command(root, ["read-tree", "-m", "-u", new, old]) {
        Ok(()) => format!("main did not move, so the index and files were restored. {error}"),
        Err(restore) => format!(
            "The index and files hold {new} but main did not move from {old}: {error}. Restoring them failed: {restore}. Inspect `git status` before any other Git command."
        ),
    })
}

fn refuse_overlapping_local_changes(root: &Path, old: &str, new: &str) -> Result<(), String> {
    let output = run_git(
        root,
        [
            "diff-tree",
            "-r",
            "--no-renames",
            "--name-status",
            "-z",
            old,
            new,
        ],
    )?;
    let fields = output.split('\0').collect::<Vec<_>>();
    let incoming = fields
        .as_chunks::<2>()
        .0
        .iter()
        .map(|[status, path]| (*path, *status))
        .collect::<HashMap<_, _>>();
    let status = run_git(
        root,
        [
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
        ],
    )?;
    let mut blocked = status
        .split('\0')
        .filter_map(|entry| entry.get(3..))
        .filter(|path| incoming.contains_key(path))
        .map(str::to_string)
        .collect::<BTreeSet<_>>();
    blocked.extend(occupied_new_paths(root, &incoming));
    if blocked.is_empty() {
        return Ok(());
    }
    Err(format!(
        "Uncommitted changes to files that origin/main also changed block combining: {}. Nothing was changed; commit or move those changes, then sync again.",
        blocked.into_iter().take(10).collect::<Vec<_>>().join(", ")
    ))
}

fn occupied_new_paths(root: &Path, incoming: &HashMap<&str, &str>) -> Vec<String> {
    let removed = incoming
        .iter()
        .filter(|(_, status)| **status == "D")
        .map(|(path, _)| path.to_lowercase())
        .collect::<HashSet<_>>();
    let occupied = |path: &Path, leaf: bool| {
        std::fs::symlink_metadata(root.join(path)).is_ok_and(|found| leaf || !found.is_dir())
            && !removed.contains(&path.to_string_lossy().to_lowercase())
    };
    incoming
        .iter()
        .filter(|(_, status)| **status == "A")
        .filter(|(path, _)| {
            Path::new(path)
                .ancestors()
                .enumerate()
                .filter(|(_, part)| !part.as_os_str().is_empty())
                .any(|(depth, part)| occupied(part, depth == 0))
        })
        .map(|(path, _)| path.to_string())
        .collect()
}

fn replay_commit(root: &Path, commit: &str, parent: &str, onto: &str) -> Result<Replayed, String> {
    let base = format!("--merge-base={parent}");
    let merged = run_git_output(root, ["merge-tree", "--write-tree", &base, onto, commit])?;
    match merged.status.code() {
        Some(0) => {}
        Some(1) => return Ok(Replayed::Unavailable),
        _ => {
            return Err(format!(
                "Could not replay {commit}: {}",
                String::from_utf8_lossy(&merged.stderr).trim()
            ))
        }
    }
    let output = String::from_utf8_lossy(&merged.stdout);
    let tree = output.lines().next().unwrap_or_default().trim();
    if tree == tree_of(root, onto)? && tree_of(root, commit)? != tree_of(root, parent)? {
        return Ok(Replayed::Empty);
    }
    commit_tree(root, commit, tree, onto)
}

fn commit_tree(root: &Path, commit: &str, tree: &str, onto: &str) -> Result<Replayed, String> {
    let raw = run_git_output(root, ["cat-file", "commit", commit])?;
    let Some(split) = raw.stdout.windows(2).position(|pair| pair == b"\n\n") else {
        return Ok(Replayed::Unavailable);
    };
    let (headers, message) = raw.stdout.split_at(split + 2);
    if String::from_utf8_lossy(headers).contains("\nencoding ") {
        return Ok(Replayed::Unavailable);
    }
    let author = run_git(
        root,
        [
            "log",
            "-1",
            "--no-show-signature",
            "--date=raw",
            "--format=%an%x00%ae%x00%ad",
            commit,
        ],
    )?;
    let [name, email, date] = author
        .trim_end_matches('\n')
        .split('\0')
        .collect::<Vec<_>>()[..]
    else {
        return Err(format!("Could not read the author of {commit}"));
    };
    let signed = run_git_output(root, ["config", "--type=bool", "--get", "commit.gpgsign"])?;

    reject_redirected_git_environment()?;
    let mut command = crate::managed_git_tools::command("git");
    command
        .arg("-C")
        .arg(root)
        .args(["commit-tree", tree, "-p", onto])
        .env("GIT_AUTHOR_NAME", name)
        .env("GIT_AUTHOR_EMAIL", email)
        .env("GIT_AUTHOR_DATE", format!("@{date}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if signed.stdout.starts_with(b"true") {
        command.arg("-S");
    }
    let failed = |error: std::io::Error| format!("Could not replay {commit}: {error}");
    let mut child = command.spawn().map_err(failed)?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(message).map_err(failed)?;
    }
    let output = child.wait_with_output().map_err(failed)?;
    if !output.status.success() {
        return Err(format!(
            "Could not replay {commit}: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(Replayed::Commit(
        String::from_utf8_lossy(&output.stdout).trim().to_string(),
    ))
}

fn revision(root: &Path, name: &str) -> Result<String, String> {
    Ok(run_git(root, ["rev-parse", "--verify", name])?
        .trim()
        .to_string())
}

fn tree_of(root: &Path, commit: &str) -> Result<String, String> {
    revision(root, &format!("{commit}^{{tree}}"))
}

fn main_checked_out(root: &Path) -> Result<bool, String> {
    let output = run_git_output(root, ["symbolic-ref", "-q", "HEAD"])?;
    Ok(String::from_utf8_lossy(&output.stdout).trim() == "refs/heads/main")
}

fn operation_in_progress(root: &Path) -> Result<bool, String> {
    for head in ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"] {
        if run_git_output(root, ["rev-parse", "-q", "--verify", head])?
            .status
            .success()
        {
            return Ok(true);
        }
    }
    Ok(false)
}

fn has_pre_rebase_hook(root: &Path) -> Result<bool, String> {
    let output = run_git_output(root, ["hook", "list", "pre-rebase"])?;
    match output.status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(format!(
            "Could not check for a pre-rebase hook: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )),
    }
}
