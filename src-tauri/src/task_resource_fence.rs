//! Cross-process admission on the workspace directory inode, never task scratch.
//! Pure admission allocates no files. Python retention takes LOCK_EX on this inode.
use std::fs::File;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::Path;

pub(crate) mod lifecycle;
mod session;

pub(crate) struct AdmissionLease {
    root: File,
    // Separate task writer exclusion: shared retention admission is not a mutex.
    task_writers: std::cell::RefCell<Vec<(std::path::PathBuf, File)>>,
    participant: std::cell::RefCell<Option<String>>,
    session: std::cell::RefCell<Option<session::Session>>,
}

impl AdmissionLease {
    pub(crate) fn invalidate(&self, workspace: &Path, task: Option<&Path>) -> Result<(), String> {
        use std::io::Write;
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let name = if let Some(task) = task {
            if task.parent().and_then(Path::parent) != Some(workspace.join("epics").as_path()) {
                return Err("Admission task is outside the selected workspace".into());
            }
            let task_name = task
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or("Invalid task name")?;
            let (task_id, _) = pivan_domain::task::identity::task_parts(task_name)
                .ok_or("Invalid task identity")?;
            let epic = task
                .parent()
                .and_then(Path::file_name)
                .and_then(|name| name.to_str())
                .ok_or("Invalid epic")?;
            let epic_id = epic
                .get(..5)
                .filter(|value| {
                    value.starts_with('E') && value[1..].bytes().all(|byte| byte.is_ascii_digit())
                })
                .ok_or("Invalid epic identity")?;
            format!("{epic_id}-{task_id}-generation.json")
        } else {
            "workspace-generation.json".to_string()
        };
        let directory = state_directory(&self.root)?;
        let now = chrono::Utc::now();
        let token = format!(
            "{}-{}-{}",
            std::process::id(),
            now.timestamp_micros(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let temporary = std::ffi::CString::new(format!(".generation-{token}.tmp"))
            .map_err(|error| error.to_string())?;
        let destination = std::ffi::CString::new(name).map_err(|error| error.to_string())?;
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                temporary.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600,
            )
        };
        if fd < 0 {
            return Err(format!(
                "Cannot record task admission: {}",
                std::io::Error::last_os_error()
            ));
        }
        let result = (|| {
            let mut file = unsafe { File::from_raw_fd(fd) };
            let bytes = serde_json::to_vec(&serde_json::json!({"at": now.to_rfc3339_opts(chrono::SecondsFormat::Nanos, true), "token": token})).map_err(|error| error.to_string())?;
            file.write_all(&bytes)
                .and_then(|()| file.sync_all())
                .map_err(|error| error.to_string())?;
            if unsafe {
                libc::renameat(
                    directory.as_raw_fd(),
                    temporary.as_ptr(),
                    directory.as_raw_fd(),
                    destination.as_ptr(),
                )
            } != 0
            {
                return Err(format!(
                    "Cannot persist task admission: {}",
                    std::io::Error::last_os_error()
                ));
            }
            Ok(())
        })();
        unsafe {
            libc::unlinkat(directory.as_raw_fd(), temporary.as_ptr(), 0);
        }
        result
    }

