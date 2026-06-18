use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};

use rayon::prelude::*;

use crate::workspace_ops::{current_workspace_root, ensure_workspace_path_allow_missing};
use crate::{GitChangedFile, GitRepoStatus};

static GIT_SYNC_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Eq, PartialEq)]
enum GitRootKind {
    HarnessControl,
    CanonicalClone,
    FeatureWorktree,
    ExternalLocal,
}

impl GitRootKind {
    fn as_str(&self) -> &'static str {
        match self {
            GitRootKind::HarnessControl => "harness-control",
            GitRootKind::CanonicalClone => "canonical-clone",
            GitRootKind::FeatureWorktree => "feature-worktree",
            GitRootKind::ExternalLocal => "external-local",
        }
    }

    fn label(&self) -> &'static str {
        match self {
            GitRootKind::HarnessControl => "Harness control root",
            GitRootKind::CanonicalClone => "Canonical clone",
            GitRootKind::FeatureWorktree => "Feature worktree",
            GitRootKind::ExternalLocal => "External/local repo",
        }
    }
}

#[derive(Clone, Debug)]
struct GitRepoCandidate {
    repo_root: PathBuf,
    display_name: String,
    root_kind: GitRootKind,
    repo_name: Option<String>,
    worktree_name: Option<String>,
    display_prefix: Option<String>,
}

pub(crate) fn list_all_git_changes() -> Result<Vec<GitRepoStatus>, String> {
    let workspace_root = current_workspace_root()?;
    list_all_git_changes_from_root(&workspace_root)
}

