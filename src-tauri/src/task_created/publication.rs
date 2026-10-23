use pivan_application::task_authority::publication::PublicationRead;
use pivan_domain::task_authority::Receipt;
use std::path::{Path, PathBuf};

pub(super) struct NativePublication;
impl PublicationRead for NativePublication {
    fn observed_seconds(&self) -> u64 {
        super::now()
    }
    fn historical_path(&self, workspace: &Path, path: &str) -> Result<String, &'static str> {
        crate::task_identity::read_historical_paths(workspace)
            .map_err(|_| "invalid-task-associations")?
            .get(path)
            .cloned()
            .ok_or("task-id-migration-required")
    }
    fn canonical_task(&self, task: &Path) -> Result<PathBuf, &'static str> {
        task.canonicalize().map_err(|_| "pending-task-visibility")
    }
    fn verify_commit(&self, workspace: &Path, commit: &str) -> Result<(), &'static str> {
        let result = crate::managed_git_tools::command("git")
            .env("PIVAN_WORKSPACE_ROOT", workspace)
            .arg("-C")
            .arg(workspace)
            .args(["cat-file", "-t", commit])
            .output()
            .map_err(|_| "publication-unavailable")?;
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
            .map_err(|_| "publication-unavailable")?;
        if !result.status.success() {
            return Err("publication-unavailable");
        }
        Ok(())
    }
}