    pub(crate) fn record_process_group(&self, group: u32) -> Result<(), String> {
        use std::io::Write;
        let directory = state_directory(&self.root)?;
        let root = self.root.metadata().map_err(|error| error.to_string())?;
        let receipt_name = format!(
            "participant-{group}-{}.json",
            chrono::Utc::now()
                .timestamp_nanos_opt()
                .ok_or("Invalid participant clock")?
        );
        let name =
            std::ffi::CString::new(receipt_name.clone()).map_err(|error| error.to_string())?;
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                name.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600,
            )
        };
        if fd < 0 {
            return Err(format!(
                "Cannot record Pi process ownership: {}",
                std::io::Error::last_os_error()
            ));
        }
        // The shared admission lease prevents a sweep seeing this half-written.
        // Keep the receipt after session/app exit: background group members may
        // still need resources even when their cwd is elsewhere.
        let mut file = unsafe { File::from_raw_fd(fd) };
        let bytes = serde_json::to_vec(&serde_json::json!({"schemaVersion": 1, "workspaceIdentity": [root.dev(), root.ino()], "processGroup": group})).map_err(|error| error.to_string())?;
        file.write_all(&bytes)
            .and_then(|()| file.sync_all())
            .map_err(|error| error.to_string())?;
        *self.participant.borrow_mut() = Some(receipt_name);
        Ok(())
    }

    pub(crate) fn record_write(&self, workspace: &Path, file: &Path) -> Result<(), String> {
        if matches!(
            file.file_name().and_then(|name| name.to_str()),
            Some("checklist.md" | "kanban.json")
        ) {
            if let Some(task) = file.parent().filter(|task| {
                task.parent().and_then(Path::parent) == Some(workspace.join("epics").as_path())
            }) {
                let mut writers = self.task_writers.borrow_mut();
                if !writers.iter().any(|(path, _)| path == task) {
                    let directory = File::options()
                        .read(true)
                        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
                        .open(task)
                        .map_err(|error| format!("Cannot lock task state: {error}"))?;
                    if unsafe { libc::flock(directory.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) }
                        != 0
                    {
                        return Err(
                            "Task state writer busy; reread current state before retrying".into(),
                        );
                    }
                    let epic_id = task
                        .parent()
                        .and_then(Path::file_name)
                        .and_then(|name| name.to_str())
                        .and_then(|name| name.get(..5));
                    let task_id = task
                        .file_name()
                        .and_then(|name| name.to_str())
                        .and_then(|name| name.get(..5));
                    if let (Some(epic), Some(id)) = (epic_id, task_id) {
                        let recovery = workspace
                            .join("tmp")
                            .join(epic)
                            .join(id)
                            .join("checkpoint-incomplete.json");
                        if recovery.exists() {
                            return Err(format!("Incomplete checkpoint: inspect/reconcile {} before writing task state", recovery.display()));
                        }
                    }
                    writers.push((task.to_path_buf(), directory));
                }
                self.invalidate(workspace, Some(task))?;
            }
        }
        Ok(())
    }
}

pub(crate) fn admit(workspace: &Path) -> Result<AdmissionLease, String> {
    let root = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(workspace)
        .map_err(|error| format!("Cannot open retention admission root: {error}"))?;
    if unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) } != 0 {
        return Err(
            "Workspace maintenance is reclaiming task resources; retry admission shortly".into(),
        );
    }
    let opened = root.metadata().map_err(|error| error.to_string())?;
    let current = workspace
        .symlink_metadata()
        .map_err(|error| error.to_string())?;
    if !current.is_dir() || (opened.dev(), opened.ino()) != (current.dev(), current.ino()) {
        return Err("Workspace admission identity changed".into());
    }
    Ok(AdmissionLease {
        root,
        task_writers: std::cell::RefCell::new(Vec::new()),
        participant: std::cell::RefCell::new(None),
        session: std::cell::RefCell::new(None),
    })
}

