use crate::writer_lock::{inherited_lease, keep_across_exec, Admission, InheritedLease, Resource};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const STARTING_PROCESS_COPY_WAIT: Duration = Duration::from_millis(250);

pub(crate) struct Ownership {
    root: PathBuf,
    locks: Mutex<HashMap<String, InheritedLease>>,
}

impl Ownership {
    pub(super) fn acquire(root: &Path, rpc: &str) -> Result<Arc<Self>, String> {
        fs::create_dir_all(root)
            .inspect_err(|e| {
                eprintln!(
                    "[pi-live ownership] create dir: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Cannot prepare native ownership directory")?;
        let lease = Arc::new(Self {
            root: root.to_owned(),
            locks: Mutex::new(HashMap::new()),
        });
        lease.reserve(&[format!("rpc:{rpc}")])?;
        Ok(lease)
    }

    pub(super) fn transcript(&self, path: &Path) -> Result<(), String> {
        let canonical = canonical_target(path)?;
        let mut keys = vec![format!("transcript:{}", canonical.display())];
        match fs::metadata(&canonical) {
            Ok(meta) if meta.is_file() => keys.push(format!("inode:{}:{}", meta.dev(), meta.ino())),
            Ok(_) => return Err("Session identity is not a regular file".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err("Cannot verify session identity; Resume refused".into()),
        }
        self.reserve(&keys)
    }

    pub(super) fn task(&self, path: &Path) -> Result<(), String> {
        self.reserve(&[task_key(path)?])
    }

    pub(super) fn release_task(&self, path: &Path) -> Result<(), String> {
        let digest = key_digest(&task_key(path)?);
        let mut held = self
            .locks
            .lock()
            .map_err(|_e| "Native ownership lock unavailable")?;
        if let Some(lease) = held.get(&digest) {
            lease.unlock()?;
            held.remove(&digest);
        }
        Ok(())
    }

    fn reserve(&self, keys: &[String]) -> Result<(), String> {
        let mut held = self
            .locks
            .lock()
            .map_err(|_e| "Native ownership lock unavailable")?;
        let mut added = Vec::new();
        for key in keys {
            let digest = key_digest(key);
            if held.contains_key(&digest) {
                continue;
            }
            let path = self.root.join(&digest);
            let file = OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(&path)
                .inspect_err(|e| {
                    eprintln!(
                        "[pi-live ownership] open lock: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "Cannot verify native ownership; start refused")?;
            let admission = inherited_lease(file, Resource::Worker, STARTING_PROCESS_COPY_WAIT)?;
            let lease = match admission {
                Admission::Held(lease) => lease,
                busy @ Admission::Busy(_) => return busy.held().map(|_| ()),
            };
            if !lease.names(&path) {
                return Err("Native ownership record replaced; start refused".into());
            }
            added.push((digest, lease));
        }
        held.extend(added);
        Ok(())
    }

    pub(super) fn inherit(&self, command: &mut Command) -> Result<(), String> {
        let locks = self
            .locks
            .lock()
            .map_err(|_e| "Native ownership lock unavailable")?;
        keep_across_exec(command, locks.values());
        Ok(())
    }
}

fn task_key(path: &Path) -> Result<String, String> {
    let canonical = path
        .canonicalize()
        .inspect_err(|e| {
            eprintln!(
                "[pi-live ownership] canonicalize task: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Cannot verify task identity; start refused")?;
    Ok(format!("task:{}", canonical.display()))
}

fn key_digest(key: &str) -> String {
    format!("{:x}", Sha256::digest(key.as_bytes()))
}

fn canonical_target(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("Session identity must be an absolute path".into());
    }
    match path.canonicalize() {
        Ok(path) => Ok(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && !path.is_symlink() => {
            let parent = path
                .parent()
                .ok_or("Missing session parent")?
                .canonicalize()
                .inspect_err(|e| {
                    eprintln!(
                        "[pi-live ownership] canonicalize parent: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "Cannot verify session parent; Resume refused")?;
            Ok(parent.join(path.file_name().ok_or("Missing session filename")?))
        }
        Err(_) => Err("Cannot verify session identity; Resume refused".into()),
    }
}

#[cfg(test)]
#[path = "ownership/tests.rs"]
mod tests;
