use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, OpenOptions},
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, OnceLock},
    time::Duration,
};

const LIMIT: u64 = 65536;
static STORAGE_LOCK: Mutex<()> = Mutex::new(());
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
    web_search: bool,
    revision: u64,
    presence: Presence,
    reason: Option<String>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    enabled: bool,
    #[serde(default)]
    web_search: bool,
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
            .map_err(|_e| "Claude Code presence unavailable")?;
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
            .map_err(|_e| "Claude Code presence unavailable")?;
        let (mut current, timeout) = self
            .finished
            .wait_timeout_while(current, Duration::from_secs(2), |value| {
                value.presence == Presence::Checking
            })
            .map_err(|_e| "Claude Code presence unavailable")?;
        if timeout.timed_out() && current.presence == Presence::Checking {
            current.generation += 1;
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
        if cache.check(false, observe_presence).is_err() {
            eprintln!("[claude-code] Could not initialize presence cache");
        }
        cache
    })
}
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
                    if unsafe { libc::access(path.as_ptr(), libc::X_OK) } == 0 {
                        return (Presence::Present, None);
                    }
                }
                uncertain = true;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Ok(_) | Err(_) => uncertain = true,
        }
    }
    if uncertain {
        (Presence::Unknown, Some("Cannot verify an executable Claude Code CLI. Check permissions or PI_CLAUDE_CODE_COMMAND, then Recheck.".into()))
    } else {
        (Presence::Missing, Some("Claude Code CLI not found. Install it separately or set PI_CLAUDE_CODE_COMMAND, then Recheck. Pivan does not install or sign in for you.".into()))
    }
}
fn path() -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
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
        .inspect_err(|e| {
            eprintln!(
                "[claude-code] metadata: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Cannot inspect Claude Code settings")?;
    if !metadata.is_file() || metadata.len() > LIMIT {
        return Err("Invalid or oversized Claude Code settings".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .inspect_err(|e| {
            eprintln!(
                "[claude-code] read settings: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Cannot read Claude Code settings")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Oversized Claude Code settings".into());
    }
    let saved: Saved = serde_json::from_slice(&bytes)
        .inspect_err(|e| {
            eprintln!(
                "[claude-code] parse settings: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| {
            "Malformed Claude Code settings; repair the saved file before changing the choice"
        })?;
    if saved.revision > 9_007_199_254_740_991 {
        return Err("Unsupported Claude Code settings revision".into());
    }
    Ok(saved)
}
#[derive(Clone, Copy)]
struct Switches {
    enabled: bool,
    web_search: bool,
}
fn save_at(
    path: &Path,
    wanted: Switches,
    revision: u64,
    presence: impl FnOnce() -> Result<Presence, String>,
) -> Result<Saved, String> {
    let mut saved = read(path)?;
    if saved.revision != revision {
        return Err("Claude Code settings changed; reload before saving".into());
    }
    let turns_on = (wanted.enabled && !saved.enabled) || (wanted.web_search && !saved.web_search);
    if turns_on && presence()? != Presence::Present {
        return Err("Verify that Claude Code is installed before enabling".into());
    }
    saved.enabled = wanted.enabled;
    saved.web_search = wanted.web_search;
    saved.revision = saved
        .revision
        .checked_add(1)
        .filter(|revision| *revision <= 9_007_199_254_740_991)
        .ok_or("Claude Code settings revision exhausted")?;
    let parent = path
        .parent()
        .ok_or("Claude Code settings directory unavailable")?;
    fs::create_dir_all(parent)
        .inspect_err(|e| {
            eprintln!(
                "[claude-code] create dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Cannot create Claude Code settings directory")?;
    let bytes = serde_json::to_vec(&saved)
        .inspect_err(|e| {
            eprintln!(
                "[claude-code] encode settings: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Cannot encode Claude Code settings")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Claude Code settings exceed storage capacity".into());
    }
    crate::atomic_file::replace(path, &bytes)
        .inspect_err(|e| {
            eprintln!(
                "[claude-code] save settings: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Cannot save Claude Code settings; saved choice was not replaced")?;
    Ok(saved)
}
fn snapshot(saved: Saved) -> Result<Snapshot, String> {
    let (presence, reason) = cache().observation()?;
    Ok(Snapshot {
        enabled: saved.enabled,
        web_search: saved.web_search,
        revision: saved.revision,
        presence,
        reason,
    })
}
pub(crate) fn get() -> Result<Snapshot, String> {
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_e| "Claude Code settings lock unavailable")?;
    snapshot(read(&path()?)?)
}
pub(crate) fn save(
    enabled: bool,
    web_search: bool,
    expected_revision: u64,
) -> Result<Snapshot, String> {
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_e| "Claude Code settings lock unavailable")?;
    let wanted = Switches {
        enabled,
        web_search,
    };
    snapshot(save_at(&path()?, wanted, expected_revision, || {
        Ok(cache().observation()?.0)
    })?)
}
pub(crate) fn recheck() -> Result<Snapshot, String> {
    cache().check(true, observe_presence)?;
    get()
}
pub(crate) fn enabled() -> Result<bool, String> {
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_e| "Claude Code settings lock unavailable")?;
    Ok(read(&path()?)?.enabled)
}
pub(crate) fn web_search_enabled() -> Result<bool, String> {
    let _guard = STORAGE_LOCK
        .lock()
        .map_err(|_e| "Claude Code settings lock unavailable")?;
    Ok(read(&path()?)?.web_search)
}

#[cfg(test)]
mod tests;
