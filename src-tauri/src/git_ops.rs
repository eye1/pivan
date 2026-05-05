use std::path::{Path, PathBuf};
use std::process::Command;

use crate::{GitChangedFile, GitRepoStatus};
use crate::workspace_ops::{
    current_workspace_root, ensure_workspace_path, ensure_workspace_path_allow_missing,
};

pub fn list_git_changes(path: Option<String>) -> Result<Option<GitRepoStatus>, String> {
    let workspace_root = current_workspace_root()?;
    let candidate = resolve_git_context_path(&workspace_root, path.as_deref())?;
    let Some(repo_root) = resolve_git_root(&candidate)? else {
        return Ok(None);
    };

    let branch = run_git(&repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());

    let files = collect_git_changes(&repo_root, None)?;

    Ok(Some(GitRepoStatus {
        repo_root: repo_root.display().to_string(),
        branch,
        files,
    }))
}

pub fn read_git_head_file(path: String) -> Result<Option<String>, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;
    let repo_root = match resolve_git_root(&file_path)? {
        Some(repo_root) => repo_root,
        None => return Ok(None),
    };

    let relative_path = file_path
        .strip_prefix(&repo_root)
        .map_err(|err| format!("Failed to resolve repo-relative path {}: {}", file_path.display(), err))?
        .to_string_lossy()
        .to_string();

    let spec = format!("HEAD:{}", relative_path);
    match Command::new("git")
        .arg("-C")
        .arg(&repo_root)
        .arg("show")
        .arg(&spec)
        .output()
    {
        Ok(output) if output.status.success() => {
            Ok(Some(String::from_utf8_lossy(&output.stdout).to_string()))
        }
        Ok(_) => Ok(None),
        Err(err) => Err(format!(
            "Failed to read git content for {}: {}",
            file_path.display(),
            err
        )),
    }
}

pub fn git_diff_unified(path: String, context_lines: u32) -> Result<Option<String>, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;
    let repo_root = match resolve_git_root(&file_path)? {
        Some(repo_root) => repo_root,
        None => return Ok(None),
    };

    let relative_path = file_path
        .strip_prefix(&repo_root)
        .map_err(|err| format!("Failed to resolve repo-relative path {}: {}", file_path.display(), err))?;

    let context_flag = format!("-U{}", context_lines);
    let output = Command::new("git")
        .arg("-C")
        .arg(&repo_root)
        .arg("diff")
        .arg("HEAD")
        .arg(&context_flag)
        .arg("--")
        .arg(relative_path)
        .output()
        .map_err(|err| format!("Failed to run git diff for {}: {}", file_path.display(), err))?;

    // git diff exits 0 (no diff) or 1 (has diff) — both are success for our purposes
    // Only treat unexpected errors (exit 2+, or I/O errors) as failures
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    Ok(Some(stdout))
}

pub fn resolve_git_hub_url(path: String) -> Result<Option<String>, String> {
    let workspace_root = current_workspace_root()?;
    let target_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;
    let repo_root = match resolve_git_root(&target_path)? {
        Some(repo_root) => repo_root,
        None => return Ok(None),
    };

    let remote = match run_git(&repo_root, ["remote", "get-url", "origin"]) {
        Ok(value) => value,
        Err(_) => return Ok(None),
    };
    let Some(base_url) = normalize_git_hub_remote(remote.trim()) else {
        return Ok(None);
    };

    let branch = run_git(&repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty() && value != "HEAD")
        .unwrap_or_else(|| "main".to_string());

    let relative_path = target_path
        .strip_prefix(&repo_root)
        .map_err(|err| format!("Failed to resolve repo-relative path {}: {}", target_path.display(), err))?
        .to_string_lossy()
        .replace('\\', "/");

    if relative_path.is_empty() {
        return Ok(Some(format!("{}/tree/{}", base_url, branch)));
    }

    let mode = if target_path.is_dir() { "tree" } else { "blob" };
    Ok(Some(format!("{}/{}/{}/{}", base_url, mode, branch, relative_path)))
}

pub fn commit_and_push_all(path: String, message: Option<String>) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let target_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;
    let repo_root = match resolve_git_root(&target_path)? {
        Some(repo_root) => repo_root,
        None => return Err("No git repository found for the current diff context.".to_string()),
    };

    let status_before = collect_git_changes(&repo_root, None)?;
    if status_before.is_empty() {
        return Ok("Nothing to commit — working tree already clean.".to_string());
    }

    run_git_command(&repo_root, ["add", "-A"])?;
    run_git_command(
        &repo_root,
        [
            "commit",
            "-m",
            message
                .as_deref()
                .unwrap_or("wip: commit all uncommitted files"),
        ],
    )?;
    run_git_command(&repo_root, ["push"])?;

    let short_hash = run_git(&repo_root, ["rev-parse", "--short", "HEAD"])?;
    let subject = run_git(&repo_root, ["log", "-1", "--pretty=%s"])?;
    let file_count = status_before.len();
    let file_label = if file_count == 1 { "file" } else { "files" };

    Ok(format!(
        "Committed and pushed {} ({} {}). {}",
        short_hash.trim(),
        file_count,
        file_label,
        subject.trim()
    ))
}