pub(crate) fn read_git_head_file(path: String) -> Result<Option<String>, String> {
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

pub(crate) fn resolve_git_hub_url(path: String) -> Result<Option<String>, String> {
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

pub(crate) fn commit_and_push_all(path: String, message: Option<String>) -> Result<String, String> {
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

pub(crate) fn sync_workspace_on_pi_start() -> Result<String, String> {
    let _guard = GIT_SYNC_LOCK
        .lock()
        .map_err(|e| format!("Git sync lock error: {e}"))?;
    let workspace_root = current_workspace_root()?;
    sync_pull_rebase(&workspace_root)
}

pub(crate) fn sync_workspace_on_pi_turn_done(pending_paths: Vec<String>) -> Result<String, String> {
    let _guard = GIT_SYNC_LOCK
        .lock()
        .map_err(|e| format!("Git sync lock error: {e}"))?;
    let workspace_root = current_workspace_root()?;
    commit_and_push_workspace(&workspace_root, &pending_paths)
}

pub(crate) fn sync_workspace_harness_changes() -> Result<String, String> {
    let _guard = GIT_SYNC_LOCK
        .lock()
        .map_err(|e| format!("Git sync lock error: {e}"))?;
    let workspace_root = current_workspace_root()?;
    commit_and_push_harness_changes(&workspace_root)
}

fn sync_pull_rebase(workspace_root: &Path) -> Result<String, String> {
    let repo_root = resolve_git_root(workspace_root)?
        .ok_or_else(|| "No git repository found for workspace sync.".to_string())?;

    run_git_command(&repo_root, ["fetch", "origin", "main", "--quiet"])?;
    let local = run_git(&repo_root, ["rev-parse", "HEAD"])?;
    let remote = run_git(&repo_root, ["rev-parse", "origin/main"])?;
    let behind = if local.trim() == remote.trim() {
        0
    } else {
        run_git(&repo_root, ["rev-list", "--count", "HEAD..origin/main"])?
            .trim()
            .parse::<u32>()
            .unwrap_or(0)
    };

    if behind == 0 {
        return Ok("Workspace already up to date.".to_string());
    }

    if workspace_has_dirty_changes(&repo_root)? {
        return Ok(format!(
            "⚠️ Workspace is {behind} commit(s) behind; native pull skipped because local files are dirty."
        ));
    }

    match run_git_command(&repo_root, ["pull", "--rebase", "origin", "main"]) {
        Ok(()) => Ok(format!("Pulled {behind} remote commit(s).")),
        Err(err) => {
            let _ = run_git_command(&repo_root, ["rebase", "--abort"]);
            Err(err)
        }
    }
}

fn commit_and_push_workspace(
    workspace_root: &Path,
    pending_paths: &[String],
) -> Result<String, String> {
    let repo_root = resolve_git_root(workspace_root)?
        .ok_or_else(|| "No git repository found for workspace sync.".to_string())?;
    let pending_rel_paths = pending_repo_relative_paths(workspace_root, &repo_root, pending_paths);
    if pending_rel_paths.is_empty() {
        return Ok("No pending watcher changes; git sync skipped.".to_string());
    }

    let selected_paths = selected_pending_workspace_sync_paths(&repo_root, &pending_rel_paths)?;
    if current_branch(&repo_root)?.as_deref() != Some("main") {
        return sync_selected_paths_from_feature_branch(
            workspace_root,
            &repo_root,
            &selected_paths,
        );
    }

    let committed_files = commit_selected_workspace_paths(&repo_root, &selected_paths)?;
    push_workspace_commits(&repo_root, committed_files)
}

fn selected_pending_workspace_sync_paths(
    repo_root: &Path,
    pending_rel_paths: &HashSet<String>,
) -> Result<Vec<String>, String> {
    let status = workspace_status_lines(repo_root)?;
    Ok(filter_task_locks_without_versioned_checklist(
        repo_root,
        eligible_status_paths_for_sync(&status, pending_rel_paths),
    ))
}

fn sync_selected_paths_from_feature_branch(
    workspace_root: &Path,
    repo_root: &Path,
    selected_paths: &[String],
) -> Result<String, String> {
    let selected_operational_paths = selected_paths
        .iter()
        .filter(|rel| is_operational_state_path(rel))
        .cloned()
        .collect::<Vec<_>>();
    let skipped_paths = selected_paths
        .len()
        .saturating_sub(selected_operational_paths.len());
    let message = sync_operational_state_paths_to_main(
        workspace_root,
        repo_root,
        &selected_operational_paths,
        "pi session changes",
    )?;
    if skipped_paths > 0 {
        return Ok(format!(
            "{message} ⚠️ Skipped {skipped_paths} non-operational pending path(s) on feature branch; use the task PR flow for reviewed deliverables."
        ));
    }
    Ok(message)
}

fn commit_selected_workspace_paths(
    repo_root: &Path,
    selected_paths: &[String],
) -> Result<usize, String> {
    if selected_paths.is_empty() {
        return Ok(0);
    }

    git_add_paths(repo_root, selected_paths)?;
    if has_staged_changes(repo_root)? {
        let message = sync_commit_message(repo_root, "pi session changes");
        run_git_command_dynamic(
            repo_root,
            &["commit".to_string(), "-m".to_string(), message],
        )?;
    }
    Ok(selected_paths.len())
}

fn push_workspace_commits(repo_root: &Path, committed_files: usize) -> Result<String, String> {
    let unpushed = unpushed_commit_count(repo_root)?;
    if unpushed == 0 {
        if committed_files == 0 {
            Ok("Workspace clean; nothing to push.".to_string())
        } else {
            Ok("Workspace changes committed locally; nothing to push.".to_string())
        }
    } else {
        push_with_rebase_retry(repo_root)?;
        Ok(format!("Pushed {unpushed} workspace commit(s)."))
    }
}

fn sync_commit_message(repo_root: &Path, reason: &str) -> String {
    let sync_user = run_git(repo_root, ["config", "user.name"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    format!("sync({sync_user}): {reason}")
}

fn sync_operational_state_paths_to_main(
    _workspace_root: &Path,
    repo_root: &Path,
    paths: &[String],
    reason: &str,
) -> Result<String, String> {
    if paths.is_empty() {
        return Ok("No operational state changes eligible for direct main sync.".to_string());
    }

    validate_operational_state_paths(paths, "Direct main sync rejected non-operational path(s)")?;

    match current_branch(repo_root)?.as_deref() {
        Some("main") => sync_operational_state_paths_from_primary_main(repo_root, paths, reason),
        Some(branch) => Ok(format!(
            "⚠️ Primary checkout is on `{branch}`; operational state sync skipped. Switch the harness checkout back to `main` instead of pushing through a hidden worktree."
        )),
        None => Ok(
            "⚠️ Primary checkout is detached; operational state sync skipped. Switch the harness checkout back to `main`."
                .to_string(),
        ),
    }
}

fn sync_operational_state_paths_from_primary_main(
    repo_root: &Path,
    paths: &[String],
    reason: &str,
) -> Result<String, String> {
    if paths.is_empty() {
        return Ok("No operational state changes eligible for direct main sync.".to_string());
    }
    validate_operational_state_paths(
        paths,
        "Primary checkout sync rejected non-operational path(s)",
    )?;

    let alignment_message = align_primary_main_to_origin_preserving_worktree(repo_root)?;
    let selected_paths = selected_requested_operational_paths(repo_root, paths)?;
    if selected_paths.is_empty() {
        return Ok(operational_already_matches_message(alignment_message));
    }

    git_add_paths(repo_root, &selected_paths)?;
    if !has_staged_changes(repo_root)? {
        return Ok(operational_already_matches_message(alignment_message));
    }

    let commit_message = sync_commit_message(repo_root, reason);
    run_git_command_dynamic(
        repo_root,
        &["commit".to_string(), "-m".to_string(), commit_message],
    )?;

    let unpushed = unpushed_commit_count(repo_root)?;
    run_git_command(repo_root, ["push", "origin", "main"])
        .map_err(|err| format!("Primary checkout harness sync push failed: {err}"))?;

    Ok(operational_pushed_message(
        alignment_message,
        unpushed,
        selected_paths.len(),
    ))
}

fn validate_operational_state_paths(paths: &[String], error_prefix: &str) -> Result<(), String> {
    let denied_paths: Vec<String> = paths
        .iter()
        .filter(|rel| !is_operational_state_path(rel))
        .cloned()
        .collect();
    if denied_paths.is_empty() {
        Ok(())
    } else {
        Err(format!("{error_prefix}: {}", denied_paths.join(", ")))
    }
}

fn selected_requested_operational_paths(
    repo_root: &Path,
    paths: &[String],
) -> Result<Vec<String>, String> {
    let requested_paths = paths.iter().cloned().collect::<HashSet<_>>();
    let status = workspace_status_lines(repo_root)?;
    Ok(filter_task_locks_without_versioned_checklist(
        repo_root,
        status
            .iter()
            .filter_map(|line| status_line_path(line))
            .filter(|rel| requested_paths.contains(rel))
            .collect::<Vec<_>>(),
    ))
}

fn operational_already_matches_message(alignment_message: Option<String>) -> String {
    match alignment_message {
        Some(message) => {
            format!("{message} Operational state already matches main; nothing to push.")
        }
        None => "Operational state already matches main; nothing to push.".to_string(),
    }
}

fn operational_pushed_message(
    alignment_message: Option<String>,
    unpushed: u32,
    selected_path_count: usize,
) -> String {
    let pushed_message = format!(
        "Pushed {unpushed} operational state commit{} from primary checkout ({} path{}).",
        if unpushed == 1 { "" } else { "s" },
        selected_path_count,
        if selected_path_count == 1 { "" } else { "s" }
    );
    match alignment_message {
        Some(message) => format!("{message} {pushed_message}"),
        None => pushed_message,
    }
}

fn align_primary_main_to_origin_preserving_worktree(
    repo_root: &Path,
) -> Result<Option<String>, String> {
    if current_branch(repo_root)?.as_deref() != Some("main") {
        return Ok(None);
    }

    run_git_command(repo_root, ["fetch", "origin", "main", "--quiet"])?;
    let unpushed = unpushed_commit_count(repo_root)?;
    if unpushed > 0 {
        return Err(format!(
            "Primary checkout has {unpushed} unpushed commit(s); refusing to move main before harness sync."
        ));
    }

    let local = run_git(repo_root, ["rev-parse", "HEAD"])?;
    let remote = run_git(repo_root, ["rev-parse", "origin/main"])?;
    if local.trim() == remote.trim() {
        return Ok(None);
    }

    run_git_command(repo_root, ["merge", "--ff-only", "origin/main", "--quiet"]).map_err(|err| {
        format!(
            "⚠️ Primary checkout could not fast-forward to origin/main without overwriting local work; harness sync skipped. Resolve or stash conflicting local changes, then retry. {err}"
        )
    })?;
    Ok(Some(
        "Primary checkout fast-forwarded to origin/main without overwriting dirty files."
            .to_string(),
    ))
}

fn current_branch(repo_root: &Path) -> Result<Option<String>, String> {
    let branch = run_git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])?;
    let trimmed = branch.trim();
    if trimmed.is_empty() || trimmed == "HEAD" {
        Ok(None)
    } else {
        Ok(Some(trimmed.to_string()))
    }
}

fn pending_repo_relative_paths(
    workspace_root: &Path,
    repo_root: &Path,
    pending_paths: &[String],
) -> HashSet<String> {
    pending_paths
        .iter()
        .filter_map(|path| pending_path_to_repo_relative(workspace_root, repo_root, path))
        .filter(|rel| !rel.starts_with("repos/"))
        .collect()
}

fn pending_path_to_repo_relative(
    workspace_root: &Path,
    repo_root: &Path,
    pending_path: &str,
) -> Option<String> {
    let path = Path::new(pending_path);
    let absolute_path = if path.is_absolute() {
        path.to_path_buf()
    } else {
        workspace_root.join(path)
    };
    absolute_path
        .strip_prefix(repo_root)
        .or_else(|_| absolute_path.strip_prefix(workspace_root))
        .ok()
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .filter(|rel| !rel.is_empty())
}

fn eligible_status_paths_for_sync(
    status: &[String],
    pending_rel_paths: &HashSet<String>,
) -> Vec<String> {
    status
        .iter()
        .filter_map(|line| status_line_path(line))
        .filter(|rel| pending_rel_paths.contains(rel))
        .filter(|rel| is_harness_path(rel))
        .collect()
}

fn harness_status_paths_for_cleanup(status: &[String]) -> Vec<String> {
    status
        .iter()
        .filter_map(|line| status_line_path(line))
        .filter(|rel| is_harness_path(rel))
        .collect()
}

fn filter_task_locks_without_versioned_checklist(
    repo_root: &Path,
    paths: Vec<String>,
) -> Vec<String> {
    paths
        .into_iter()
        .filter(|rel| {
            task_dir_from_lock_path(rel)
                .map(|task_dir| task_has_versioned_checklist(repo_root, &task_dir))
                .unwrap_or(true)
        })
        .collect()
}

fn task_dir_from_lock_path(rel: &str) -> Option<String> {
    let task_dir = rel.strip_suffix("/.lock")?;
    let mut parts = task_dir.split('/');
    let epics = parts.next()?;
    let epic = parts.next()?;
    let task = parts.next()?;
    if parts.next().is_some()
        || epics != "epics"
        || !epic.starts_with('E')
        || !task.starts_with('T')
    {
        return None;
    }
    Some(task_dir.to_string())
}

fn task_has_versioned_checklist(repo_root: &Path, task_dir: &str) -> bool {
    let task_path = repo_root.join(task_dir);
    let Ok(entries) = fs::read_dir(task_path) else {
        return false;
    };

    entries.filter_map(Result::ok).any(|entry| {
        let file_name = entry.file_name().to_string_lossy().to_string();
        file_name
            .strip_prefix('v')
            .map(|suffix| !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()))
            .unwrap_or(false)
            && entry.path().join("checklist.md").is_file()
    })
}

fn commit_and_push_harness_changes(workspace_root: &Path) -> Result<String, String> {
    let repo_root = resolve_git_root(workspace_root)?
        .ok_or_else(|| "No git repository found for workspace sync.".to_string())?;
    let selected_paths = filter_task_locks_without_versioned_checklist(
        &repo_root,
        harness_status_paths_for_cleanup(&workspace_status_lines(&repo_root)?),
    );
    sync_operational_state_paths_to_main(
        workspace_root,
        &repo_root,
        &selected_paths,
        "harness cleanup",
    )
}

fn workspace_has_dirty_changes(repo_root: &Path) -> Result<bool, String> {
    Ok(!workspace_status_lines(repo_root)?.is_empty())
}

fn workspace_status_lines(repo_root: &Path) -> Result<Vec<String>, String> {
    let output = run_git(
        repo_root,
        ["status", "--porcelain=v1", "--untracked-files=all"],
    )?;
    Ok(output
        .lines()
        .filter(|line| !line.is_empty())
        .filter(|line| match status_line_path(line) {
            Some(path) => !path.starts_with("repos/"),
            None => true,
        })
        .map(|line| line.to_string())
        .collect())
}

fn status_line_path(line: &str) -> Option<String> {
    if line.len() < 4 {
        return None;
    }
    Some(
        line[3..]
            .trim()
            .split(" -> ")
            .last()
            .unwrap_or("")
            .trim_end_matches('/')
            .to_string(),
    )
    .filter(|path| !path.is_empty())
}

fn is_harness_path(rel: &str) -> bool {
    is_operational_state_path(rel)
}

fn is_operational_state_path(rel: &str) -> bool {
    rel == "README.md"
        || is_epic_state_path(rel)
        || is_task_lock_path(rel)
        || is_versioned_task_state_path(rel)
}

fn is_epic_state_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() == 3
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && matches!(parts[2], "INDEX.md" | "epic.md")
}

fn is_task_lock_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() == 4
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && parts[2].starts_with('T')
        && parts[3] == ".lock"
}

