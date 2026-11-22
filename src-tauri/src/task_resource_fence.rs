//! Cross-process admission on the workspace directory inode, never task scratch.
//! Pure admission allocates no files. Python retention takes LOCK_EX on this inode.
use std::fs::File;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::Path;

pub(crate) struct AdmissionLease {
    root: File,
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

    /// Latest bounded native transport observation; never a retention journal.
    pub(crate) fn record_retention_transport(
        &self,
        value: &serde_json::Value,
    ) -> Result<(), String> {
        use std::io::Write;
        let bytes = serde_json::to_vec(value).map_err(|error| error.to_string())?;
        if bytes.len() > 8192 {
            return Err("Retention transport observation exceeds bound".into());
        }
        let directory = state_directory(&self.root)?;
        let previous = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                c"retention-native-v1.json".as_ptr(),
                libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
            )
        };
        if previous >= 0 {
            use std::io::Read;
            let file = unsafe { File::from_raw_fd(previous) };
            let info = file.metadata().map_err(|error| error.to_string())?;
            if !info.is_file() || info.len() > 8192 {
                return Err(
                    "Unsafe/oversized native retention diagnostic; preserve and reconcile".into(),
                );
            }
            let mut old = Vec::new();
            file.take(8193)
                .read_to_end(&mut old)
                .map_err(|error| error.to_string())?;
            let old: serde_json::Value =
                serde_json::from_slice(&old).map_err(|error| error.to_string())?;
            if old["schemaVersion"] != 1
                || old["runId"]
                    .as_str()
                    .is_none_or(|id| id.is_empty() || id.len() > 200)
            {
                return Err("Corrupt native retention diagnostic; preserve and reconcile".into());
            }
        } else if std::io::Error::last_os_error().raw_os_error() != Some(libc::ENOENT) {
            return Err(std::io::Error::last_os_error().to_string());
        }
        // A separate atomic file avoids native/helper read-modify-write races on
        // the deletion ledger. No native observation can authorize an effect.
        let temporary = std::ffi::CString::new(format!(
            ".retention-native-{}-{}.tmp",
            std::process::id(),
            chrono::Utc::now()
                .timestamp_nanos_opt()
                .ok_or("Invalid retention clock")?
        ))
        .map_err(|error| error.to_string())?;
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                temporary.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600,
            )
        };
        if fd < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let result = (|| {
            let mut file = unsafe { File::from_raw_fd(fd) };
            file.write_all(&bytes)
                .and_then(|()| file.sync_all())
                .map_err(|error| error.to_string())?;
            let current = state_directory(&self.root)?;
            let old = directory.metadata().map_err(|error| error.to_string())?;
            let new = current.metadata().map_err(|error| error.to_string())?;
            if (old.dev(), old.ino()) != (new.dev(), new.ino()) {
                return Err("Retention diagnostic directory changed".into());
            }
            if unsafe {
                libc::renameat(
                    directory.as_raw_fd(),
                    temporary.as_ptr(),
                    directory.as_raw_fd(),
                    c"retention-native-v1.json".as_ptr(),
                )
            } != 0
            {
                return Err(std::io::Error::last_os_error().to_string());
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
        let name = std::ffi::CString::new(format!(
            "participant-{group}-{}.json",
            chrono::Utc::now()
                .timestamp_nanos_opt()
                .ok_or("Invalid participant clock")?
        ))
        .map_err(|error| error.to_string())?;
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
            .map_err(|error| error.to_string())
    }

    pub(crate) fn record_write(&self, workspace: &Path, file: &Path) -> Result<(), String> {
        if matches!(
            file.file_name().and_then(|name| name.to_str()),
            Some("checklist.md" | "kanban.json")
        ) {
            if let Some(task) = file.parent().filter(|task| {
                task.parent().and_then(Path::parent) == Some(workspace.join("epics").as_path())
            }) {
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
    Ok(AdmissionLease { root })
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
mod tests;
