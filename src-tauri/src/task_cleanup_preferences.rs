//! Installation-wide cleanup settings. Reads/saves never schedule maintenance.
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, OpenOptions},
    io::{Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

static LOCK: Mutex<()> = Mutex::new(());
static NEXT: AtomicU64 = AtomicU64::new(1);
const MAX_SECONDS: u64 = 87600 * 3600;
const MAX_REVISION: u64 = 9_007_199_254_740_991;
const LIMIT: u64 = 65536;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Policy {
    worktree_seconds: u64,
    disposable_scratch_seconds: u64,
    evidence_scratch_seconds: u64,
    origin_branch_seconds: u64,
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            worktree_seconds: 21600,
            disposable_scratch_seconds: 21600,
            evidence_scratch_seconds: 604800,
            origin_branch_seconds: 604800,
        }
    }
}
impl Policy {
    fn validate(&self) -> Result<(), String> {
        for seconds in [
            self.worktree_seconds,
            self.disposable_scratch_seconds,
            self.evidence_scratch_seconds,
            self.origin_branch_seconds,
        ] {
            if !(3600..=MAX_SECONDS).contains(&seconds) || seconds % 3600 != 0 {
                return Err("Cleanup periods must be whole hours from 1 to 87600".into());
            }
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preference {
    revision: u64,
    policy: Policy,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    schema_version: u32,
    revision: u64,
    policy: Policy,
    #[serde(flatten)]
    unrelated: BTreeMap<String, serde_json::Value>,
}
impl Default for Saved {
    fn default() -> Self {
        Self {
            schema_version: 1,
            revision: 0,
            policy: Policy::default(),
            unrelated: BTreeMap::new(),
        }
    }
}
fn path() -> Result<PathBuf, String> {
    crate::workspace_ops::pivan_app_support_dir()
        .filter(|p| p.is_absolute())
        .map(|p| p.join("task-cleanup.json"))
        .ok_or("Cleanup settings storage unavailable".into())
}
fn read(path: &Path) -> Result<Saved, String> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && !path.is_symlink() => {
            return Ok(Saved::default())
        }
        Err(_) => return Err("Cannot read cleanup settings; saved policy was not replaced".into()),
    };
    let metadata = file
        .metadata()
        .map_err(|_| "Cannot inspect cleanup settings")?;
    if !metadata.is_file() || metadata.len() > LIMIT {
        return Err("Invalid or oversized cleanup settings file".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read cleanup settings")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Oversized cleanup settings file".into());
    }
    let saved: Saved = serde_json::from_slice(&bytes)
        .map_err(|_| "Malformed cleanup settings; repair the saved file before changing periods")?;
    if saved.schema_version != 1 || saved.revision > MAX_REVISION {
        return Err("Unsupported cleanup settings version/revision".into());
    }
    saved.policy.validate()?;
    Ok(saved)
}
fn write(path: &Path, saved: &Saved) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or("Cleanup settings directory unavailable")?;
    fs::create_dir_all(parent).map_err(|_| "Cannot create cleanup settings directory")?;
    let bytes = serde_json::to_vec(saved).map_err(|_| "Cannot encode cleanup settings")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Cleanup settings exceed storage capacity".into());
    }
    let temporary = parent.join(format!(
        ".task-cleanup-{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)
        .map_err(|_| "Cannot stage cleanup settings")?;
    let result = (|| {
        file.write_all(&bytes)
            .and_then(|()| file.sync_all())
            .map_err(|_| "Cannot save cleanup settings")?;
        fs::rename(&temporary, path).map_err(|_| "Cannot commit cleanup settings")
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(String::from)
}
fn snapshot(saved: Saved) -> Preference {
    Preference {
        revision: saved.revision,
        policy: saved.policy,
    }
}
fn save_at(path: &Path, policy: Policy, expected_revision: u64) -> Result<Preference, String> {
    policy.validate()?;
    let mut saved = read(path)?;
    if saved.revision != expected_revision {
        return Err("Cleanup settings changed; reload before saving".into());
    }
    saved.revision = saved
        .revision
        .checked_add(1)
        .filter(|v| *v <= MAX_REVISION)
        .ok_or("Cleanup settings revision exhausted")?;
    saved.policy = policy;
    write(path, &saved)?;
    Ok(snapshot(saved))
}
pub(crate) fn get() -> Result<Preference, String> {
    let _guard = LOCK
        .lock()
        .map_err(|_| "Cleanup settings lock unavailable")?;
    read(&path()?).map(snapshot)
}
pub(crate) fn save(policy: Policy, expected_revision: u64) -> Result<Preference, String> {
    let _guard = LOCK
        .lock()
        .map_err(|_| "Cleanup settings lock unavailable")?;
    save_at(&path()?, policy, expected_revision)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn absent_read_atomic_save_restart_unknown_fields_and_stale_save() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("task-cleanup.json");
        assert_eq!(read(&path).unwrap().policy, Policy::default());
        assert!(!path.exists());
        let mut saved = Saved::default();
        saved
            .unrelated
            .insert("other".into(), serde_json::json!({"keep": true}));
        write(&path, &saved).unwrap();
        let policy = Policy {
            worktree_seconds: 3600,
            disposable_scratch_seconds: 10800,
            evidence_scratch_seconds: 3600,
            origin_branch_seconds: MAX_SECONDS,
        };
        let acknowledged = save_at(&path, policy.clone(), 0).unwrap();
        assert_eq!(snapshot(read(&path).unwrap()), acknowledged); // fresh disk read, no process cache
        assert_eq!(read(&path).unwrap().unrelated["other"]["keep"], true);
        assert!(save_at(&path, Policy::default(), 0).is_err());
        assert_eq!(read(&path).unwrap().policy, policy);
        fs::write(&path, "broken").unwrap();
        assert!(read(&path).is_err());
        assert!(save_at(&path, Policy::default(), 1).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "broken");
    }
    #[test]
    fn invalid_inputs_and_failed_commit_preserve_acknowledgment() {
        for value in [
            serde_json::json!(true),
            serde_json::json!(3600.0),
            serde_json::json!(-1),
            serde_json::json!("3600"),
        ] {
            let mut policy = serde_json::to_value(Policy::default()).unwrap();
            policy["worktreeSeconds"] = value;
            assert!(serde_json::from_value::<Policy>(policy).is_err());
        }
        for seconds in [0, 1, MAX_SECONDS + 3600] {
            let invalid = Policy {
                worktree_seconds: seconds,
                ..Policy::default()
            };
            assert!(invalid.validate().is_err());
        }
        let dir = tempfile::tempdir().unwrap();
        let blocked = dir.path().join("not-a-directory");
        fs::write(&blocked, "untouched").unwrap();
        assert!(write(&blocked.join("policy.json"), &Saved::default()).is_err());
        assert_eq!(fs::read_to_string(blocked).unwrap(), "untouched");
        let path = dir.path().join("destination");
        fs::create_dir(&path).unwrap();
        assert!(write(&path, &Saved::default()).is_err());
        assert!(path.is_dir());
    }
}
