//! App-owned ledger; never writes task metadata or Pi history.
use pivan_domain::ci_notification::Failure;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

const LIMIT: u64 = 8 * 1024 * 1024;
const RECORD_LIMIT: usize = 10_000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Ready {
    pub task: String,
    pub run: String,
    pub history: String,
    pub fingerprint: String,
    pub session_id: String,
    pub name: Option<String>,
    pub owner_pid: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Receipt {
    pub failure: Failure,
    pub state: String,
    pub rpc: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Ledger {
    pub version: u8,
    pub ready: BTreeMap<String, Ready>,
    pub records: BTreeMap<String, Receipt>,
    pub resumes: BTreeMap<String, String>,
}

impl Default for Ledger {
    fn default() -> Self {
        Self {
            version: 1,
            ready: BTreeMap::new(),
            records: BTreeMap::new(),
            resumes: BTreeMap::new(),
        }
    }
}

pub(super) struct Store {
    directory: PathBuf,
    _lock: File,
    pub ledger: Ledger,
}

impl Store {
    pub(super) fn open(directory: &Path) -> Result<Self, String> {
        fs::create_dir_all(directory).map_err(|e| e.to_string())?;
        if fs::symlink_metadata(directory)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("Notification storage cannot be a symlink".into());
        }
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(directory.join("ledger.lock"))
            .map_err(|e| e.to_string())?;
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("Notification ledger busy; defer to next observation".into());
        }
        let path = directory.join("ledger.json");
        let ledger = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&path)
        {
            Ok(file) => {
                if file.metadata().map_err(|e| e.to_string())?.len() > LIMIT {
                    return Err(
                        "Notification ledger capacity reached; refusing to evict receipts".into(),
                    );
                }
                serde_json::from_reader(file.take(LIMIT))
                    .map_err(|e| format!("Invalid notification ledger: {e}"))?
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ledger::default(),
            Err(e) => return Err(e.to_string()),
        };
        if ledger.version != 1 {
            return Err("Unsupported notification ledger version".into());
        }
        Ok(Self {
            directory: directory.into(),
            _lock: lock,
            ledger,
        })
    }

    pub(super) fn save(&self) -> Result<(), String> {
        if self.ledger.records.len() + self.ledger.ready.len() + self.ledger.resumes.len()
            > RECORD_LIMIT
        {
            return Err(
                "Notification ledger capacity reached; refusing to evict replay protection".into(),
            );
        }
        let bytes = serde_json::to_vec(&self.ledger).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("Notification ledger byte capacity reached".into());
        }
        if fs::read(self.directory.join("ledger.json")).ok().as_deref() == Some(bytes.as_slice()) {
            return Ok(());
        }
        let mut temporary =
            tempfile::NamedTempFile::new_in(&self.directory).map_err(|e| e.to_string())?;
        temporary
            .write_all(&bytes)
            .and_then(|()| temporary.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        temporary
            .persist(self.directory.join("ledger.json"))
            .map_err(|e| e.to_string())?;
        File::open(&self.directory)
            .and_then(|f| f.sync_all())
            .map_err(|e| e.to_string())
    }

    pub(super) fn queue(&mut self, failure: Failure) -> bool {
        let key = failure.key();
        if let Some(existing) = self.ledger.records.get_mut(&key) {
            if !matches!(existing.state.as_str(), "queued" | "suppressed") {
                return false;
            }
            existing.state = "queued".into();
            existing.failure = failure;
        } else {
            self.ledger.records.insert(
                key,
                Receipt {
                    failure,
                    state: "queued".into(),
                    rpc: None,
                },
            );
        }
        true
    }

    /// Persist before any effect; a surviving claim is uncertain, never retryable.
    pub(super) fn claim(&mut self, key: &str, rpc: &str) -> Result<(), String> {
        let record = self
            .ledger
            .records
            .get_mut(key)
            .ok_or("Missing notification record")?;
        if record.state != "queued" {
            return Err("Notification already claimed".into());
        }
        record.state = "claimed".into();
        record.rpc = Some(rpc.into());
        // One attested history position permits one attempt, even if Pi has not flushed new history yet.
        self.ledger.ready.remove(&record.failure.candidate.history);
        self.save()
    }

    pub(super) fn finish(&mut self, key: &str, state: &str) -> Result<(), String> {
        let record = self
            .ledger
            .records
            .get_mut(key)
            .ok_or("Missing notification record")?;
        record.state = state.into();
        self.save()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pivan_domain::ci_notification::Candidate;
    fn failure(attempt: u64) -> Failure {
        Failure {
            candidate: Candidate {
                workspace: "/w".into(),
                task: "/w/t".into(),
                task_id: "T0001".into(),
                run: "r".into(),
                history: "/h".into(),
                repository: "a/b".into(),
                workflow: serde_json::json!({"name":"CI"}),
                checks: Vec::new(),
                run_id: 1,
                head: "abc".into(),
                conclusion: "failure".into(),
            },
            attempt,
            url: "https://github.com/a/b/actions/runs/1".into(),
        }
    }
    #[test]
    fn actual_disk_claim_survives_restart_and_coalesces_attempts() {
        let root = tempfile::tempdir().unwrap();
        let item = failure(1);
        let mut store = Store::open(root.path()).unwrap();
        assert!(store.queue(item.clone()));
        assert!(store.queue(item.clone()));
        assert_eq!(store.ledger.records.len(), 1);
        store.claim(&item.key(), "rpc").unwrap();
        drop(store);
        let mut recovered = Store::open(root.path()).unwrap();
        assert!(!recovered.queue(item.clone()));
        assert_eq!(recovered.ledger.records[&item.key()].state, "claimed");
        assert!(recovered.queue(failure(2)));
        recovered.finish(&item.key(), "accepted").unwrap();
        drop(recovered);
        assert_eq!(
            Store::open(root.path()).unwrap().ledger.records[&item.key()].state,
            "accepted"
        );
    }
    #[test]
    fn concurrent_open_cannot_claim_and_corruption_does_not_reset() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let other_root = root.path().to_owned();
        assert!(
            std::thread::spawn(move || Store::open(&other_root).is_err())
                .join()
                .unwrap()
        );
        drop(store);
        fs::write(root.path().join("ledger.json"), "broken").unwrap();
        assert!(Store::open(root.path()).is_err());
        assert_eq!(
            fs::read_to_string(root.path().join("ledger.json")).unwrap(),
            "broken"
        );
    }
}