fn is_versioned_task_state_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() == 5
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && parts[2].starts_with('T')
        && parts[3]
            .strip_prefix('v')
            .map(|suffix| !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()))
            .unwrap_or(false)
        && matches!(
            parts[4],
            "checklist.md" | "plan.md" | "trace.md" | "kanban.md"
        )
}

fn git_add_paths(repo_root: &Path, paths: &[String]) -> Result<(), String> {
    let (existing_paths, missing_paths): (Vec<String>, Vec<String>) = paths
        .iter()
        .cloned()
        .partition(|path| repo_root.join(path).exists());

    if !existing_paths.is_empty() {
        let mut args = vec!["add".to_string(), "-A".to_string(), "--".to_string()];
        args.extend(existing_paths);
        run_git_command_dynamic(repo_root, &args)?;
    }

    if !missing_paths.is_empty() {
        // Missing paths from `git status --porcelain` represent tracked deletes
        // or already-staged deletes. `git add -- <missing-file>` can fail with
        // "pathspec ... did not match any files", so stage/keep the deletion via
        // `git rm --cached --ignore-unmatch` instead. This also treats stale
        // removed hook sentinel files as non-fatal during native Pi git sync.
        let mut args = vec![
            "rm".to_string(),
            "--cached".to_string(),
            "--ignore-unmatch".to_string(),
            "--".to_string(),
        ];
        args.extend(missing_paths);
        run_git_command_dynamic(repo_root, &args)?;
    }

    Ok(())
}

