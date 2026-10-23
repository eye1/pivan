//! Git synchronization use cases. Native composition holds the sync mutex and
//! workspace admission lease across the complete call. Ports expose fresh
//! observations and fixed effects; returned facts are never durable permission.
//! Failures preserve the historical partial effects, not an atomic transaction.
use super::{evaluate_divergence, evaluate_pull};
use pivan_domain::git_sync::{
    epic_index_conflict_slug, epic_status_path_slug, is_operational_state_path, local_ahead_path,
    DivergenceDecision, LocalAheadPath, PullStage, RepositoryFacts as WorkspaceSyncState,
};
use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};

#[cfg(test)]
mod tests;

pub struct RebaseContinuation {
    pub success: bool,
    pub output: String,
}

pub trait WorkspacePaths {
    fn resolve_git_root(&self, root: &Path) -> Result<Option<PathBuf>, String>;
    fn pending_repo_relative_paths(
        &self,
        workspace: &Path,
        root: &Path,
        paths: &[String],
    ) -> HashSet<String>;
    fn filter_task_locks_without_root_checklist(
        &self,
        root: &Path,
        paths: Vec<String>,
    ) -> Vec<String>;
}

pub trait GitMutation {
    fn workspace_sync_state(&self, root: &Path) -> Result<WorkspaceSyncState, String>;
    fn workspace_status_lines(&self, root: &Path) -> Result<Vec<String>, String>;
    fn current_branch(&self, root: &Path) -> Result<Option<String>, String>;
    fn remote_changed_paths_since_head(&self, root: &Path) -> Result<HashSet<String>, String>;
    fn epic_status_dirty_diff_is_status_only(
        &self,
        root: &Path,
        path: &str,
    ) -> Result<bool, String>;
    fn epic_status_commit_diff_is_status_only(
        &self,
        root: &Path,
        path: &str,
    ) -> Result<bool, String>;
    fn checkout_head(&self, root: &Path, paths: &[String]) -> Result<(), String>;
    fn checkout_ours(&self, root: &Path, paths: &[String]) -> Result<(), String>;
    fn git_add_paths(&self, root: &Path, paths: &[String]) -> Result<(), String>;
    fn has_staged_changes(&self, root: &Path) -> Result<bool, String>;
    fn unpushed_commit_count(&self, root: &Path) -> Result<u32, String>;
    fn sync_commit_message(&self, root: &Path, reason: &str) -> String;
    fn is_rebase_in_progress(&self, root: &Path) -> Result<bool, String>;
    fn unmerged_paths(&self, root: &Path) -> Result<Vec<String>, String>;
    fn fetch_main(&self, root: &Path) -> Result<(), String>;
    fn fast_forward_main(&self, root: &Path) -> Result<(), String>;
    fn push_main(&self, root: &Path) -> Result<(), String>;
    fn pull_rebase_main(&self, root: &Path) -> Result<(), String>;
    fn abort_rebase(&self, root: &Path) -> Result<(), String>;
    fn skip_rebase(&self, root: &Path) -> Result<(), String>;
    fn commit_index(&self, root: &Path, message: &str) -> Result<(), String>;
    fn head_revision(&self, root: &Path) -> Result<String, String>;
    fn main_revision(&self, root: &Path) -> Result<String, String>;
    fn local_ahead_paths(&self, root: &Path) -> Result<String, String>;
    fn local_ahead_details(&self, root: &Path) -> Result<Vec<AheadCommit>, String>;
    fn continue_rebase(&self, root: &Path) -> Result<RebaseContinuation, String>;
}

pub trait SummaryWorkspace {
    fn epics_with_tasks(&self, root: &Path) -> Result<Vec<String>, String>;
    fn first_task_id_for_epic(&self, root: &Path, epic: &str) -> Result<String, String>;
    fn task_ids_for_epic(&self, root: &Path, epic: &str) -> Result<Vec<String>, String>;
    fn run_sync_progress(&self, root: &Path, epic: &str, task: &str) -> Result<(), String>;
    fn epic_status_conflict_slug(&self, root: &Path, path: &str) -> Result<Option<String>, String>;
    fn path_exists(&self, root: &Path, path: &str) -> bool;
    fn ensure_generated_summary_paths_marker_free(
        &self,
        root: &Path,
        paths: &[String],
    ) -> Result<(), String>;
}

