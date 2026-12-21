use pivan_domain::task::identity::{task_parts, valid_task_folder_path};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs::OpenOptions;
use std::io::{self, Read};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

const OPERATIONS: &[(&str, &str)] = &[
    ("MERGE_HEAD", "merge"),
    ("CHERRY_PICK_HEAD", "cherry-pick"),
    ("REVERT_HEAD", "revert"),
    ("REBASE_HEAD", "rebase"),
    ("rebase-merge", "rebase"),
    ("rebase-apply", "rebase or git am"),
    ("sequencer", "cherry-pick or revert sequence"),
    ("BISECT_LOG", "bisect"),
];

#[derive(Deserialize)]
struct RepoList {
    #[serde(default)]
    repositories: Vec<Repository>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    name: String,
    base_branch: Option<String>,
    base: Option<String>,
}

fn read_regular(path: &Path, max_bytes: u64) -> io::Result<String> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::other("not a regular file"));
    }
    let mut content = String::new();
    file.take(max_bytes + 1).read_to_string(&mut content)?;
    if content.len() as u64 > max_bytes {
        return Err(io::Error::other("file exceeds the observation limit"));
    }
    Ok(content)
}

fn read_repo_list(path: &Path) -> io::Result<RepoList> {
    let text = read_regular(path, 2 * 1024 * 1024)?;
    serde_json::from_str(&text).map_err(io::Error::other)
}

fn expected_base(branch: &str) -> Option<&str> {
    let branch = branch.strip_prefix("origin/").unwrap_or(branch);
    (!branch.is_empty()
        && !branch.starts_with('-')
        && !branch.chars().any(|c| c.is_control() || c.is_whitespace()))
    .then_some(branch)
}

fn target_repository(task: &Path) -> Option<(String, String)> {
    let allocations = match read_repo_list(&task.join("kanban.json")) {
        Ok(list) => list.repositories,
        Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(_) => return None,
    };
    let catalog = || read_repo_list(&task.parent()?.join("repos.json")).ok();
    if allocations.is_empty() {
        let list = catalog()?;
        let [repo] = list.repositories.as_slice() else {
            return None;
        };
        return Some((
            repo.name.clone(),
            expected_base(repo.base.as_deref()?)?.into(),
        ));
    }
    let name = &allocations.first()?.name;
    let mut base = None;
    for allocation in &allocations {
        if allocation.name != *name {
            return None;
        }
        if let Some(value) = allocation.base_branch.as_deref() {
            let branch = expected_base(value)?;
            if base.is_some_and(|earlier| earlier != branch) {
                return None;
            }
            base = Some(branch);
        }
    }
    if let Some(base) = base {
        return Some((name.clone(), base.into()));
    }
    let list = catalog()?;
    let mut matches = list.repositories.iter().filter(|repo| repo.name == *name);
    let base = expected_base(matches.next()?.base.as_deref()?)?;
    matches
        .next()
        .is_none()
        .then(|| (name.clone(), base.into()))
}

fn primary_segment(name: &str) -> Option<String> {
    let value = name.strip_suffix(".git").unwrap_or(name);
    let lower = value.to_lowercase();
    let mut segment = String::new();
    for ch in lower.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, '.' | '_') {
            segment.push(ch);
        } else if !segment.is_empty() && !segment.ends_with('-') {
            segment.push('-');
        }
    }
    let segment = segment.trim_end_matches('-');
    if segment.is_empty() || name.chars().any(char::is_control) {
        return None;
    }
    let normalized = if segment == lower {
        segment.to_owned()
    } else {
        let digest = format!("{:x}", Sha256::digest(value.as_bytes()));
        format!("{segment}-{}", digest.get(..8)?)
    };
    (!matches!(normalized.as_str(), "." | ".." | "pivan-workspace")).then_some(normalized)
}

fn primary_problem(git_dir: &Path, base: &str) -> Option<String> {
    let head = read_regular(&git_dir.join("HEAD"), 1024).ok()?;
    let head = head.trim_end();
    if let Some(branch) = head
        .strip_prefix("ref: refs/heads/")
        .filter(|branch| !branch.is_empty())
    {
        if branch.chars().any(char::is_control) {
            return None;
        }
        if branch != base {
            return Some(format!("is on branch '{branch}'"));
        }
    } else if matches!(head.len(), 40 | 64) && head.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Some(format!("is detached at {}", head.get(..12)?));
    } else {
        return None;
    }
    for (marker, operation) in OPERATIONS {
        match git_dir.join(marker).symlink_metadata() {
            Ok(_) => return Some(format!("has an in-progress {operation} ({marker})")),
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(_) => return None,
        }
    }
    None
}

fn shell_arg(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

pub(super) fn refusal(workspace: &Path, task: &Path, repositories_root: &Path) -> Option<String> {
    if !valid_task_folder_path(task.strip_prefix(workspace).ok()?)
        || task.canonicalize().ok()? != task
    {
        return None;
    }
    let (task_id, _) = task_parts(task.file_name()?.to_str()?)?;
    let (repository, base) = target_repository(task)?;
    let root = repositories_root.canonicalize().ok()?;
    let primary = root.join(primary_segment(&repository)?);
    if primary.canonicalize().ok()? != primary || primary == workspace {
        return None;
    }
    let git_dir = primary.join(".git");
    if !git_dir.symlink_metadata().ok()?.is_dir() {
        return None;
    }
    let problem = primary_problem(&git_dir, &base)?;
    let path = primary.to_str()?;
    let git = format!("git -C {}", shell_arg(path));
    Some(format!(
        "No worker was spawned for {task_id}. The shared primary checkout for '{repository}' at {path} {problem}. Task source setup needs it on '{base}' with no Git operation in progress.\n\nIn Terminal, run: {git} status\nAfter any operation is resolved and there is nothing to save, run: {git} switch -- {}\nThen use Start or Resume again.",
        shell_arg(&base)
    ))
}

#[cfg(test)]
mod tests;
