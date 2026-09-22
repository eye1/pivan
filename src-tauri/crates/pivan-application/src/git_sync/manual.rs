//! Explicit operator commits are separate from operational sync: no retries,
//! eligibility widening or main-only push. Native callers admit the workspace
//! and validate roots/selected paths while holding the original resource lease.
use std::path::Path;

#[cfg(test)]
mod tests;

pub trait ManualCommit {
    fn changed_count(&self, root: &Path) -> Result<usize, String>;
    fn stage_all(&self, root: &Path) -> Result<(), String>;
    fn commit_all(&self, root: &Path, message: &str) -> Result<(), String>;
    fn push_default(&self, root: &Path) -> Result<(), String>;
    fn short_head(&self, root: &Path) -> Result<String, String>;
    fn subject(&self, root: &Path) -> Result<String, String>;
    fn selected_changes(&self, root: &Path, paths: &[String]) -> Result<Vec<String>, String>;
    fn stage_selected(&self, root: &Path, paths: &[String]) -> Result<(), String>;
    fn selected_staged(&self, root: &Path, paths: &[String]) -> Result<bool, String>;
    fn commit_selected(&self, root: &Path, paths: &[String], message: &str) -> Result<(), String>;
}

pub fn commit_all(
    git: &impl ManualCommit,
    root: &Path,
    message: Option<&str>,
) -> Result<String, String> {
    let file_count = git.changed_count(root)?;
    if file_count == 0 {
        return Ok("Nothing to commit — working tree already clean.".to_string());
    }
    git.stage_all(root)?;
    git.commit_all(root, message.unwrap_or("wip: commit all uncommitted files"))?;
    git.push_default(root)?;
    let short_hash = git.short_head(root)?;
    let subject = git.subject(root)?;
    let file_label = if file_count == 1 { "file" } else { "files" };
    Ok(format!(
        "Committed and pushed {} ({} {}). {}",
        short_hash.trim(),
        file_count,
        file_label,
        subject.trim()
    ))
}

/// Message/root/path validation precedes this use case in native composition.
/// The original requested count (not rename-expanded count) is reported.
pub fn commit_selected(
    git: &impl ManualCommit,
    root: &Path,
    requested_paths: &[String],
    message: &str,
) -> Result<String, String> {
    let selected = git.selected_changes(root, requested_paths)?;
    if selected.is_empty() {
        return Ok("No selected files had changes to commit.".to_string());
    }
    git.stage_selected(root, &selected)?;
    if !git.selected_staged(root, &selected)? {
        return Ok("Selected files already match HEAD; nothing to commit.".to_string());
    }
    git.commit_selected(root, &selected, message)?;
    git.push_default(root)?;
    let short_hash = git.short_head(root)?;
    let subject = git.subject(root)?;
    let file_count = requested_paths.len();
    let file_label = if file_count == 1 { "file" } else { "files" };
    Ok(format!(
        "Committed and pushed {} ({} selected {}). {}",
        short_hash.trim(),
        file_count,
        file_label,
        subject.trim()
    ))
}