/// The statically wired native adapter implements these three focused roles.
/// Only orchestration needing all three uses this bundle; helpers name their
/// required existing roles. Narrower bounds do not imply read-only authority.
/// This bound conveys no admission authority; callers retain their outer lease.
pub trait SyncEffects: GitMutation + SummaryWorkspace + WorkspacePaths {}
impl<T: GitMutation + SummaryWorkspace + WorkspacePaths> SyncEffects for T {}

#[derive(Clone, Debug, Default)]
pub struct GeneratedConflictResolution {
    resolved_paths: BTreeSet<String>,
    actions: Vec<String>,
    commands: Vec<String>,
    validation: Vec<String>,
}

impl GeneratedConflictResolution {
    fn merge(&mut self, other: GeneratedConflictResolution) {
        self.resolved_paths.extend(other.resolved_paths);
        self.actions.extend(other.actions);
        self.commands.extend(other.commands);
        self.validation.extend(other.validation);
    }

    pub fn summary(&self) -> String {
        let paths = self
            .resolved_paths
            .iter()
            .cloned()
            .collect::<Vec<_>>()
            .join(", ");
        let validation = if self.validation.is_empty() {
            "validation: regenerated paths staged and rebase continued".to_string()
        } else {
            format!("validation: {}", self.validation.join("; "))
        };
        let commands = if self.commands.is_empty() {
            "commands: none recorded".to_string()
        } else {
            format!("commands: {}", self.commands.join("; "))
        };
        let actions = if self.actions.is_empty() {
            "actions: regenerated generated summaries".to_string()
        } else {
            format!("actions: {}", self.actions.join("; "))
        };
        format!(
            "Auto-resolved generated summary conflicts ({paths}). {actions}. {commands}. {validation}."
        )
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct AheadPath {
    pub path: String,
    /// Canonical path-derived observation from the native adapter, never a subject guess.
    pub owner: Option<String>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct AheadCommit {
    pub revision: String,
    pub subject: String,
    pub paths: Vec<AheadPath>,
}

/// Diagnostic-only, escaped and bounded; never used to admit a Git mutation.
pub fn ahead_blocker_context(effects: &impl GitMutation, root: &Path) -> String {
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

fn escaped_context(text: &str, limit: usize) -> String {
    let mut result = String::new();
    for character in text.chars().take(limit) {
        result.extend(character.escape_debug());
    }
    if text.chars().count() > limit {
        result.push('…');
    }
    format!("\"{result}\"")
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct LocalAheadClassification {
    pub count: u32,
    pub paths: Vec<String>,
    pub unsafe_paths: Vec<String>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct GeneratedConflictPlan {
    pub safe_paths: Vec<String>,
    pub unsafe_paths: Vec<String>,
    pub full_epic_regen: BTreeSet<String>,
    pub single_epic_regen: BTreeSet<String>,
    pub readme_conflicted: bool,
}

pub fn sync_pull_rebase(
    effects: &impl SyncEffects,
    workspace_root: &Path,
) -> Result<String, String> {
    let repo_root = effects
        .resolve_git_root(workspace_root)?
        .ok_or_else(|| "No git repository found for workspace sync.".to_string())?;

    effects.fetch_main(&repo_root)?;
    let state = effects.workspace_sync_state(&repo_root)?;
    let stage = evaluate_pull(&state);
    if stage == PullStage::UpToDate {
        return Ok("Workspace already up to date.".to_string());
    }

    if stage == PullStage::StopNonMain {
        return Ok(format_sync_pull_hard_stop(
            "native pull skipped because the harness checkout is not on `main`",
            &state,
            &effects.workspace_status_lines(&repo_root)?,
            "Switch the harness checkout back to `main`, then retry sync.",
            None,
        ));
    }

    let dirty_status = effects.workspace_status_lines(&repo_root)?;
    if stage == PullStage::InspectLocalAhead {
        let local_ahead = classify_local_ahead_commits(effects, &repo_root)?;
        if evaluate_divergence(&local_ahead.unsafe_paths) == DivergenceDecision::StopUnsafeAhead {
            return Ok(format_sync_pull_hard_stop(
                &format!(
                    "native pull skipped because local-ahead commit(s) touch non-operational or ambiguous path(s): {}. {}",
                    local_ahead.unsafe_paths.iter().take(10).map(|p| escaped_context(p, 180)).collect::<Vec<_>>().join(", "),
                    ahead_blocker_context(effects, &repo_root)
                ),
                &state,
                &dirty_status,
                "Review the blocking history and use the explicit feature-worktree/PR recovery recipe; Pivan only auto-rebases operational harness state commits.",
                None,
            ));
        }

        return match push_with_rebase_retry(effects, &repo_root) {
            Ok(resolution) => {
                let suffix = resolution
                    .map(|report| format!(" {}", report.summary()))
                    .unwrap_or_default();
                Ok(format!(
                    "Workspace branch divergence auto-resolved: rebased and pushed {} operational-only local commit(s) while applying {} remote commit(s).{}",
                    state.ahead, state.behind, suffix
                ))
            }
            Err(err) => Ok(format_sync_pull_hard_stop(
                "native pull could not auto-resolve operational-only branch divergence",
                &state,
                &dirty_status,
                "Review the git state, resolve any unsafe conflicts or transient Git/network issue, then retry sync.",
                Some(&err),
            )),
        };
    }

    let was_dirty = !dirty_status.is_empty();
    match effects.fast_forward_main(&repo_root) {
        Ok(()) if was_dirty => Ok(format!(
            "Pulled {} remote commit(s) and preserved local dirty file(s).",
            state.behind
        )),
        Ok(()) => Ok(format!("Pulled {} remote commit(s).", state.behind)),
        Err(err) => {
            match resolve_dirty_generated_summary_fast_forward(effects, &repo_root, &dirty_status) {
                Ok(Some(resolution)) => Ok(format!(
                    "Pulled {} remote commit(s). {}",
                    state.behind,
                    resolution.summary()
                )),
                Ok(None) => Ok(format_sync_pull_hard_stop(
                    "native pull stopped because local dirty files could be overwritten",
                    &state,
                    &dirty_status,
                    "Review, commit, or move the listed local file(s), then retry sync.",
                    Some(&err),
                )),
                Err(resolve_err) => Ok(format_sync_pull_hard_stop(
                    "native pull stopped while trying to auto-resolve generated summaries",
                    &state,
                    &dirty_status,
                    "Review the listed generated file(s), resolve the git state, then retry sync.",
                    Some(&resolve_err),
                )),
            }
        }
    }
}

pub fn format_sync_pull_hard_stop(
    reason: &str,
    state: &WorkspaceSyncState,
    dirty_status: &[String],
    next_action: &str,
    detail: Option<&str>,
) -> String {
    let branch = state.branch.as_deref().unwrap_or("detached HEAD");
    let dirty_summary = format_dirty_status_summary(dirty_status);
    let detail = detail
        .map(|value| format!(" Detail: {}", value.trim()))
        .unwrap_or_default();
    format!(
        "⚠️ Workspace is {} commit(s) behind and {} commit(s) ahead on {branch}; {reason}. Dirty files: {dirty_summary}.{detail} Next: {next_action}",
        state.behind, state.ahead
    )
}

pub fn format_dirty_status_summary(status: &[String]) -> String {
    if status.is_empty() {
        return "none".to_string();
    }

    let mut parts = status
        .iter()
        .take(5)
        .filter_map(|line| {
            let path = status_line_path(line)?;
            let code = status_line_code(line);
            Some(format!("{} ({code}, {})", path, dirty_path_category(&path)))
        })
        .collect::<Vec<_>>();
    let remaining = status.len().saturating_sub(parts.len());
    if remaining > 0 {
        parts.push(format!("+{remaining} more"));
    }
    parts.join("; ")
}

pub fn status_line_code(line: &str) -> String {
    if line.len() < 2 {
        "?".to_string()
    } else {
        line[..2].trim().to_string()
    }
}

pub fn dirty_path_category(rel: &str) -> &'static str {
    if rel.starts_with("repos/") {
        "excluded repo"
    } else if is_regenerable_generated_summary_path(rel) {
        "generated summary"
    } else if is_operational_state_path(rel) {
        "operational state"
    } else {
        "user/source"
    }
}

pub fn is_regenerable_generated_summary_path(rel: &str) -> bool {
    rel == "README.md" || epic_index_conflict_slug(rel).is_some()
}

pub fn is_dirty_regenerable_generated_summary_path(
    effects: &impl GitMutation,
    repo_root: &Path,
    rel: &str,
) -> Result<bool, String> {
    if is_regenerable_generated_summary_path(rel) {
        return Ok(true);
    }
    if epic_status_path_slug(rel).is_some() {
        return effects.epic_status_dirty_diff_is_status_only(repo_root, rel);
    }
    Ok(false)
}

pub fn resolve_dirty_generated_summary_fast_forward(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
    dirty_status: &[String],
) -> Result<Option<GeneratedConflictResolution>, String> {
    let dirty_paths = dirty_status
        .iter()
        .filter_map(|line| status_line_path(line))
        .collect::<Vec<_>>();
    if dirty_paths.is_empty() {
        return Ok(None);
    }

    let remote_changed_paths = effects.remote_changed_paths_since_head(repo_root)?;
    let mut generated_paths = Vec::new();
    let mut preserved_paths = Vec::new();
    let mut blocked_paths = Vec::new();
    for path in dirty_paths {
        if is_dirty_regenerable_generated_summary_path(effects, repo_root, &path)? {
            generated_paths.push(path);
        } else if remote_changed_paths.contains(&path) {
            blocked_paths.push(path);
        } else {
            preserved_paths.push(path);
        }
    }

    if generated_paths.is_empty() || !blocked_paths.is_empty() {
        return Ok(None);
    }

    let mut report = GeneratedConflictResolution::default();
    effects.checkout_head(repo_root, &generated_paths)?;
    report.actions.push(format!(
        "restored dirty generated summary files before fast-forward: {}",
        generated_paths.join(", ")
    ));
    if !preserved_paths.is_empty() {
        report.actions.push(format!(
            "preserved local source-of-truth dirty files: {}",
            preserved_paths.join(", ")
        ));
    }
    report
        .commands
        .push(format!("git checkout -- {}", generated_paths.join(" ")));

    effects.fast_forward_main(repo_root)?;
    report
        .actions
        .push("fast-forwarded origin/main after generated-summary restore".to_string());
    report
        .commands
        .push("git merge --ff-only origin/main --quiet".to_string());

    regenerate_generated_summary_paths(effects, repo_root, &generated_paths, &mut report)?;
    report
        .validation
        .push("fast-forward completed and generated summaries regenerated".to_string());
    report.resolved_paths.extend(generated_paths);
    Ok(Some(report))
}

pub fn regenerate_generated_summary_paths(
    effects: &impl SummaryWorkspace,
    repo_root: &Path,
    generated_paths: &[String],
    report: &mut GeneratedConflictResolution,
) -> Result<(), String> {
    let mut sync_targets = BTreeSet::new();
    for rel in generated_paths {
        if rel == "README.md" {
            for epic_slug in effects.epics_with_tasks(repo_root)? {
                let task_id = effects.first_task_id_for_epic(repo_root, &epic_slug)?;
                sync_targets.insert((epic_slug, task_id));
            }
        } else if let Some(epic_slug) = epic_index_conflict_slug(rel) {
            for task_id in effects.task_ids_for_epic(repo_root, &epic_slug)? {
                sync_targets.insert((epic_slug.clone(), task_id));
            }
        } else if let Some(epic_slug) = epic_status_path_slug(rel) {
            let task_id = effects.first_task_id_for_epic(repo_root, &epic_slug)?;
            sync_targets.insert((epic_slug, task_id));
        }
    }

    if sync_targets.is_empty() {
        return Err("no task checklists found to regenerate generated summary files".to_string());
    }

    for (epic_slug, task_id) in sync_targets {
        effects.run_sync_progress(repo_root, &epic_slug, &task_id)?;
        report
            .commands
            .push(format!("pivan-harness sync-progress {epic_slug} {task_id}"));
    }
    Ok(())
}

pub fn commit_and_push_workspace(
    effects: &impl SyncEffects,
    workspace_root: &Path,
    pending_paths: &[String],
) -> Result<String, String> {
    let repo_root = effects
        .resolve_git_root(workspace_root)?
        .ok_or_else(|| "No git repository found for workspace sync.".to_string())?;
    let pending_rel_paths =
        effects.pending_repo_relative_paths(workspace_root, &repo_root, pending_paths);
    if pending_rel_paths.is_empty() {
        return Ok("No pending watcher changes; git sync skipped.".to_string());
    }

    let selected_paths =
        selected_pending_workspace_sync_paths(effects, &repo_root, &pending_rel_paths)?;
    if effects.current_branch(&repo_root)?.as_deref() != Some("main") {
        return sync_selected_paths_from_feature_branch(
            effects,
            workspace_root,
            &repo_root,
            &selected_paths,
        );
    }

    let committed_files = commit_selected_workspace_paths(effects, &repo_root, &selected_paths)?;
    push_workspace_commits(effects, &repo_root, committed_files)
}

pub fn selected_pending_workspace_sync_paths(
    effects: &(impl GitMutation + WorkspacePaths),
    repo_root: &Path,
    pending_rel_paths: &HashSet<String>,
) -> Result<Vec<String>, String> {
    let status = effects.workspace_status_lines(repo_root)?;
    Ok(effects.filter_task_locks_without_root_checklist(
        repo_root,
        eligible_status_paths_for_sync(&status, pending_rel_paths),
    ))
}

pub fn sync_selected_paths_from_feature_branch(
    effects: &impl SyncEffects,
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
        effects,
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

pub fn commit_selected_workspace_paths(
    effects: &impl GitMutation,
    repo_root: &Path,
    selected_paths: &[String],
) -> Result<usize, String> {
    if selected_paths.is_empty() {
        return Ok(0);
    }

    effects.git_add_paths(repo_root, selected_paths)?;
    if effects.has_staged_changes(repo_root)? {
        let message = effects.sync_commit_message(repo_root, "pi session changes");
        effects.commit_index(repo_root, &message)?;
    }
    Ok(selected_paths.len())
}

pub fn push_workspace_commits(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
    committed_files: usize,
) -> Result<String, String> {
    let unpushed = effects.unpushed_commit_count(repo_root)?;
    if unpushed == 0 {
        if committed_files == 0 {
            Ok("Workspace clean; nothing to push.".to_string())
        } else {
            Ok("Workspace changes committed locally; nothing to push.".to_string())
        }
    } else {
        let resolution = push_with_rebase_retry(effects, repo_root)?;
        let suffix = resolution
            .map(|report| format!(" {}", report.summary()))
            .unwrap_or_default();
        Ok(format!("Pushed {unpushed} workspace commit(s).{suffix}"))
    }
}

pub fn sync_operational_state_paths_to_main(
    effects: &impl SyncEffects,
    _workspace_root: &Path,
    repo_root: &Path,
    paths: &[String],
    reason: &str,
) -> Result<String, String> {
    if paths.is_empty() {
        return Ok("No operational state changes eligible for direct main sync.".to_string());
    }

    validate_operational_state_paths(paths, "Direct main sync rejected non-operational path(s)")?;

    match effects.current_branch(repo_root)?.as_deref() {
        Some("main") => sync_operational_state_paths_from_primary_main(effects, repo_root, paths, reason),
        Some(branch) => Ok(format!(
            "⚠️ Primary checkout is on `{branch}`; operational state sync skipped. Switch the harness checkout back to `main` instead of pushing through a hidden worktree."
        )),
        None => Ok(
            "⚠️ Primary checkout is detached; operational state sync skipped. Switch the harness checkout back to `main`."
                .to_string(),
        ),
    }
}

pub fn sync_operational_state_paths_from_primary_main(
    effects: &impl SyncEffects,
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

    let alignment_message = align_primary_main_to_origin_preserving_worktree(effects, repo_root)?;
    let selected_paths = selected_requested_operational_paths(effects, repo_root, paths)?;
    if selected_paths.is_empty() {
        let existing_unpushed = effects.unpushed_commit_count(repo_root)?;
        if existing_unpushed > 0 {
            let local_ahead = classify_local_ahead_commits(effects, repo_root)?;
            if local_ahead.unsafe_paths.is_empty() {
                let resolution = push_with_rebase_retry(effects, repo_root)
                    .map_err(|err| format!("Primary checkout harness sync push failed: {err}"))?;
                let suffix = resolution
                    .map(|report| format!(" {}", report.summary()))
                    .unwrap_or_default();
                return Ok(operational_existing_commits_pushed_message(
                    alignment_message,
                    existing_unpushed,
                    suffix,
                ));
            }
        }
        return Ok(operational_already_matches_message(alignment_message));
    }

    effects.git_add_paths(repo_root, &selected_paths)?;
    if !effects.has_staged_changes(repo_root)? {
        return Ok(operational_already_matches_message(alignment_message));
    }

    let commit_message = effects.sync_commit_message(repo_root, reason);
    effects.commit_index(repo_root, &commit_message)?;

    let unpushed = effects.unpushed_commit_count(repo_root)?;
    let resolution = push_with_rebase_retry(effects, repo_root)
        .map_err(|err| format!("Primary checkout harness sync push failed: {err}"))?;

    let mut message = operational_pushed_message(alignment_message, unpushed, selected_paths.len());
    if let Some(report) = resolution {
        message.push(' ');
        message.push_str(&report.summary());
    }
    Ok(message)
}

pub fn validate_operational_state_paths(
    paths: &[String],
    error_prefix: &str,
) -> Result<(), String> {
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

pub fn selected_requested_operational_paths(
    effects: &(impl GitMutation + WorkspacePaths),
    repo_root: &Path,
    paths: &[String],
) -> Result<Vec<String>, String> {
    let requested_paths = paths.iter().cloned().collect::<HashSet<_>>();
    let status = effects.workspace_status_lines(repo_root)?;
    Ok(effects.filter_task_locks_without_root_checklist(
        repo_root,
        status
            .iter()
            .filter_map(|line| status_line_path(line))
            .filter(|rel| requested_paths.contains(rel))
            .collect::<Vec<_>>(),
    ))
}

pub fn operational_already_matches_message(alignment_message: Option<String>) -> String {
    match alignment_message {
        Some(message) => {
            format!("{message} Operational state already matches main; nothing to push.")
        }
        None => "Operational state already matches main; nothing to push.".to_string(),
    }
}

pub fn operational_pushed_message(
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

pub fn operational_existing_commits_pushed_message(
    alignment_message: Option<String>,
    unpushed: u32,
    suffix: String,
) -> String {
    let pushed_message = format!(
        "Pushed {unpushed} existing operational state commit{} from primary checkout.{suffix}",
        if unpushed == 1 { "" } else { "s" }
    );
    match alignment_message {
        Some(message) => format!("{message} {pushed_message}"),
        None => pushed_message,
    }
}

pub fn align_primary_main_to_origin_preserving_worktree(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
) -> Result<Option<String>, String> {
    if effects.current_branch(repo_root)?.as_deref() != Some("main") {
        return Ok(None);
    }

    effects.fetch_main(repo_root)?;
    let local_ahead = classify_local_ahead_commits(effects, repo_root)?;
    if local_ahead.count > 0 {
        if !local_ahead.unsafe_paths.is_empty() {
            return Err(format!(
                "Primary checkout has {} unpushed commit(s) touching non-operational or ambiguous path(s): {}; harness sync skipped. Pivan only auto-rebases operational harness state commits. {}",
                local_ahead.count,
                local_ahead.unsafe_paths.iter().take(10).map(|p| escaped_context(p, 180)).collect::<Vec<_>>().join(", "),
                ahead_blocker_context(effects, repo_root)
            ));
        }
        return Ok(Some(format!(
            "Primary checkout has {} operational-only unpushed commit(s); branch divergence will be rebased and pushed through generated-summary autoresolution if needed.",
            local_ahead.count
        )));
    }

    let local = effects.head_revision(repo_root)?;
    let remote = effects.main_revision(repo_root)?;
    if local.trim() == remote.trim() {
        return Ok(None);
    }

    let dirty_status = effects.workspace_status_lines(repo_root)?;
    match effects.fast_forward_main(repo_root) {
        Ok(()) => Ok(Some(
            "Primary checkout fast-forwarded to origin/main without overwriting dirty files."
                .to_string(),
        )),
        Err(err) => match resolve_dirty_generated_summary_fast_forward(effects, repo_root, &dirty_status) {
            Ok(Some(resolution)) => Ok(Some(format!(
                "Primary checkout fast-forwarded to origin/main after generated-summary autoresolution. {}",
                resolution.summary()
            ))),
            Ok(None) => Err(format!(
                "⚠️ Primary checkout could not fast-forward to origin/main without overwriting local work; harness sync skipped. Resolve or stash conflicting local changes, then retry. {err}"
            )),
            Err(resolve_err) => Err(format!(
                "⚠️ Primary checkout could not fast-forward to origin/main while auto-resolving generated summaries; harness sync skipped. Review generated summary state, then retry. {resolve_err}"
            )),
        },
    }
}

pub fn eligible_status_paths_for_sync(
    status: &[String],
    pending_rel_paths: &HashSet<String>,
) -> Vec<String> {
    status
        .iter()
        .filter_map(|line| status_line_path(line))
        .filter(|rel| pending_rel_paths.contains(rel))
        .filter(|rel| is_operational_state_path(rel))
        .collect()
}

pub fn harness_status_paths_for_cleanup(status: &[String]) -> Vec<String> {
    status
        .iter()
        .filter_map(|line| status_line_path(line))
        .filter(|rel| is_operational_state_path(rel))
        .collect()
}

pub fn commit_and_push_harness_changes(
    effects: &impl SyncEffects,
    workspace_root: &Path,
) -> Result<String, String> {
    let repo_root = effects
        .resolve_git_root(workspace_root)?
        .ok_or_else(|| "No git repository found for workspace sync.".to_string())?;
    let selected_paths = effects.filter_task_locks_without_root_checklist(
        &repo_root,
        harness_status_paths_for_cleanup(&effects.workspace_status_lines(&repo_root)?),
    );
    sync_operational_state_paths_to_main(
        effects,
        workspace_root,
        &repo_root,
        &selected_paths,
        "harness cleanup",
    )
}

pub fn status_line_path(line: &str) -> Option<String> {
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

pub fn classify_local_ahead_commits(
    effects: &impl GitMutation,
    repo_root: &Path,
) -> Result<LocalAheadClassification, String> {
    let count = effects.unpushed_commit_count(repo_root)?;
    if count == 0 {
        return Ok(LocalAheadClassification::default());
    }

    let output = effects.local_ahead_paths(repo_root)?;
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
        if !is_operational_local_ahead_path(effects, repo_root, rel)? {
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
    repo_root: &Path,
    rel: &str,
) -> Result<bool, String> {
    match local_ahead_path(rel) {
        LocalAheadPath::Operational => Ok(true),
        LocalAheadPath::NeedsStatusOnlyDiff => {
            effects.epic_status_commit_diff_is_status_only(repo_root, rel)
        }
        LocalAheadPath::Unsafe => Ok(false),
    }
}

pub fn push_with_rebase_retry(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
) -> Result<Option<GeneratedConflictResolution>, String> {
    let mut last_err = None;
    let mut combined_resolution = GeneratedConflictResolution::default();
    let mut resolved_any = false;
    for attempt in 1..=3 {
        match effects.push_main(repo_root) {
            Ok(()) => {
                return Ok(if resolved_any {
                    Some(combined_resolution)
                } else {
                    None
                });
            }
            Err(err) => last_err = Some(err),
        }
        if attempt == 3 {
            break;
        }
        let _ = effects.fetch_main(repo_root);
        match effects.pull_rebase_main(repo_root) {
            Ok(()) => {}
            Err(pull_err) => match resolve_generated_summary_rebase_conflicts(effects, repo_root) {
                Ok(Some(resolution)) => {
                    resolved_any = true;
                    combined_resolution.merge(resolution);
                }
                Ok(None) => {
                    let _ = effects.abort_rebase(repo_root);
                    last_err = Some(pull_err);
                    break;
                }
                Err(resolve_err) => {
                    let _ = effects.abort_rebase(repo_root);
                    return Err(format!(
                        "{pull_err}\nGenerated summary conflict autoresolver stopped: {resolve_err}"
                    ));
                }
            },
        }
    }
    Err(last_err.unwrap_or_else(|| format!("Git push failed in {}", repo_root.display())))
}

pub fn resolve_generated_summary_rebase_conflicts(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
) -> Result<Option<GeneratedConflictResolution>, String> {
    if !effects.is_rebase_in_progress(repo_root)? {
        return Ok(None);
    }

    let mut report = GeneratedConflictResolution::default();
    let mut resolved_any = false;
    for _ in 0..20 {
        let unresolved_paths = effects.unmerged_paths(repo_root)?;
        if !unresolved_paths.is_empty() {
            let partial =
                resolve_generated_summary_conflict_set(effects, repo_root, &unresolved_paths)?;
            resolved_any = true;
            report.merge(partial);
        }

        if !effects.is_rebase_in_progress(repo_root)? {
            break;
        }

        let output = effects.continue_rebase(repo_root)?;
        if output.success {
            continue;
        }

        if !effects.unmerged_paths(repo_root)?.is_empty() {
            continue;
        }

        let combined_output = output.output;
        if combined_output.contains("No changes")
            || combined_output.contains("previous cherry-pick is now empty")
            || combined_output.contains("patch contents already upstream")
        {
            effects.skip_rebase(repo_root)?;
            report
                .actions
                .push("skipped an empty regenerated sync commit".to_string());
            continue;
        }

        return Err(format!(
            "git rebase --continue failed after generated conflict regeneration: {}",
            combined_output.trim()
        ));
    }

    if effects.is_rebase_in_progress(repo_root)? {
        return Err(
            "rebase still in progress after generated conflict resolver iteration limit"
                .to_string(),
        );
    }

    Ok(if resolved_any { Some(report) } else { None })
}

pub fn resolve_generated_summary_conflict_set(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
    unresolved_paths: &[String],
) -> Result<GeneratedConflictResolution, String> {
    let mut report = GeneratedConflictResolution::default();
    let plan = classify_generated_conflicts(effects, repo_root, unresolved_paths)?;

    if !plan.unsafe_paths.is_empty() {
        return Err(format!(
            "unsafe or ambiguous conflicts remain: {}. Generated autoresolution only handles README.md, epics/*/INDEX.md, and status-only epics/*/epic.md conflicts; source-of-truth task files, content, source, protocol, binary, and ambiguous epic.md conflicts stay stopped.",
            plan.unsafe_paths.join(", ")
        ));
    }

    if plan.safe_paths.is_empty() {
        return Ok(report);
    }

    effects.checkout_ours(repo_root, &plan.safe_paths)?;
    report.actions.push(format!(
        "restored generated conflict inputs from upstream side for {}",
        plan.safe_paths.join(", ")
    ));
    report.commands.push(format!(
        "git checkout --ours -- {}",
        plan.safe_paths.join(" ")
    ));

    let sync_targets = build_generated_sync_targets(effects, repo_root, &plan)?;
    if sync_targets.is_empty() {
        return Err(
            "no task checklists found to regenerate generated summary conflicts".to_string(),
        );
    }

    let mut stage_paths = plan.safe_paths.iter().cloned().collect::<BTreeSet<_>>();
    for (epic_slug, task_id) in sync_targets {
        effects.run_sync_progress(repo_root, &epic_slug, &task_id)?;
        report
            .commands
            .push(format!("pivan-harness sync-progress {epic_slug} {task_id}"));
        stage_paths.insert("README.md".to_string());
        stage_paths.insert(format!("epics/{epic_slug}/INDEX.md"));
        stage_paths.insert(format!("epics/{epic_slug}/epic.md"));
    }

    let stage_paths = stage_paths
        .into_iter()
        .filter(|rel| effects.path_exists(repo_root, rel))
        .collect::<Vec<_>>();
    effects.ensure_generated_summary_paths_marker_free(repo_root, &stage_paths)?;
    effects.git_add_paths(repo_root, &stage_paths)?;
    report
        .commands
        .push(format!("git add -- {}", stage_paths.join(" ")));
    report.resolved_paths.extend(plan.safe_paths);

    let remaining = effects.unmerged_paths(repo_root)?;
    if !remaining.is_empty() {
        return Err(format!(
            "generated conflict regeneration left unresolved paths: {}",
            remaining.join(", ")
        ));
    }
    report
        .validation
        .push("no unmerged paths remain after regeneration".to_string());
    Ok(report)
}

pub fn classify_generated_conflicts(
    effects: &impl SummaryWorkspace,
    repo_root: &Path,
    unresolved_paths: &[String],
) -> Result<GeneratedConflictPlan, String> {
    let mut plan = GeneratedConflictPlan::default();
    for rel in unresolved_paths {
        if rel == "README.md" {
            plan.safe_paths.push(rel.clone());
            plan.readme_conflicted = true;
        } else if let Some(epic_slug) = epic_index_conflict_slug(rel) {
            plan.safe_paths.push(rel.clone());
            plan.full_epic_regen.insert(epic_slug);
        } else if let Some(epic_slug) = effects.epic_status_conflict_slug(repo_root, rel)? {
            plan.safe_paths.push(rel.clone());
            plan.single_epic_regen.insert(epic_slug);
        } else {
            plan.unsafe_paths.push(rel.clone());
        }
    }
    Ok(plan)
}

pub fn build_generated_sync_targets(
    effects: &impl SummaryWorkspace,
    repo_root: &Path,
    plan: &GeneratedConflictPlan,
) -> Result<BTreeSet<(String, String)>, String> {
    let mut single_epic_regen = plan.single_epic_regen.clone();
    if plan.readme_conflicted {
        for epic_slug in effects.epics_with_tasks(repo_root)? {
            single_epic_regen.insert(epic_slug);
        }
    }

    let mut sync_targets = BTreeSet::new();
    for epic_slug in &plan.full_epic_regen {
        for task_id in effects.task_ids_for_epic(repo_root, epic_slug)? {
            sync_targets.insert((epic_slug.clone(), task_id));
        }
    }
    for epic_slug in single_epic_regen {
        let task_id = effects.first_task_id_for_epic(repo_root, &epic_slug)?;
        sync_targets.insert((epic_slug, task_id));
    }
    Ok(sync_targets)
}
