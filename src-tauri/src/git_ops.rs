use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use rayon::prelude::*;

use crate::workspace_ops::{current_workspace_root, ensure_workspace_path_allow_missing};
use crate::{GitChangedFile, GitRepoStatus};

pub fn list_all_git_changes() -> Result<Vec<GitRepoStatus>, String> {
    let workspace_root = current_workspace_root()?;
    list_all_git_changes_from_root(&workspace_root)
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
        .map_err(|err| {
            format!(
                "Failed to resolve repo-relative path {}: {}",
                file_path.display(),
                err
            )
        })?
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
        .map_err(|err| {
            format!(
                "Failed to resolve repo-relative path {}: {}",
                target_path.display(),
                err
            )
        })?
        .to_string_lossy()
        .replace('\\', "/");

    if relative_path.is_empty() {
        return Ok(Some(format!("{}/tree/{}", base_url, branch)));
    }

    let mode = if target_path.is_dir() { "tree" } else { "blob" };
    Ok(Some(format!(
        "{}/{}/{}/{}",
        base_url, mode, branch, relative_path
    )))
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

/// Thread pool for parallel repo scanning. Created once, reused across all scans.
/// 8 threads: benchmarked as the sweet spot for 30 repos — beyond 8 the gain
/// plateaus because OS process-spawn overhead becomes the bottleneck.
fn git_scan_pool() -> &'static rayon::ThreadPool {
    static POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
    POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(8)
            .build()
            .expect("Failed to build git scan thread pool")
    })
}

fn list_all_git_changes_from_root(workspace_root: &Path) -> Result<Vec<GitRepoStatus>, String> {
    let canonical_workspace_root = workspace_root
        .canonicalize()
        .unwrap_or_else(|_| workspace_root.to_path_buf());

    // Workspace root scan (sequential — single repo, no benefit from parallelism).
    let mut statuses = Vec::new();
    if let Some(workspace_repo_root) = resolve_git_root(&canonical_workspace_root)? {
        if let Some(status) = collect_non_empty_repo_status(&workspace_repo_root, None)? {
            statuses.push(status);
        }
    }

    let repos_dir = canonical_workspace_root.join("repos");
    if !repos_dir.is_dir() {
        return Ok(statuses);
    }

    // Collect candidate repo entries first (directory read is sequential and fast).
    let candidates: Vec<(PathBuf, String)> = fs::read_dir(&repos_dir)
        .map_err(|err| {
            format!(
                "Failed to read repos directory {}: {}",
                repos_dir.display(),
                err
            )
        })?
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.is_empty() {
                None
            } else {
                Some((entry.path(), name))
            }
        })
        .collect();

    // Scan all repos in parallel — each call spawns 2 git subprocesses.
    let mut nested_statuses: Vec<GitRepoStatus> = git_scan_pool().install(|| {
        candidates
            .par_iter()
            .filter_map(|(path, name)| {
                let repo_root = resolve_git_root(path).ok()??;
                if repo_root == canonical_workspace_root {
                    return None;
                }
                collect_non_empty_repo_status(&repo_root, Some(name)).ok()?
            })
            .collect()
    });

    nested_statuses.sort_by_key(repo_sort_key);
    statuses.extend(nested_statuses);
    Ok(statuses)
}

fn repo_sort_key(status: &GitRepoStatus) -> String {
    Path::new(&status.repo_root)
        .file_name()
        .map(|name| name.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| status.repo_root.to_lowercase())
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

fn build_repo_status(
    repo_root: &Path,
    display_prefix: Option<&str>,
) -> Result<GitRepoStatus, String> {
    let branch = run_git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());

    let files = collect_git_changes(repo_root, display_prefix)?;

    Ok(GitRepoStatus {
        repo_root: repo_root.display().to_string(),
        branch,
        files,
    })
}

fn collect_non_empty_repo_status(
    repo_root: &Path,
    display_prefix: Option<&str>,
) -> Result<Option<GitRepoStatus>, String> {
    let status = build_repo_status(repo_root, display_prefix)?;
    if status.files.is_empty() {
        return Ok(None);
    }
    Ok(Some(status))
}