fn normalize_git_hub_remote(remote: &str) -> Option<String> {
    let trimmed = remote.trim().trim_end_matches(".git");
    if let Some(path) = trimmed.strip_prefix("git@github.com:") {
        return Some(format!("https://github.com/{}", path));
    }
    if let Some(path) = trimmed.strip_prefix("ssh://git@github.com/") {
        return Some(format!("https://github.com/{}", path));
    }
    if let Some(path) = trimmed.strip_prefix("https://github.com/") {
        return Some(format!("https://github.com/{}", path));
    }
    if let Some(path) = trimmed.strip_prefix("http://github.com/") {
        return Some(format!("https://github.com/{}", path));
    }
    None
}

fn resolve_git_context_path(workspace_root: &Path, path: Option<&str>) -> Result<PathBuf, String> {
    match path {
        Some(path) => ensure_workspace_path(workspace_root, path),
        None => Ok(workspace_root.to_path_buf()),
    }
}

fn resolve_git_root(path: &Path) -> Result<Option<PathBuf>, String> {
    let working_dir = if path.is_dir() {
        path.to_path_buf()
    } else {
        path.parent().unwrap_or(path).to_path_buf()
    };

    let output = Command::new("git")
        .arg("-C")
        .arg(&working_dir)
        .arg("rev-parse")
        .arg("--show-toplevel")
        .output()
        .map_err(|err| format!("Failed to run git for {}: {}", working_dir.display(), err))?;

    if !output.status.success() {
        return Ok(None);
    }

    let repo_root = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if repo_root.is_empty() {
        return Ok(None);
    }

    Ok(Some(PathBuf::from(repo_root)))
}

fn collect_git_changes(repo_root: &Path, display_prefix: Option<&str>) -> Result<Vec<GitChangedFile>, String> {
    let status_output = run_git(repo_root, ["status", "--porcelain=v1", "--untracked-files=all"])?;

    let mut files = Vec::new();
    for line in status_output.lines() {
        files.extend(parse_git_status_line(repo_root, line, display_prefix)?);
    }
    Ok(files)
}

fn run_git<const N: usize>(repo_root: &Path, args: [&str; N]) -> Result<String, String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo_root)
        .args(args)
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;

    if !output.status.success() {
        return Err(format!(
            "Git command failed in {}: {}",
            repo_root.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn run_git_command<const N: usize>(repo_root: &Path, args: [&str; N]) -> Result<(), String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo_root)
        .args(args)
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("Git command failed in {}", repo_root.display())
        } else {
            format!("Git command failed in {}: {}", repo_root.display(), stderr)
        });
    }

    Ok(())
}

fn parse_git_status_line(
    repo_root: &Path,
    line: &str,
    display_prefix: Option<&str>,
) -> Result<Vec<GitChangedFile>, String> {
    if line.len() < 4 {
        return Ok(Vec::new());
    }

    let status = line[..2].trim().to_string();
    let raw_path = line[3..].trim();
    let repo_relative_path = raw_path
        .split(" -> ")
        .last()
        .unwrap_or(raw_path)
        .trim_end_matches('/')
        .to_string();
    let full_path = repo_root.join(&repo_relative_path);

    if status == "??" && full_path.is_dir() {
        if let Some(nested_repo_root) = resolve_git_root(&full_path)? {
            if nested_repo_root != repo_root {
                let nested_prefix = match display_prefix {
                    Some(prefix) if !prefix.is_empty() => format!("{prefix}/{}", repo_relative_path),
                    _ => repo_relative_path.clone(),
                };
                let nested_files = collect_git_changes(&nested_repo_root, Some(&nested_prefix))?;
                if !nested_files.is_empty() {
                    return Ok(nested_files);
                }
            }
        }
    }

    let display_path = match display_prefix {
        Some(prefix) if !prefix.is_empty() => format!("{prefix}/{}", repo_relative_path),
        _ => repo_relative_path,
    };

    Ok(vec![GitChangedFile {
        path: full_path.display().to_string(),
        repo_relative_path: display_path,
        status,
    }])
}
