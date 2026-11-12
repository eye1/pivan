//! One shipped, opt-in provider. Presence is not authentication or entitlement.
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, OpenOptions},
    io::{Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Condvar, Mutex, OnceLock,
    },
    time::Duration,
};

const LIMIT: u64 = 65536;
static STORAGE_LOCK: Mutex<()> = Mutex::new(());
static NEXT: AtomicU64 = AtomicU64::new(1);
static PRESENCE: OnceLock<Arc<PresenceCache>> = OnceLock::new();

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Presence {
    Checking,
    Present,
    Missing,
    Unknown,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    enabled: bool,
    revision: u64,
    presence: Presence,
    reason: Option<String>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    enabled: bool,
    revision: u64,
    #[serde(flatten)]
    unrelated: BTreeMap<String, serde_json::Value>,
}
struct Observation {
    presence: Presence,
    reason: Option<String>,
    generation: u64,
}
struct PresenceCache {
    value: Mutex<Observation>,
    finished: Condvar,
}
impl PresenceCache {
    fn new() -> Self {
        Self {
            value: Mutex::new(Observation {
                presence: Presence::Unknown,
                reason: None,
                generation: 0,
            }),
            finished: Condvar::new(),
        }
    }
    fn check(
        self: &Arc<Self>,
        explicit: bool,
        probe: impl FnOnce() -> (Presence, Option<String>) + Send + 'static,
    ) -> Result<(), String> {
        let mut current = self
            .value
            .lock()
            .map_err(|_| "Claude Code presence unavailable")?;
        if current.presence == Presence::Checking {
            return Ok(());
        }
        if explicit && current.presence == Presence::Present {
            return Err(
                "Claude Code is already present; Recheck is only available when unavailable".into(),
            );
        }
        current.generation += 1;
        let generation = current.generation;
        current.presence = Presence::Checking;
        current.reason = None;
        let cache = self.clone();
        std::thread::spawn(move || {
            let (presence, reason) = probe();
            if let Ok(mut current) = cache.value.lock() {
                if current.generation == generation {
                    current.presence = presence;
                    current.reason = reason;
                    cache.finished.notify_all();
                }
            }
        });
        Ok(())
    }
    fn observation(&self) -> Result<(Presence, Option<String>), String> {
        let current = self
            .value
            .lock()
            .map_err(|_| "Claude Code presence unavailable")?;
        let (mut current, timeout) = self
            .finished
            .wait_timeout_while(current, Duration::from_secs(2), |value| {
                value.presence == Presence::Checking
            })
            .map_err(|_| "Claude Code presence unavailable")?;
        if timeout.timed_out() && current.presence == Presence::Checking {
            current.generation += 1; // A late observation cannot replace a subsequent explicit check.
            current.presence = Presence::Unknown;
            current.reason =
                Some("Claude Code presence check timed out. Recheck to try again.".into());
        }
        Ok((current.presence.clone(), current.reason.clone()))
    }
}

fn cache() -> &'static Arc<PresenceCache> {
    PRESENCE.get_or_init(|| {
        let cache = Arc::new(PresenceCache::new());
        let _ = cache.check(false, observe_presence);
        cache
    })
}
/// Called once by native setup. No CLI execution, shell profiles, auth or model traffic.
pub(crate) fn initialize() {
    let _ = cache();
}

