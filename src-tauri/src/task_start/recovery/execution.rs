//! Actual child exit and source identity, never caller-supplied pass evidence.
use super::Snapshot;
use pivan_domain::task_authority::recovery::Requirement;
use std::os::unix::process::CommandExt;
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

pub(crate) struct CheckJob {
    pub(super) id: String,
    pub(super) snapshot: Snapshot,
    pub(super) requirement: Requirement,
    pub(super) worktree: PathBuf,
    pub(super) revision: String,
    pub(super) log: PathBuf,
    pub(super) workspace: PathBuf,
    pub(super) cancelled: Arc<AtomicBool>,
    pub(super) supersedes_legacy: Option<String>,
    pub(super) report: Option<pivan_domain::task_authority::recovery::CheckReport>,
}

pub(super) fn revision(worktree: &Path) -> Result<String, String> {
    let git = |args: &[&str]| -> Result<String, String> {
        let output = Command::new("git")
            .arg("-C")
            .arg(worktree)
            .args(args)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .output()
            .map_err(|e| format!("Cannot inspect recovery source: {e}"))?;
        if !output.status.success() {
            return Err("Recovery source Git inspection failed".into());
        }
        String::from_utf8(output.stdout).map_err(|_| "Invalid Git output".into())
    };
    let top = PathBuf::from(git(&["rev-parse", "--show-toplevel"])?.trim());
    if top.canonicalize().map_err(|e| e.to_string())? != worktree
        || !git(&["status", "--porcelain", "--untracked-files=normal"])?.is_empty()
    {
        return Err("Native recovery evidence requires a clean committed source worktree".into());
    }
    let head = git(&["rev-parse", "HEAD"])?;
    let head = head.trim();
    if head.len() != 40 || !head.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid source revision".into());
    }
    Ok(head.into())
}

impl CheckJob {
    fn stopped(&self) -> bool {
        if self.cancelled.load(Ordering::Acquire) {
            return true;
        }
        let original: serde_json::Value = match serde_json::from_str(&self.snapshot.metadata) {
            Ok(value) => value,
            Err(_) => return true,
        };
        let Some(task) = original["scheduler"]["taskPath"].as_str() else {
            return true;
        };
        let Ok(current) =
            crate::task_successor::read_metadata(&Path::new(task).join("kanban.json"))
        else {
            return true;
        };
        let scheduler = &current["scheduler"];
        ["stopRequested", "pauseRequested"]
            .iter()
            .any(|key| !scheduler[key].is_null() && scheduler[key] != false)
            || ["runId", "piSession", "piSessionPath"]
                .iter()
                .any(|key| scheduler[key] != original["scheduler"][key])
    }

    pub(crate) fn execute(&self) -> Result<bool, String> {
        if self.stopped() || revision(&self.worktree)? != self.revision {
            return Err("Check cancelled or source changed before execution".into());
        }
        if let Some(report) = &self.report {
            // A worker report is explicitly not native-executed log/exit evidence.
            return match report.outcome {
                pivan_domain::task::local_validation::CheckOutcome::Passed => Ok(true),
                pivan_domain::task::local_validation::CheckOutcome::Failed => Ok(false),
                pivan_domain::task::local_validation::CheckOutcome::Incomplete => {
                    Err("Worker reported interrupted/incomplete check".into())
                }
            };
        }
        let lease = crate::task_resource_fence::admit(&self.workspace)?;
        let log = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&self.log)
            .map_err(|e| e.to_string())?;
        let mut command = Command::new(&self.requirement.argv[0]);
        command
            .args(&self.requirement.argv[1..])
            .current_dir(&self.worktree)
            .env("PATH", crate::exec_env::augmented_path())
            .env_remove("BASH_ENV")
            .env_remove("ENV")
            .env_remove("PIVAN_TASK_START_CHANNEL")
            .env_remove("PIVAN_TASK_CREATION_CHANNEL")
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .stdin(Stdio::null())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log)
            .process_group(0);
        let mut child = command
            .spawn()
            .map_err(|e| format!("Required check could not start: {e}"))?;
        let group = child.id();
        let stop = |child: &mut std::process::Child| {
            // Only this newly owned check group, never the Pi worker or operator app.
            unsafe {
                libc::kill(-(group as i32), libc::SIGKILL);
            }
            let _ = child.wait();
        };
        if let Err(error) = lease.record_process_group(group) {
            stop(&mut child);
            return Err(error);
        }
        let started = Instant::now();
        loop {
            if self.stopped() || started.elapsed() > Duration::from_secs(3600) {
                stop(&mut child);
                return Err("Required check cancelled or exceeded its technical execution timeout; not pass evidence".into());
            }
            match child.try_wait() {
                Ok(Some(status)) => return Ok(status.success()),
                Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                Err(error) => {
                    stop(&mut child);
                    return Err(format!("Required check wait failed: {error}"));
                }
            }
        }
    }
}
