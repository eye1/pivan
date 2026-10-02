//! Native, process-lifetime admission. Never infer exit from UI loss or silence.
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

const OWNED: &str = "Resume refused: this session or task already has a live or not-yet-reaped Pivan worker. Keep the existing worker; use its original session to inspect or explicitly close it when safe. If its UI was lost, preserve the work and inspect lifecycle diagnostics rather than launching another worker.";

pub(crate) struct Ownership {
    root: PathBuf,
    locks: Mutex<HashMap<String, File>>,
}

impl Ownership {
    pub(super) fn acquire(root: &Path, rpc: &str) -> Result<Arc<Self>, String> {
        fs::create_dir_all(root).map_err(|_| "Cannot prepare native ownership directory")?;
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
        // Existing hard-link aliases also share an inode. No transcript bytes are changed.
        match fs::metadata(&canonical) {
            Ok(meta) if meta.is_file() => keys.push(format!("inode:{}:{}", meta.dev(), meta.ino())),
            Ok(_) => return Err("Session identity is not a regular file".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err("Cannot verify session identity; Resume refused".into()),
        }
        self.reserve(&keys)
    }

    pub(super) fn task(&self, path: &Path) -> Result<(), String> {
        let canonical = path
            .canonicalize()
            .map_err(|_| "Cannot verify task identity; start refused")?;
        self.reserve(&[format!("task:{}", canonical.display())])
    }

    fn reserve(&self, keys: &[String]) -> Result<(), String> {
        let mut held = self
            .locks
            .lock()
            .map_err(|_| "Native ownership lock unavailable")?;
        let mut added = Vec::new();
        for key in keys {
            let digest = format!("{:x}", Sha256::digest(key.as_bytes()));
            if held.contains_key(&digest) {
                continue;
            }
            // Never unlink lock files: replacing a locked inode could admit a second owner.
            let file = OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(self.root.join(&digest))
                .map_err(|_| "Cannot verify native ownership; start refused")?;
            // Each open has its own lock description, including concurrent starts in this app.
            if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
                return Err(OWNED.into());
            }
            added.push((digest, file));
        }
        held.extend(added);
        Ok(())
    }

    /// Startup claims survive native-app loss while the spawned worker still owns its FDs.
    /// Later identity-change claims remain retained by the native stream until actual reaping.
    pub(super) fn inherit(&self, command: &mut Command) -> Result<(), String> {
        let fds: Vec<_> = self
            .locks
            .lock()
            .map_err(|_| "Native ownership lock unavailable")?
            .values()
            .map(AsRawFd::as_raw_fd)
            .collect();
        // Only async-signal-safe fcntl calls run between fork and exec. Parent FD flags stay intact.
        unsafe {
            command.pre_exec(move || {
                for fd in &fds {
                    let flags = libc::fcntl(*fd, libc::F_GETFD);
                    if flags < 0 || libc::fcntl(*fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                Ok(())
            });
        }
        Ok(())
    }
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
                .map_err(|_| "Cannot verify session parent; Resume refused")?;
            Ok(parent.join(path.file_name().ok_or("Missing session filename")?))
        }
        Err(_) => Err("Cannot verify session identity; Resume refused".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Stdio;
    use std::sync::Barrier;

    #[test]
    fn aliases_and_tasks_refuse_without_touching_transcript_then_release() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("session.jsonl");
        fs::write(&file, "retained transcript\n").unwrap();
        let alias = tmp.path().join("alias.jsonl");
        std::os::unix::fs::symlink(&file, &alias).unwrap();
        let hard = tmp.path().join("hard.jsonl");
        fs::hard_link(&file, &hard).unwrap();
        let root = tmp.path().join("locks");
        let owner = Ownership::acquire(&root, "first").unwrap();
        owner.transcript(&file).unwrap();
        owner.task(tmp.path()).unwrap();
        let other = Ownership::acquire(&root, "second").unwrap();
        assert!(other
            .transcript(&alias)
            .unwrap_err()
            .contains("already has"));
        assert!(other.transcript(&hard).is_err());
        assert!(other.task(tmp.path()).is_err());
        other
            .transcript(&tmp.path().join("unrelated.jsonl"))
            .unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "retained transcript\n");
        drop(owner);
        other.transcript(&alias).unwrap();
        other.task(tmp.path()).unwrap();
    }

    #[test]
    fn concurrent_admission_has_one_owner_and_no_time_based_expiry() {
        let tmp = tempfile::tempdir().unwrap();
        let barrier = Arc::new(Barrier::new(8));
        let threads: Vec<_> = (0..8)
            .map(|index| {
                let root = tmp.path().join("locks");
                let path = tmp.path().join("session.jsonl");
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    let owner = Ownership::acquire(&root, &index.to_string()).unwrap();
                    barrier.wait();
                    let admitted = owner.transcript(&path).is_ok();
                    barrier.wait(); // All contenders finish while the winner still owns its lease.
                    admitted
                })
            })
            .collect();
        assert_eq!(
            threads
                .into_iter()
                .map(|thread| thread.join().unwrap())
                .filter(|admitted| *admitted)
                .count(),
            1
        );
    }

    #[test]
    fn child_retains_startup_claim_after_parent_handle_loss_until_real_exit() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("locks");
        let path = tmp.path().join("session.jsonl");
        let owner = Ownership::acquire(&root, "owner").unwrap();
        owner.transcript(&path).unwrap();
        let mut command = Command::new("/bin/cat");
        command.stdin(Stdio::piped()).stdout(Stdio::null());
        owner.inherit(&mut command).unwrap();
        let mut child = command.spawn().unwrap();
        drop(owner);
        let contender = Ownership::acquire(&root, "contender").unwrap();
        assert!(contender.transcript(&path).is_err());
        child.kill().unwrap();
        child.wait().unwrap();
        contender.transcript(&path).unwrap();
    }

    #[test]
    fn uncertain_identity_fails_closed() {
        let tmp = tempfile::tempdir().unwrap();
        let lease = Ownership::acquire(&tmp.path().join("locks"), "owner").unwrap();
        assert!(lease.transcript(Path::new("relative.jsonl")).is_err());
        let alias = tmp.path().join("dangling.jsonl");
        std::os::unix::fs::symlink(tmp.path().join("missing"), &alias).unwrap();
        assert!(lease.transcript(&alias).is_err());
        assert!(lease.transcript(tmp.path()).is_err());
    }
}