fn collect_git_changes(
    repo_root: &Path,
    display_prefix: Option<&str>,
) -> Result<Vec<GitChangedFile>, String> {
    let status_output = run_git(
        repo_root,
        ["status", "--porcelain=v1", "--untracked-files=all"],
    )?;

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

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    // -----------------------------------------------------------------------
    // normalize_git_hub_remote
    // -----------------------------------------------------------------------

    #[test]
    fn test_normalize_git_hub_remote_ssh() {
        let result = normalize_git_hub_remote("git@github.com:user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_ssh_no_dot_git() {
        let result = normalize_git_hub_remote("git@github.com:user/repo");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_ssh_alt_syntax() {
        let result = normalize_git_hub_remote("ssh://git@github.com/user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_https() {
        let result = normalize_git_hub_remote("https://github.com/user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_http() {
        let result = normalize_git_hub_remote("http://github.com/user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_non_github() {
        let result = normalize_git_hub_remote("https://gitlab.com/user/repo.git");
        assert_eq!(result, None);
    }

    #[test]
    fn test_normalize_git_hub_remote_empty() {
        let result = normalize_git_hub_remote("");
        assert_eq!(result, None);
    }

    // -----------------------------------------------------------------------
    // parse_git_status_line
    // -----------------------------------------------------------------------

    #[test]
    fn test_parse_git_status_modified() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = " M src/main.rs";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "src/main.rs");
        assert_eq!(files[0].status, "M");
        assert_eq!(files[0].path, "/tmp/test-repo/src/main.rs");
    }

    #[test]
    fn test_parse_git_status_untracked() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = "?? newfile.txt";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "newfile.txt");
        assert_eq!(files[0].status, "??");
    }

    #[test]
    fn test_parse_git_status_deleted() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = " D removed.rs";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "removed.rs");
        assert_eq!(files[0].status, "D");
    }

    #[test]
    fn test_parse_git_status_renamed() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = "R  old.rs -> new.rs";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "new.rs");
    }

    #[test]
    fn test_parse_git_status_with_display_prefix() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = " M sub/file.txt";
        let files = parse_git_status_line(repo_root, line, Some("nested")).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "nested/sub/file.txt");
    }

    #[test]
    fn test_parse_git_status_short_line() {
        let repo_root = Path::new("/tmp/test-repo");
        let files = parse_git_status_line(repo_root, " M", None).unwrap();
        assert!(files.is_empty());
    }

    #[test]
    fn test_parse_git_status_empty() {
        let repo_root = Path::new("/tmp/test-repo");
        let files = parse_git_status_line(repo_root, "", None).unwrap();
        assert!(files.is_empty());
    }

    // -----------------------------------------------------------------------
    // list_all_git_changes_from_root
    // -----------------------------------------------------------------------

    #[test]
    fn test_list_all_git_changes_from_root_all_clean() {
        let workspace = init_workspace(true);

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert!(statuses.is_empty());
    }

    #[test]
    fn test_list_all_git_changes_from_root_one_dirty_nested_repo() {
        let workspace = init_workspace(true);
        let repo_path = init_nested_repo(workspace.path(), "km-payment");
        fs::write(repo_path.join("src/main.ts"), "console.log('dirty');\n").unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].repo_root, canonical_display(&repo_path));
        assert_eq!(statuses[0].files.len(), 1);
        assert_eq!(
            statuses[0].files[0].repo_relative_path,
            "km-payment/src/main.ts"
        );
    }

    #[test]
    fn test_list_all_git_changes_from_root_multiple_dirty_repos_sorted() {
        let workspace = init_workspace(true);
        let km_zeta = init_nested_repo(workspace.path(), "km-zeta");
        let km_alpha = init_nested_repo(workspace.path(), "km-alpha");

        fs::write(workspace.path().join("README.md"), "dirty root\n").unwrap();
        fs::write(km_zeta.join("src/main.ts"), "console.log('z');\n").unwrap();
        fs::write(km_alpha.join("src/main.ts"), "console.log('a');\n").unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 3);
        assert_eq!(statuses[0].repo_root, canonical_display(workspace.path()));
        assert_eq!(statuses[1].repo_root, canonical_display(&km_alpha));
        assert_eq!(statuses[2].repo_root, canonical_display(&km_zeta));
        assert_eq!(
            statuses[1].files[0].repo_relative_path,
            "km-alpha/src/main.ts"
        );
        assert_eq!(
            statuses[2].files[0].repo_relative_path,
            "km-zeta/src/main.ts"
        );
    }

    #[test]
    fn test_list_all_git_changes_from_root_without_repos_dir() {
        let workspace = init_workspace(false);
        fs::write(workspace.path().join("README.md"), "dirty root\n").unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].repo_root, canonical_display(workspace.path()));
        assert_eq!(statuses[0].files[0].repo_relative_path, "README.md");
    }

    fn init_workspace(with_repos_dir: bool) -> TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("epics")).unwrap();
        if with_repos_dir {
            fs::create_dir_all(dir.path().join("repos")).unwrap();
        }
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "workspace\n").unwrap();
        fs::write(dir.path().join(".gitignore"), "repos/\n").unwrap();

        init_git_repo(dir.path());
        git_commit_all(dir.path(), "init workspace");
        dir
    }

    fn init_nested_repo(workspace_root: &Path, name: &str) -> PathBuf {
        let repo_path = workspace_root.join("repos").join(name);
        fs::create_dir_all(repo_path.join("src")).unwrap();
        fs::write(repo_path.join("src/main.ts"), "console.log('clean');\n").unwrap();
        init_git_repo(&repo_path);
        git_commit_all(&repo_path, "init nested repo");
        repo_path
    }

    fn init_git_repo(path: &Path) {
        git_ok(path, &["init"]);
        git_ok(path, &["config", "user.email", "test@example.com"]);
        git_ok(path, &["config", "user.name", "RepoHub Tests"]);
    }

    fn git_commit_all(path: &Path, message: &str) {
        git_ok(path, &["add", "-A"]);
        git_ok(path, &["commit", "-m", message]);
    }

    fn git_ok(path: &Path, args: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(path)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {:?} failed in {}: {}",
            args,
            path.display(),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn canonical_display(path: &Path) -> String {
        path.canonicalize().unwrap().display().to_string()
    }
}
