use pivan_application::task_authority::publication::PublicationRead;
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::task_authority::Receipt;
use std::path::{Path, PathBuf};

impl super::Channel {
    pub(crate) fn published_task(&self, workspace: &Path, task: &str) -> bool {
        workspace == self.context.workspace_root
            && self.ensure_current_directory().is_ok()
            && self
                .accepted
                .values()
                .any(|receipt| receipt.task_path == task)
    }
}

pub(super) struct NativePublication;
impl PublicationRead for NativePublication {
    fn observed_seconds(&self) -> u64 {
        super::now()
    }
    fn historical_path(&self, workspace: &Path, path: &str) -> Result<String, &'static str> {
        crate::task_identity::read_historical_paths(workspace)
            .inspect_err(|e| {
                eprintln!(
                    "[task-publication] historical paths: {}",
                    sanitize_diagnostic(e)
                )
            })
            .map_err(|_e| "invalid-task-associations")?
            .get(path)
            .cloned()
            .ok_or("task-id-migration-required")
    }
    fn canonical_task(&self, task: &Path) -> Result<PathBuf, &'static str> {
        task.canonicalize()
            .inspect_err(|e| {
                eprintln!(
                    "[task-publication] canonicalize task: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "pending-task-visibility")
    }
    fn verify_commit(&self, workspace: &Path, commit: &str) -> Result<(), &'static str> {
        let result = crate::managed_git_tools::command("git")
            .env("PIVAN_WORKSPACE_ROOT", workspace)
            .arg("-C")
            .arg(workspace)
            .args(["cat-file", "-t", commit])
            .output()
            .inspect_err(|e| {
                eprintln!(
                    "[task-publication] git cat-file commit: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "publication-unavailable")?;
        if !result.status.success() || result.stdout != b"commit\n" {
            return Err("invalid-publication");
        }
        Ok(())
    }
    fn verify_checklist(&self, workspace: &Path, receipt: &Receipt) -> Result<(), &'static str> {
        let object = format!("{}:{}/checklist.md", receipt.commit, receipt.task_path);
        let result = crate::managed_git_tools::command("git")
            .env("PIVAN_WORKSPACE_ROOT", workspace)
            .env("PIVAN_TASK_PATH", workspace.join(&receipt.task_path))
            .arg("-C")
            .arg(workspace)
            .args(["cat-file", "-e", &object])
            .output()
            .inspect_err(|e| {
                eprintln!(
                    "[task-publication] git cat-file checklist: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "publication-unavailable")?;
        if !result.status.success() {
            return Err("publication-unavailable");
        }
        Ok(())
    }
}