fn has_staged_changes(repo_root: &Path) -> Result<bool, String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo_root)
        .args(["diff", "--cached", "--quiet"])
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;
    Ok(!output.status.success())
}

fn unpushed_commit_count(repo_root: &Path) -> Result<u32, String> {
    Ok(
        run_git(repo_root, ["rev-list", "--count", "origin/main..HEAD"])?
            .trim()
            .parse::<u32>()
            .unwrap_or(0),
    )
}

fn push_with_rebase_retry(repo_root: &Path) -> Result<(), String> {
    let mut last_err = None;
    for attempt in 1..=3 {
        match run_git_command(repo_root, ["push", "origin", "main"]) {
            Ok(()) => return Ok(()),
            Err(err) => last_err = Some(err),
        }
        if attempt == 3 {
            break;
        }
        let _ = run_git_command(repo_root, ["fetch", "origin", "main", "--quiet"]);
        match run_git_command(repo_root, ["pull", "--rebase", "origin", "main"]) {
            Ok(()) => {}
            Err(_) => {
                let _ = run_git_command(repo_root, ["rebase", "--abort"]);
                break;
            }
        }
    }
    Err(last_err.unwrap_or_else(|| format!("Git push failed in {}", repo_root.display())))
}

/// Thread pool for parallel repo scanning. Created once, reused across all scans.
/// 8 threads: benchmarked as the sweet spot for 30 repos — beyond 8 the gain
/// plateaus because OS process-spawn overhead becomes the bottleneck.
fn git_scan_pool() -> Result<&'static rayon::ThreadPool, String> {
    static POOL: OnceLock<Result<rayon::ThreadPool, String>> = OnceLock::new();
    POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(8)
            .build()
            .map_err(|err| format!("Failed to build git scan thread pool: {err}"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

fn list_all_git_changes_from_root(workspace_root: &Path) -> Result<Vec<GitRepoStatus>, String> {
    let canonical_workspace_root = workspace_root
        .canonicalize()
        .unwrap_or_else(|_| workspace_root.to_path_buf());

    let candidates = discover_git_repo_candidates(&canonical_workspace_root)?;

    // Scan all repos in parallel — each call spawns git subprocesses, so cap via the shared pool.
    let mut statuses: Vec<GitRepoStatus> = git_scan_pool()?.install(|| {
        candidates
            .par_iter()
            .filter_map(|candidate| collect_non_empty_repo_status(candidate).ok()?)
            .collect()
    });

    statuses.sort_by_key(repo_sort_key);
    Ok(statuses)
}

fn discover_git_repo_candidates(workspace_root: &Path) -> Result<Vec<GitRepoCandidate>, String> {
    let mut candidates = Vec::new();
    let mut seen_roots = HashSet::new();

    if let Some(workspace_repo_root) = resolve_git_root(workspace_root)? {
        push_candidate(
            &mut candidates,
            &mut seen_roots,
            GitRepoCandidate {
                repo_root: workspace_repo_root,
                display_name: workspace_root
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_else(|| "workspace".to_string()),
                root_kind: GitRootKind::HarnessControl,
                repo_name: workspace_root
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string()),
                worktree_name: None,
                display_prefix: None,
            },
        );
    }

    let repos_dir = workspace_root.join("repos");
    if !repos_dir.is_dir() {
        return Ok(candidates);
    }

    for entry in read_sorted_dirs(&repos_dir)? {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name == "_worktrees" {
            discover_worktree_candidates(&path, &mut candidates, &mut seen_roots)?;
            continue;
        }
        if name.starts_with('_') {
            discover_direct_repo_candidate(
                &path,
                &name,
                GitRootKind::ExternalLocal,
                &mut candidates,
                &mut seen_roots,
            )?;
            continue;
        }
        discover_direct_repo_candidate(
            &path,
            &name,
            GitRootKind::CanonicalClone,
            &mut candidates,
            &mut seen_roots,
        )?;
    }

    Ok(candidates)
}

fn discover_direct_repo_candidate(
    path: &Path,
    name: &str,
    root_kind: GitRootKind,
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
) -> Result<(), String> {
    let Some(repo_root) = resolve_git_root(path)? else {
        return Ok(());
    };
    if repo_root != path.canonicalize().unwrap_or_else(|_| path.to_path_buf()) {
        return Ok(());
    }
    push_candidate(
        candidates,
        seen_roots,
        GitRepoCandidate {
            repo_root,
            display_name: name.to_string(),
            root_kind,
            repo_name: Some(name.to_string()),
            worktree_name: None,
            display_prefix: Some(name.to_string()),
        },
    );
    Ok(())
}

fn discover_worktree_candidates(
    worktrees_root: &Path,
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
) -> Result<(), String> {
    if !worktrees_root.is_dir() {
        return Ok(());
    }

    for repo_entry in read_sorted_dirs(worktrees_root)? {
        let repo_name = repo_entry.file_name().to_string_lossy().to_string();
        for worktree_entry in read_sorted_dirs(&repo_entry.path())? {
            let worktree_path = worktree_entry.path();
            let worktree_name = worktree_entry.file_name().to_string_lossy().to_string();
            let Some(repo_root) = resolve_git_root(&worktree_path)? else {
                continue;
            };
            if repo_root != worktree_path.canonicalize().unwrap_or(worktree_path) {
                continue;
            }
            push_candidate(
                candidates,
                seen_roots,
                GitRepoCandidate {
                    repo_root,
                    display_name: format!("{repo_name} / {worktree_name}"),
                    root_kind: GitRootKind::FeatureWorktree,
                    repo_name: Some(repo_name.clone()),
                    worktree_name: Some(worktree_name.clone()),
                    display_prefix: Some(format!("{repo_name}/{worktree_name}")),
                },
            );
        }
    }

    Ok(())
}

fn push_candidate(
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
    candidate: GitRepoCandidate,
) {
    let canonical = candidate
        .repo_root
        .canonicalize()
        .unwrap_or_else(|_| candidate.repo_root.clone());
    if seen_roots.insert(canonical) {
        candidates.push(candidate);
    }
}

fn read_sorted_dirs(path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let mut entries = fs::read_dir(path)
        .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?;
    entries.retain(|entry| entry.path().is_dir());
    entries.sort_by_key(|entry| entry.file_name());
    Ok(entries)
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
    let mut working_dir = if path.is_dir() {
        path.to_path_buf()
    } else {
        path.parent().unwrap_or(path).to_path_buf()
    };

    while !working_dir.exists() {
        let Some(parent) = working_dir.parent() else {
            return Ok(None);
        };
        working_dir = parent.to_path_buf();
    }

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

fn build_repo_status(candidate: &GitRepoCandidate) -> Result<GitRepoStatus, String> {
    let branch = current_branch(&candidate.repo_root)?;
    let upstream = current_upstream(&candidate.repo_root);
    let (ahead_by, behind_by) = match upstream.as_deref() {
        Some(_) => upstream_ahead_behind(&candidate.repo_root).unwrap_or((None, None)),
        None => (None, None),
    };

    let files = collect_git_changes(&candidate.repo_root, candidate.display_prefix.as_deref())?;

    Ok(GitRepoStatus {
        repo_root: candidate.repo_root.display().to_string(),
        display_name: candidate.display_name.clone(),
        root_kind: candidate.root_kind.as_str().to_string(),
        root_kind_label: candidate.root_kind.label().to_string(),
        repo_name: candidate.repo_name.clone(),
        worktree_name: candidate.worktree_name.clone(),
        branch,
        upstream,
        ahead_by,
        behind_by,
        files,
    })
}

fn collect_non_empty_repo_status(
    candidate: &GitRepoCandidate,
) -> Result<Option<GitRepoStatus>, String> {
    let status = build_repo_status(candidate)?;
    if status.files.is_empty() {
        return Ok(None);
    }
    Ok(Some(status))
}

fn current_upstream(repo_root: &Path) -> Option<String> {
    run_git(
        repo_root,
        ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()
    .map(|value| value.trim().to_string())
    .filter(|value| !value.is_empty())
}

fn upstream_ahead_behind(repo_root: &Path) -> Result<(Option<u32>, Option<u32>), String> {
    let output = run_git(
        repo_root,
        ["rev-list", "--left-right", "--count", "HEAD...@{u}"],
    )?;
    let mut parts = output.split_whitespace();
    let ahead = parts.next().and_then(|value| value.parse::<u32>().ok());
    let behind = parts.next().and_then(|value| value.parse::<u32>().ok());
    Ok((ahead, behind))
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

    git_command_result(repo_root, output)
}

fn run_git_command_dynamic(repo_root: &Path, args: &[String]) -> Result<(), String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo_root)
        .args(args)
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;

    git_command_result(repo_root, output)
}

fn git_command_result(repo_root: &Path, output: std::process::Output) -> Result<(), String> {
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

    #[test]
    fn test_status_line_path_handles_renames() {
        assert_eq!(
            status_line_path("R  old.rs -> new.rs"),
            Some("new.rs".to_string())
        );
        assert_eq!(
            status_line_path(" M src/main.rs"),
            Some("src/main.rs".to_string())
        );
        assert_eq!(status_line_path(" M"), None);
    }

    #[test]
    fn test_is_harness_path_classification() {
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T111-task/v3/checklist.md"
        ));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T111-task/v3/trace.md"
        ));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T111-task/v3/kanban.md"
        ));
        assert!(is_harness_path("epics/E0007-repohub-gui/T111-task/.lock"));
        assert!(is_harness_path("epics/E0007-repohub-gui/INDEX.md"));
        assert!(is_harness_path("epics/E0007-repohub-gui/epic.md"));
        assert!(is_harness_path("README.md"));
        assert!(!is_harness_path(".claude/commands/rh-task.md"));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T111-task/v3/plan.md"
        ));
        assert!(!is_harness_path(
            "epics/E0007-repohub-gui/T111-task/content/spec.md"
        ));
        assert!(!is_harness_path("repohub-gui/src/App.tsx"));
        assert!(!is_harness_path("repos/km-payment/src/index.ts"));
    }

    #[test]
    fn test_eligible_status_paths_for_sync_requires_pending_paths() {
        let status = vec![" M README.md".to_string()];
        let pending = HashSet::new();

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert!(selected.is_empty());
    }

    #[test]
    fn test_eligible_status_paths_for_sync_selects_harness_only() {
        let status = vec![
            " M README.md".to_string(),
            " M repohub-gui/src/App.tsx".to_string(),
        ];
        let pending = HashSet::from([
            "README.md".to_string(),
            "repohub-gui/src/App.tsx".to_string(),
        ]);

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert_eq!(selected, vec!["README.md".to_string()]);
    }

    #[test]
    fn test_eligible_status_paths_for_sync_keeps_source_paths_pending() {
        let status = vec![
            " M README.md".to_string(),
            " M repohub-gui/src/App.tsx".to_string(),
            " M repohub-gui/src/main.tsx".to_string(),
        ];
        let pending = HashSet::from([
            "README.md".to_string(),
            "repohub-gui/src/App.tsx".to_string(),
        ]);

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert_eq!(selected, vec!["README.md".to_string()]);
    }

    #[test]
    fn test_harness_status_paths_for_cleanup_selects_dirty_harness_paths_without_pending_gate() {
        let status = vec![
            " M README.md".to_string(),
            " M epics/E0007-repohub-gui/T122-task/v1/trace.md".to_string(),
            " M repohub-gui/src/App.tsx".to_string(),
            " M repos/km-payment/src/index.ts".to_string(),
        ];

        let selected = harness_status_paths_for_cleanup(&status);

        assert_eq!(
            selected,
            vec![
                "README.md".to_string(),
                "epics/E0007-repohub-gui/T122-task/v1/trace.md".to_string()
            ]
        );
    }

    #[test]
    fn test_harness_status_paths_for_cleanup_handles_renamed_harness_targets() {
        let status = vec![
            "R  old.md -> epics/E0007-repohub-gui/T122-task/v1/trace.md".to_string(),
            "R  old-plan.md -> epics/E0007-repohub-gui/T122-task/v1/plan.md".to_string(),
            "R  old.ts -> repohub-gui/src/App.tsx".to_string(),
        ];

        let selected = harness_status_paths_for_cleanup(&status);

        assert_eq!(
            selected,
            vec![
                "epics/E0007-repohub-gui/T122-task/v1/trace.md".to_string(),
                "epics/E0007-repohub-gui/T122-task/v1/plan.md".to_string(),
            ]
        );
    }

    #[test]
    fn test_filter_task_locks_without_versioned_checklist_skips_lock_only_task() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T135-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join(".lock"), "{}\n").unwrap();

        let selected = filter_task_locks_without_versioned_checklist(
            workspace.path(),
            vec![
                "epics/E0007-repohub-gui/T135-task/.lock".to_string(),
                "README.md".to_string(),
            ],
        );

        assert_eq!(selected, vec!["README.md".to_string()]);
    }

    #[test]
    fn test_filter_task_locks_without_versioned_checklist_allows_lock_with_checklist() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T135-task");
        fs::create_dir_all(task_dir.join("v1")).unwrap();
        fs::write(task_dir.join(".lock"), "{}\n").unwrap();
        fs::write(
            task_dir.join("v1/checklist.md"),
            "## Status: 🟡 In progress\n",
        )
        .unwrap();

        let selected = filter_task_locks_without_versioned_checklist(
            workspace.path(),
            vec!["epics/E0007-repohub-gui/T135-task/.lock".to_string()],
        );

        assert_eq!(
            selected,
            vec!["epics/E0007-repohub-gui/T135-task/.lock".to_string()]
        );
    }

    #[test]
    fn test_resolve_git_root_accepts_missing_parent_chain_inside_repo() {
        let workspace = init_workspace(false);
        let deleted_path = workspace
            .path()
            .join("epics/E0010/content/example-pipelines/deleted.yaml");

        let repo_root = resolve_git_root(&deleted_path).unwrap().unwrap();

        assert_eq!(repo_root, workspace.path().canonicalize().unwrap());
    }

    #[test]
    fn test_pending_repo_relative_paths_excludes_repos_and_keeps_missing_paths() {
        let workspace_root = Path::new("/ws");
        let repo_root = Path::new("/ws");
        let pending = vec![
            "/ws/README.md".to_string(),
            "/ws/tmp/deleted.md".to_string(),
            "/ws/repos/km-payment/src/index.ts".to_string(),
        ];

        let rels = pending_repo_relative_paths(workspace_root, repo_root, &pending);

        assert!(rels.contains("README.md"));
        assert!(rels.contains("tmp/deleted.md"));
        assert!(!rels.contains("repos/km-payment/src/index.ts"));
    }

    #[test]
    fn test_git_add_paths_handles_missing_deleted_files() {
        let workspace = init_workspace(false);
        fs::write(workspace.path().join("remove-me.md"), "tracked\n").unwrap();
        git_commit_all(workspace.path(), "add remove-me");
        fs::remove_file(workspace.path().join("remove-me.md")).unwrap();

        git_add_paths(workspace.path(), &["remove-me.md".to_string()]).unwrap();

        let staged = run_git(workspace.path(), ["diff", "--cached", "--name-status"]).unwrap();
        assert!(staged.contains("D\tremove-me.md"));
    }

    #[test]
    fn test_direct_main_sync_uses_primary_checkout_when_on_main() {
        let workspace = init_workspace(false);
        let task_dir = workspace
            .path()
            .join("epics/E0007-repohub-gui/T153-task/v1");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        git_commit_all(workspace.path(), "add trace fixture");
        let _remote = attach_bare_origin(workspace.path());

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T153-task/v1/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(
            message.contains("Pushed 1 operational state commit from primary checkout"),
            "unexpected sync message: {message}"
        );
        assert!(workspace_status_lines(workspace.path()).unwrap().is_empty());
        assert_eq!(
            fs::read_to_string(task_dir.join("trace.md")).unwrap(),
            "new trace\n"
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_direct_main_sync_from_primary_preserves_dirty_non_operational_paths() {
        let workspace = init_workspace(false);
        let task_dir = workspace
            .path()
            .join("epics/E0007-repohub-gui/T153-task/v1");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        let source_dir = workspace.path().join("repohub-gui/src");
        fs::create_dir_all(&source_dir).unwrap();
        fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
        git_commit_all(workspace.path(), "add mixed fixtures");
        let _remote = attach_bare_origin(workspace.path());

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
        fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T153-task/v1/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(message.contains("Pushed 1 operational state commit from primary checkout"));
        let status = workspace_status_lines(workspace.path()).unwrap();
        assert!(!status.iter().any(|line| line.ends_with("trace.md")));
        assert!(status.iter().any(|line| line.ends_with("App.tsx")));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        let trace_on_main = run_git(
            workspace.path(),
            [
                "show",
                "origin/main:epics/E0007-repohub-gui/T153-task/v1/trace.md",
            ],
        )
        .unwrap();
        let source_on_main = run_git(
            workspace.path(),
            ["show", "origin/main:repohub-gui/src/App.tsx"],
        )
        .unwrap();
        assert_eq!(trace_on_main, "new trace\n");
        assert_eq!(source_on_main, "old source\n");
    }

    #[test]
    fn test_primary_main_alignment_preserves_dirty_non_operational_paths() {
        let workspace = init_workspace(false);
        let task_dir = workspace
            .path()
            .join("epics/E0007-repohub-gui/T154-task/v1");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        let source_dir = workspace.path().join("repohub-gui/src");
        fs::create_dir_all(&source_dir).unwrap();
        fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
        git_commit_all(workspace.path(), "add alignment fixtures");
        let remote = attach_bare_origin(workspace.path());

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(
            peer.join("epics/E0007-repohub-gui/T154-task/v1/trace.md"),
            "remote trace\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote operational sync");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T154-task/v1/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(message.contains("Primary checkout fast-forwarded to origin/main"));
        assert!(message.contains("Operational state already matches main"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
        let status = workspace_status_lines(workspace.path()).unwrap();
        assert!(!status.iter().any(|line| line.ends_with("trace.md")));
        assert!(status.iter().any(|line| line.ends_with("App.tsx")));
        assert_eq!(
            fs::read_to_string(task_dir.join("trace.md")).unwrap(),
            "remote trace\n"
        );
        assert_eq!(
            fs::read_to_string(source_dir.join("App.tsx")).unwrap(),
            "new source\n"
        );
    }

    #[test]
    fn test_primary_main_alignment_materializes_upstream_added_files() {
        let workspace = init_workspace(false);
        let task_dir = workspace
            .path()
            .join("epics/E0007-repohub-gui/T309-task/v1");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        git_commit_all(workspace.path(), "add alignment fixtures");
        let remote = attach_bare_origin(workspace.path());

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::create_dir_all(peer.join("epics/E0007-repohub-gui/content")).unwrap();
        fs::write(
            peer.join("epics/E0007-repohub-gui/content/upstream-added.md"),
            "upstream content\n",
        )
        .unwrap();
        git_commit_all(&peer, "add upstream file");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T309-task/v1/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(message.contains("Primary checkout fast-forwarded to origin/main"));
        assert!(workspace
            .path()
            .join("epics/E0007-repohub-gui/content/upstream-added.md")
            .exists());
        let status = workspace_status_lines(workspace.path()).unwrap();
        assert!(
            !status
                .iter()
                .any(|line| line.ends_with("content/upstream-added.md")),
            "upstream-added file should be materialized cleanly, status: {status:?}"
        );
        assert_eq!(
            fs::read_to_string(task_dir.join("trace.md")).unwrap(),
            "new trace\n"
        );
        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_primary_main_alignment_refuses_unsafe_fast_forward_without_moving_head() {
        let workspace = init_workspace(false);
        let task_dir = workspace
            .path()
            .join("epics/E0007-repohub-gui/T309-task/v1");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        git_commit_all(workspace.path(), "add alignment fixtures");
        let remote = attach_bare_origin(workspace.path());
        let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("operator-notes.md"), "remote notes\n").unwrap();
        git_commit_all(&peer, "add remote notes");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
        fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();

        let err = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T309-task/v1/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap_err();

        assert!(err.contains("could not fast-forward to origin/main"));
        assert!(err.contains("harness sync skipped"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            original_head
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("operator-notes.md")).unwrap(),
            "local notes\n"
        );
    }

    #[test]
    fn test_feature_branch_sync_skips_hidden_worktree_push() {
        let workspace = init_workspace(false);
        let task_dir = workspace
            .path()
            .join("epics/E0007-repohub-gui/T150-task/v1");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        let source_dir = workspace.path().join("repohub-gui/src");
        fs::create_dir_all(&source_dir).unwrap();
        fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
        git_commit_all(workspace.path(), "add sync fixtures");
        let _remote = attach_bare_origin(workspace.path());

        git_ok(workspace.path(), &["checkout", "-b", "feature/t150"]);
        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
        fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

        let message = commit_and_push_workspace(
            workspace.path(),
            &[
                "epics/E0007-repohub-gui/T150-task/v1/trace.md".to_string(),
                "repohub-gui/src/App.tsx".to_string(),
            ],
        )
        .unwrap();

        assert!(
            message.contains("operational state sync skipped"),
            "unexpected sync message: {message}"
        );
        assert!(message.contains("hidden worktree"));
        assert_eq!(
            current_branch(workspace.path()).unwrap(),
            Some("feature/t150".to_string())
        );

        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        let trace_on_main = run_git(
            workspace.path(),
            [
                "show",
                "origin/main:epics/E0007-repohub-gui/T150-task/v1/trace.md",
            ],
        )
        .unwrap();
        let source_on_main = run_git(
            workspace.path(),
            ["show", "origin/main:repohub-gui/src/App.tsx"],
        )
        .unwrap();

        assert_eq!(trace_on_main, "old trace\n");
        assert_eq!(source_on_main, "old source\n");
        let active_status = workspace_status_lines(workspace.path()).unwrap();
        assert!(active_status.iter().any(|line| line.ends_with("trace.md")));
        assert!(active_status.iter().any(|line| line.ends_with("App.tsx")));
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
        assert_eq!(statuses[0].display_name, "km-payment");
        assert_eq!(statuses[0].root_kind, "canonical-clone");
        assert_eq!(statuses[0].root_kind_label, "Canonical clone");
        assert_eq!(statuses[0].repo_name.as_deref(), Some("km-payment"));
        assert_eq!(statuses[0].worktree_name, None);
        assert_eq!(statuses[0].upstream, None);
        assert_eq!(statuses[0].ahead_by, None);
        assert_eq!(statuses[0].behind_by, None);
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
        assert_eq!(statuses[0].root_kind, "harness-control");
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
    fn test_list_all_git_changes_from_root_includes_feature_worktree_roots() {
        let workspace = init_workspace(true);
        let worktree_path = init_feature_worktree_repo(workspace.path(), "repohub-gui", "t152");
        fs::write(
            worktree_path.join("src/App.tsx"),
            "export const dirty = true;\n",
        )
        .unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].repo_root, canonical_display(&worktree_path));
        assert_eq!(statuses[0].display_name, "repohub-gui / t152");
        assert_eq!(statuses[0].root_kind, "feature-worktree");
        assert_eq!(statuses[0].root_kind_label, "Feature worktree");
        assert_eq!(statuses[0].repo_name.as_deref(), Some("repohub-gui"));
        assert_eq!(statuses[0].worktree_name.as_deref(), Some("t152"));
        assert_eq!(
            statuses[0].files[0].repo_relative_path,
            "repohub-gui/t152/src/App.tsx"
        );
    }

    #[test]
    fn test_list_all_git_changes_from_root_ignores_non_git_repos_dirs() {
        let workspace = init_workspace(true);
        fs::create_dir_all(workspace.path().join("repos/not-a-repo/src")).unwrap();
        fs::write(
            workspace.path().join("repos/not-a-repo/src/main.ts"),
            "dirty\n",
        )
        .unwrap();
        fs::create_dir_all(
            workspace
                .path()
                .join("repos/_worktrees/repohub-gui/not-a-repo/src"),
        )
        .unwrap();
        fs::write(
            workspace
                .path()
                .join("repos/_worktrees/repohub-gui/not-a-repo/src/main.ts"),
            "dirty\n",
        )
        .unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert!(statuses.is_empty());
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
        init_repo_with_src(&repo_path, "src/main.ts", "console.log('clean');\n")
    }

    fn init_feature_worktree_repo(workspace_root: &Path, repo: &str, worktree: &str) -> PathBuf {
        let repo_path = workspace_root
            .join("repos")
            .join("_worktrees")
            .join(repo)
            .join(worktree);
        init_repo_with_src(&repo_path, "src/App.tsx", "export const clean = true;\n")
    }

    fn init_repo_with_src(repo_path: &Path, file: &str, content: &str) -> PathBuf {
        fs::create_dir_all(repo_path.join("src")).unwrap();
        fs::write(repo_path.join(file), content).unwrap();
        init_git_repo(repo_path);
        git_commit_all(repo_path, "init nested repo");
        repo_path.to_path_buf()
    }

    fn attach_bare_origin(workspace_root: &Path) -> TempDir {
        let remote = tempfile::tempdir().unwrap();
        git_ok(remote.path(), &["init", "--bare"]);
        git_ok(
            workspace_root,
            &["remote", "add", "origin", remote.path().to_str().unwrap()],
        );
        git_ok(workspace_root, &["push", "-u", "origin", "HEAD:main"]);
        remote
    }

    fn clone_peer(remote_path: &Path, peer_path: &Path) {
        let clone_output = Command::new("git")
            .args([
                "clone",
                "--branch",
                "main",
                remote_path.to_str().unwrap(),
                peer_path.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(
            clone_output.status.success(),
            "git clone failed: {}",
            String::from_utf8_lossy(&clone_output.stderr)
        );
        git_ok(peer_path, &["config", "user.email", "test@example.com"]);
        git_ok(peer_path, &["config", "user.name", "RepoHub Tests"]);
    }

    fn init_git_repo(path: &Path) {
        git_ok(path, &["init", "--initial-branch", "main"]);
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