fn state_directory(root: &File) -> Result<File, String> {
    let device = root.metadata().map_err(|error| error.to_string())?.dev();
    let mut directory = root.try_clone().map_err(|error| error.to_string())?;
    for name in [c"tmp", c".pivan-maintenance"] {
        let made = unsafe { libc::mkdirat(directory.as_raw_fd(), name.as_ptr(), 0o700) };
        if made < 0 && std::io::Error::last_os_error().raw_os_error() != Some(libc::EEXIST) {
            return Err(format!(
                "Cannot create admission directory: {}",
                std::io::Error::last_os_error()
            ));
        }
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err(format!(
                "Unsafe admission directory: {}",
                std::io::Error::last_os_error()
            ));
        }
        directory = unsafe { File::from_raw_fd(fd) };
        if directory
            .metadata()
            .map_err(|error| error.to_string())?
            .dev()
            != device
        {
            return Err("Admission directory crosses a filesystem boundary".into());
        }
    }
    Ok(directory)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_writer_lease_excludes_other_writers_but_not_retention_admission() {
        let root = tempfile::tempdir().unwrap();
        let task = root.path().join("epics/E9999-fixture/T0999-fixture");
        std::fs::create_dir_all(&task).unwrap();
        let first = admit(root.path()).unwrap();
        first
            .record_write(root.path(), &task.join("checklist.md"))
            .unwrap();
        let second = admit(root.path()).unwrap();
        assert!(second
            .record_write(root.path(), &task.join("kanban.json"))
            .unwrap_err()
            .contains("writer busy"));
        // Same lease is reentrant for the pair; dropping it releases ownership.
        first
            .record_write(root.path(), &task.join("kanban.json"))
            .unwrap();
        drop(first);
        second
            .record_write(root.path(), &task.join("kanban.json"))
            .unwrap();
    }

    #[test]
    fn incomplete_checkpoint_blocks_supported_native_writes() {
        let root = tempfile::tempdir().unwrap();
        let task = root.path().join("epics/E9999-fixture/T0999-fixture");
        std::fs::create_dir_all(&task).unwrap();
        let scratch = root.path().join("tmp/E9999/T0999");
        std::fs::create_dir_all(&scratch).unwrap();
        std::fs::write(scratch.join("checkpoint-incomplete.json"), "{}").unwrap();
        let lease = admit(root.path()).unwrap();
        assert!(lease
            .record_write(root.path(), &task.join("kanban.json"))
            .unwrap_err()
            .contains("Incomplete checkpoint"));
    }

    #[test]
    fn shared_admission_blocks_exclusive_cleanup_without_allocating_files() {
        let root = tempfile::tempdir().unwrap();
        let lease = admit(root.path()).unwrap();
        let other = admit(root.path()).unwrap();
        let file = File::open(root.path()).unwrap();
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
        assert_ne!(
            unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        drop(lease);
        drop(other);
        assert_eq!(
            unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        assert!(admit(root.path()).is_err());
    }

    #[test]
    fn pi_group_receipt_survives_session_lease_for_orphan_detection() {
        use std::os::unix::process::CommandExt;
        let root = tempfile::tempdir().unwrap();
        let lease = admit(root.path()).unwrap();
        let mut child = std::process::Command::new("/bin/sleep")
            .arg("0.05")
            .process_group(0)
            .spawn()
            .unwrap();
        assert_eq!(
            unsafe { libc::getpgid(child.id() as i32) },
            child.id() as i32
        );
        lease.record_process_group(child.id()).unwrap();
        drop(lease);
        child.wait().unwrap();
        let entries = std::fs::read_dir(root.path().join("tmp/.pivan-maintenance"))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(entries.len(), 1);
        let value: serde_json::Value =
            serde_json::from_slice(&std::fs::read(entries[0].path()).unwrap()).unwrap();
        assert_eq!(value["processGroup"], child.id());
        assert_eq!(
            value["workspaceIdentity"][1],
            root.path().metadata().unwrap().ino()
        );
    }

    #[test]
    fn generation_write_rejects_symlinked_state() {
        let root = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), root.path().join("tmp")).unwrap();
        assert!(admit(root.path())
            .unwrap()
            .invalidate(root.path(), None)
            .is_err());
        assert!(!elsewhere.path().join(".pivan-maintenance").exists());
    }

    #[test]
    fn generation_records_are_outside_task_scratch() {
        let root = tempfile::tempdir().unwrap();
        let task = root.path().join("epics/E0005-demo/T0001-demo");
        let lease = admit(root.path()).unwrap();
        lease.invalidate(root.path(), Some(&task)).unwrap();
        let path = root
            .path()
            .join("tmp/.pivan-maintenance/E0005-T0001-generation.json");
        let first = std::fs::read(&path).unwrap();
        lease.invalidate(root.path(), Some(&task)).unwrap();
        assert_ne!(first, std::fs::read(path).unwrap());
        assert!(!root.path().join("tmp/E0005/T0001").exists());
    }
}