fn observe_presence() -> (Presence, Option<String>) {
    let command = std::env::var("PI_CLAUDE_CODE_COMMAND")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "claude".into());
    presence_in(&command, &crate::exec_env::startup_safe_augmented_path())
}
fn presence_in(command: &str, path: &str) -> (Presence, Option<String>) {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let candidates: Vec<PathBuf> = if command.contains('/') || command.contains('\\') {
        vec![PathBuf::from(command)]
    } else {
        path.split(':')
            .filter(|dir| !dir.is_empty())
            .map(|dir| Path::new(dir).join(command))
            .collect()
    };
    let mut uncertain = false;
    for candidate in candidates {
        match fs::metadata(&candidate) {
            Ok(metadata) if metadata.is_file() => {
                if let Ok(path) = CString::new(candidate.as_os_str().as_bytes()) {
                    // Match upstream access(X_OK), rather than existence-only executable lookup.
                    if unsafe { libc::access(path.as_ptr(), libc::X_OK) } == 0 {
                        return (Presence::Present, None);
                    }
                }
                uncertain = true;
            }
            Ok(_) => uncertain = true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => uncertain = true,
        }
    }
    if uncertain {
        (Presence::Unknown, Some("Cannot verify an executable Claude Code CLI. Check permissions or PI_CLAUDE_CODE_COMMAND, then Recheck.".into()))
    } else {
        (Presence::Missing, Some("Claude Code CLI not found. Install it separately or set PI_CLAUDE_CODE_COMMAND, then Recheck. Pivan does not install or sign in for you.".into()))
    }
}
fn path() -> Result<PathBuf, String> {
    crate::workspace_ops::pivan_app_support_dir()
        .filter(|p| p.is_absolute())
        .map(|p| p.join("claude-code-subscription.json"))
        .ok_or("Claude Code settings storage unavailable".into())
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
        Err(_) => {
            return Err("Cannot read Claude Code settings; saved choice was not replaced".into())
        }
    };
    let metadata = file
        .metadata()
        .map_err(|_| "Cannot inspect Claude Code settings")?;
    if !metadata.is_file() || metadata.len() > LIMIT {
        return Err("Invalid or oversized Claude Code settings".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read Claude Code settings")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Oversized Claude Code settings".into());
    }
    let saved: Saved = serde_json::from_slice(&bytes).map_err(|_| {
        "Malformed Claude Code settings; repair the saved file before changing the choice"
    })?;
    if saved.revision > 9_007_199_254_740_991 {
        return Err("Unsupported Claude Code settings revision".into());
    }
    Ok(saved)
}
fn save_at(path: &Path, enabled: bool, revision: u64) -> Result<Saved, String> {
    let mut saved = read(path)?;
    if saved.revision != revision {
        return Err("Claude Code settings changed; reload before saving".into());
    }
    saved.enabled = enabled;
    saved.revision = saved
        .revision
        .checked_add(1)
        .filter(|revision| *revision <= 9_007_199_254_740_991)
        .ok_or("Claude Code settings revision exhausted")?;
    let parent = path
        .parent()
        .ok_or("Claude Code settings directory unavailable")?;
    fs::create_dir_all(parent).map_err(|_| "Cannot create Claude Code settings directory")?;
    let bytes = serde_json::to_vec(&saved).map_err(|_| "Cannot encode Claude Code settings")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Claude Code settings exceed storage capacity".into());
    }
    let temporary = parent.join(format!(
        ".claude-code-{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)
        .map_err(|_| "Cannot stage Claude Code settings")?;
    let result = file
        .write_all(&bytes)
        .and_then(|()| file.sync_all())
        .and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(|_| "Cannot save Claude Code settings; saved choice was not replaced")?;
    Ok(saved)
}
fn snapshot(saved: Saved) -> Result<Snapshot, String> {
    let (presence, reason) = cache().observation()?;
    Ok(Snapshot {
        enabled: saved.enabled,
        revision: saved.revision,
        presence,
        reason,
    })
}
pub(crate) fn get() -> Result<Snapshot, String> {
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_| "Claude Code settings lock unavailable")?;
    snapshot(read(&path()?)?)
}
pub(crate) fn save(enabled: bool, expected_revision: u64) -> Result<Snapshot, String> {
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_| "Claude Code settings lock unavailable")?;
    if enabled && cache().observation()?.0 != Presence::Present {
        return Err("Verify that Claude Code is installed before enabling".into());
    }
    snapshot(save_at(&path()?, enabled, expected_revision)?)
}
pub(crate) fn recheck() -> Result<Snapshot, String> {
    cache().check(true, observe_presence)?;
    get()
}
/// Launch reads only the saved choice, never the presence observer or authentication.
pub(crate) fn enabled() -> Result<bool, String> {
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_| "Claude Code settings lock unavailable")?;
    Ok(read(&path()?)?.enabled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    #[test]
    fn storage_default_restart_unknown_fields_stale_save_and_malformed() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("choice.json");
        assert!(!read(&path).unwrap().enabled);
        assert!(!path.exists());
        fs::write(
            &path,
            r#"{"enabled":false,"revision":0,"other":{"keep":true}}"#,
        )
        .unwrap();
        let saved = save_at(&path, true, 0).unwrap();
        assert!(saved.enabled && read(&path).unwrap().enabled);
        assert_eq!(saved.unrelated["other"]["keep"], true);
        assert!(save_at(&path, false, 0).is_err());
        assert!(!save_at(&path, false, 1).unwrap().enabled);
        fs::write(&path, "broken").unwrap();
        assert!(save_at(&path, false, 2).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "broken");
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(directory.path().join("absent"), &path).unwrap();
        assert!(read(&path).is_err());
    }
    #[test]
    fn presence_executable_override_spaces_permissions_and_absence() {
        let directory = tempfile::tempdir().unwrap();
        let binary = directory.path().join("Claude with spaces");
        fs::write(&binary, "not executed").unwrap();
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(
            presence_in(binary.to_str().unwrap(), "").0,
            Presence::Unknown
        );
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(
            presence_in(binary.to_str().unwrap(), "").0,
            Presence::Present
        );
        assert_eq!(
            presence_in("Claude with spaces", directory.path().to_str().unwrap()).0,
            Presence::Present
        );
        assert_eq!(
            presence_in("missing", directory.path().to_str().unwrap()).0,
            Presence::Missing
        );
        assert_eq!(
            presence_in("/missing/override", directory.path().to_str().unwrap()).0,
            Presence::Missing
        );
    }
    #[test]
    fn timed_out_startup_cannot_overwrite_a_new_explicit_observation() {
        let cache = Arc::new(PresenceCache::new());
        let (release, held) = std::sync::mpsc::channel();
        cache
            .check(false, move || {
                held.recv().unwrap();
                (Presence::Missing, Some("old result".into()))
            })
            .unwrap();
        assert_eq!(cache.observation().unwrap().0, Presence::Unknown);
        cache.check(true, || (Presence::Present, None)).unwrap();
        assert_eq!(cache.observation().unwrap().0, Presence::Present);
        release.send(()).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while Arc::strong_count(&cache) > 1 {
            assert!(
                std::time::Instant::now() < deadline,
                "fixture observer did not settle"
            );
            std::thread::yield_now();
        }
        assert_eq!(cache.observation().unwrap().0, Presence::Present);
    }

    #[test]
    fn shared_check_coalesces_and_does_not_probe_on_reads_or_positive_recheck() {
        let cache = Arc::new(PresenceCache::new());
        let (send, receive) = std::sync::mpsc::channel();
        cache
            .check(false, move || {
                receive.recv().unwrap();
                (Presence::Present, None)
            })
            .unwrap();
        cache.check(true, || panic!("overlapping probe")).unwrap();
        send.send(()).unwrap();
        assert_eq!(cache.observation().unwrap().0, Presence::Present);
        assert_eq!(cache.observation().unwrap().0, Presence::Present);
        assert!(cache.check(true, || panic!("positive recheck")).is_err());
    }
}
