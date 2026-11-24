//! Optional display-only epic association. Never transcript mutation or execution authority.
#[cfg(test)]
mod tests;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

static DISK: Mutex<()> = Mutex::new(());
static NEXT: AtomicU64 = AtomicU64::new(0);
const LIMIT: u64 = 8192;
const MAX_SIDECARS: usize = 100_000;

pub(crate) fn generation() -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_micros() as u64;
    NEXT.fetch_max(now, Ordering::SeqCst);
    NEXT.fetch_add(1, Ordering::SeqCst) + 1
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Identity {
    transcript: PathBuf,
    workspace: PathBuf,
    header_id: String,
    inode: u64,
}
/// Historical sidecars also recorded the OS device number. It is read as evidence only:
/// devices are renumbered by reboot/remount and never decide whether a grouping applies.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedIdentity {
    transcript: PathBuf,
    workspace: PathBuf,
    header_id: String,
    #[serde(default)]
    #[allow(dead_code)]
    device: Option<u64>,
    inode: u64,
}
impl SavedIdentity {
    fn is(&self, identity: &Identity) -> bool {
        self.transcript == identity.transcript
            && self.workspace == identity.workspace
            && self.header_id == identity.header_id
            && self.inode == identity.inode
    }
}
impl Identity {
    fn read(path: &Path, workspace: &Path) -> Result<Self, String> {
        if !path.is_absolute() || !workspace.is_absolute() {
            return Err("Nonabsolute grouping identity".into());
        }
        let transcript = path
            .canonicalize()
            .map_err(|_| "Grouping history unavailable")?;
        if fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return Err("Grouping history alias refused".into());
        }
        let workspace = workspace
            .canonicalize()
            .map_err(|_| "Grouping workspace unavailable")?;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&transcript)
            .map_err(|_| "Grouping history unavailable")?;
        let meta = file
            .metadata()
            .map_err(|_| "Grouping identity unavailable")?;
        if !meta.is_file() {
            return Err("Grouping history is not a regular file".into());
        }
        let mut header = String::new();
        BufReader::new(file.take(LIMIT))
            .read_line(&mut header)
            .map_err(|_| "Grouping header read failed")?;
        if !header.ends_with('\n') {
            return Err("Grouping header exceeds bound".into());
        }
        let value: Value = serde_json::from_str(&header).map_err(|_| "Invalid grouping header")?;
        let id = value["id"]
            .as_str()
            .filter(|id| !id.is_empty() && id.len() <= 256)
            .ok_or("Missing grouping header ID")?;
        if value["type"] != "session"
            || value["cwd"]
                .as_str()
                .and_then(|cwd| Path::new(cwd).canonicalize().ok())
                .as_ref()
                != Some(&workspace)
        {
            return Err("Foreign grouping history".into());
        }
        Ok(Self {
            transcript,
            workspace,
            header_id: id.into(),
            inode: meta.ino(),
        })
    }
    fn filename(&self) -> String {
        let mut hash = Sha256::new();
        for field in [
            self.transcript.as_os_str().as_encoded_bytes(),
            self.workspace.as_os_str().as_encoded_bytes(),
            self.header_id.as_bytes(),
        ] {
            hash.update((field.len() as u64).to_le_bytes());
            hash.update(field);
        }
        hash.update(self.inode.to_le_bytes());
        format!("{:x}.json", hash.finalize())
    }
    /// Pre-T1754 name, which also hashed the saved device number.
    fn legacy_filename(&self, device: u64) -> String {
        let mut hash = Sha256::new();
        for field in [
            self.transcript.as_os_str().as_encoded_bytes(),
            self.workspace.as_os_str().as_encoded_bytes(),
            self.header_id.as_bytes(),
        ] {
            hash.update((field.len() as u64).to_le_bytes());
            hash.update(field);
        }
        hash.update(device.to_le_bytes());
        hash.update(self.inode.to_le_bytes());
        format!("{:x}.json", hash.finalize())
    }
    fn revalidate(&self) -> Result<(), String> {
        if Self::read(&self.transcript, &self.workspace)? != *self {
            return Err("Grouping history replaced".into());
        }
        Ok(())
    }
}

use pivan_domain::pi_history::PiSessionDisplayType as DisplayType;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    schema_version: u32,
    identity: Identity,
    generation: u64,
    epic_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    display_type: Option<DisplayType>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedEnvelope {
    schema_version: u32,
    identity: SavedIdentity,
    generation: u64,
    epic_id: Option<String>,
    #[serde(default)]
    display_type: Option<DisplayType>,
}

pub(crate) fn valid_epic(workspace: &Path, epic: &str) -> bool {
    epic.len() == 5
        && epic.starts_with('E')
        && epic[1..].bytes().all(|c| c.is_ascii_digit())
        && fs::read_dir(workspace.join("epics")).is_ok_and(|entries| {
            entries.flatten().any(|entry| {
                entry.file_type().is_ok_and(|kind| kind.is_dir())
                    && entry
                        .file_name()
                        .to_str()
                        .is_some_and(|name| name.starts_with(&format!("{epic}-")))
            })
        })
}
fn root() -> Result<PathBuf, String> {
    Ok(crate::pi_history::pi_agent_dir()?.join("pivan-session-groups"))
}
fn check_root(root: &Path) -> Result<(), String> {
    match fs::symlink_metadata(root) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err("Grouping directory unavailable or aliased".into()),
    }
}
fn read_saved(path: &Path) -> Result<Option<SavedEnvelope>, String> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Grouping metadata unavailable".into()),
    };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("Grouping metadata is not a regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Grouping read failed")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Grouping metadata exceeds bound".into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| "Invalid grouping metadata".into())
}
fn consistent(saved: &SavedEnvelope, identity: &Identity) -> bool {
    matches!(saved.schema_version, 1 | 2)
        && !(saved.schema_version == 1 && saved.display_type.is_some())
        && saved.identity.is(identity)
        && saved.generation != 0
}
/// Historical sidecars are named by a hash that included the saved device. A bounded
/// directory scan finds the one record for the same transcript/workspace/header/inode.
fn legacy(root: &Path, identity: &Identity) -> Result<Option<SavedEnvelope>, String> {
    let paths = fs::read_dir(root)
        .map_err(|_| "Grouping directory unavailable")?
        .map(|entry| {
            entry
                .map(|entry| entry.path())
                .map_err(|_| "Grouping directory unavailable".to_owned())
        });
    legacy_candidates(identity, paths)
}
fn legacy_candidates(
    identity: &Identity,
    paths: impl IntoIterator<Item = Result<PathBuf, String>>,
) -> Result<Option<SavedEnvelope>, String> {
    let mut found = None;
    for (seen, path) in paths.into_iter().enumerate() {
        if seen >= MAX_SIDECARS {
            return Err("Grouping metadata inventory exceeds bound".into());
        }
        let path = path?;
        if path.extension().is_none_or(|ext| ext != "json") {
            continue;
        }
        let Ok(Some(saved)) = read_saved(&path) else {
            continue; // Unrelated or malformed neighbours are preserved untouched.
        };
        let named = saved.identity.device.is_some_and(|device| {
            path.file_name()
                .is_some_and(|name| *name == *identity.legacy_filename(device))
        });
        if named && saved.identity.is(identity) {
            if found.is_some() {
                return Err(
                    "Conflicting grouping metadata for one history; reconcile exact sidecars"
                        .into(),
                );
            }
            found = Some(saved);
        }
    }
    Ok(found)
}
fn load(root: &Path, identity: &Identity) -> Result<Option<SavedEnvelope>, String> {
    load_indexed(root, identity, None)
}
fn load_indexed(
    root: &Path,
    identity: &Identity,
    candidates: Option<Vec<PathBuf>>,
) -> Result<Option<SavedEnvelope>, String> {
    check_root(root)?;
    let saved = match read_saved(&root.join(identity.filename()))? {
        Some(saved) => Some(saved),
        None if root.exists() => match candidates {
            Some(paths) => legacy_candidates(identity, paths.into_iter().map(Ok))?,
            None => legacy(root, identity)?,
        },
        None => None,
    };
    match saved {
        Some(saved) if !consistent(&saved, identity) => {
            Err("Unsupported or inconsistent grouping metadata".into())
        }
        other => Ok(other),
    }
}
fn save(
    root: &Path,
    identity: &Identity,
    generation: u64,
    epic: Option<Option<&str>>,
    display_type: Option<DisplayType>,
) -> Result<(), String> {
    let _disk = DISK.lock().map_err(|_| "Grouping storage busy")?;
    check_root(root)?;
    fs::create_dir_all(root).map_err(|_| "Grouping directory unavailable")?;
    let directory = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(root)
        .map_err(|_| "Grouping directory unavailable")?;
    // Directory-inode flock serializes compare/publish across app processes too.
    if unsafe { libc::flock(directory.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err("Grouping storage busy".into());
    }
    identity.revalidate()?;
    if epic
        .flatten()
        .is_some_and(|epic| !valid_epic(&identity.workspace, epic))
    {
        return Err("Unknown grouping epic".into());
    }
    let saved = load(root, identity)?;
    // Absent knowledge preserves the prior fact, including explicit ordinary type.
    let epic_id = epic
        .map(|value| value.map(str::to_owned))
        .unwrap_or_else(|| saved.as_ref().and_then(|value| value.epic_id.clone()));
    let display_type = display_type.or_else(|| saved.as_ref().and_then(|value| value.display_type));
    if let Some(saved) = &saved {
        if saved.generation >= generation {
            return if saved.epic_id == epic_id
                && saved.display_type == display_type
                && saved.generation == generation
            {
                Ok(())
            } else {
                Err("Superseded grouping writer".into())
            };
        }
    }
    check_root(root)?;
    // v2 fences older strict v1 writers: their load refuses before replacement.
    let bytes = serde_json::to_vec(&Envelope {
        schema_version: 2,
        identity: identity.clone(),
        generation,
        epic_id,
        display_type,
    })
    .map_err(|_| "Grouping encoding failed")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Grouping metadata exceeds bound".into());
    }
    let mut file =
        tempfile::NamedTempFile::new_in(root).map_err(|_| "Grouping preparation failed")?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "Grouping write failed")?;
    identity.revalidate()?;
    file.persist(root.join(identity.filename()))
        .map_err(|_| "Grouping replacement failed")?;
    Ok(())
}

/// One native live owner. Identity commands revoke inherited launch context; only a
/// subsequent explicit context update can bind a newly observed target.
#[derive(Default)]
pub(crate) struct LiveGrouping {
    desired: Option<Option<String>>,
    display_type: Option<DisplayType>,
    generation: u64,
    published: Option<(String, Option<String>)>,
}
impl LiveGrouping {
    pub(crate) fn display_type(&mut self, display_type: Option<DisplayType>) {
        if self.display_type != display_type {
            self.display_type = display_type;
            self.generation = generation();
            self.published = None;
        }
    }
    pub(crate) fn context(&mut self, epic: Option<String>, explicit: bool) {
        if (explicit || self.desired.is_some()) && self.desired.as_ref() != Some(&epic) {
            self.desired = Some(epic);
            self.generation = generation();
            self.published = None;
        }
    }
    pub(crate) fn invalidate(&mut self) {
        self.desired = None;
        self.display_type = None;
        self.published = None;
    }
    pub(crate) fn observe(&mut self, workspace: &str, path: &str) -> Result<(), String> {
        if self.desired.is_none() && self.display_type.is_none() {
            return Ok(());
        }
        let key = (path.to_owned(), self.desired.clone().flatten());
        if self.published.as_ref() == Some(&key) {
            return Ok(());
        }
        let identity = Identity::read(Path::new(path), Path::new(workspace))?;
        // An authoritative invalid assignment clears the old fallback, never guesses.
        let epic = self.desired.as_ref().map(|epic| {
            epic.as_deref()
                .filter(|epic| valid_epic(&identity.workspace, epic))
        });
        save(
            &root()?,
            &identity,
            self.generation,
            epic,
            self.display_type,
        )?;
        self.published = Some(key);
        Ok(())
    }
}

/// Inventory optional sidecars once, then validate only relevant exact histories.
/// No catalog/header ID is trusted as a replacement for the current file header.
/// Unusable optional evidence stays diagnostic, just like selected-history recovery.
pub(crate) fn picker_epics(
    root: &Path,
    workspace: &Path,
    paths: &HashSet<PathBuf>,
    cancelled: &dyn Fn() -> bool,
) -> Result<HashMap<PathBuf, String>, String> {
    let mut candidates: HashMap<PathBuf, Vec<PathBuf>> = HashMap::new();
    let mut unusable = 0;
    let inventory = (|| -> Result<(), String> {
        check_root(root)?;
        let entries = match fs::read_dir(root) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err("Grouping directory unavailable".into()),
        };
        for (seen, entry) in entries.enumerate() {
            if cancelled() {
                return Err("Session search superseded".into());
            }
            if seen >= MAX_SIDECARS {
                return Err("Grouping metadata inventory exceeds bound".into());
            }
            let path = entry.map_err(|_| "Grouping directory unavailable")?.path();
            if path.extension().is_none_or(|ext| ext != "json") {
                continue;
            }
            match read_saved(&path) {
                Ok(Some(saved))
                    if saved.identity.workspace == workspace
                        && paths.contains(&saved.identity.transcript) =>
                {
                    candidates
                        .entry(saved.identity.transcript)
                        .or_default()
                        .push(path);
                }
                Err(_) => unusable += 1,
                _ => {}
            }
        }
        Ok(())
    })();
    if let Err(error) = inventory {
        if cancelled() {
            return Err(error);
        }
        eprintln!("Pivan Resume grouping: {error}");
        return Ok(HashMap::new());
    }
    #[cfg(debug_assertions)]
    eprintln!(
        "PIVAN_RESUME_GROUPING_AUDIT candidates={} max_header_bytes_per_candidate={}",
        candidates.len(),
        2 * LIMIT
    );
    let mut epics = HashMap::new();
    for (path, sidecars) in candidates {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let projection = (|| -> Result<Option<String>, String> {
            let identity = Identity::read(&path, workspace)?;
            let saved = load_indexed(root, &identity, Some(sidecars))?;
            identity.revalidate()?;
            Ok(saved
                .and_then(|saved| saved.epic_id)
                .filter(|epic| valid_epic(workspace, epic)))
        })();
        match projection {
            Ok(Some(epic)) => {
                epics.insert(path, epic);
            }
            Err(_) => unusable += 1,
            _ => {}
        }
    }
    if unusable > 0 {
        eprintln!("Pivan Resume grouping: {unusable} unusable optional records/identities ignored");
    }
    Ok(epics)
}

pub(crate) fn read(path: &Path, workspace: &Path) -> Result<Option<Value>, String> {
    read_from(&root()?, path, workspace)
}
fn read_from(root: &Path, path: &Path, workspace: &Path) -> Result<Option<Value>, String> {
    let identity = Identity::read(path, workspace)?;
    let saved = load(root, &identity)?;
    identity.revalidate()?;
    Ok(saved.map(|saved| {
        let epic = saved
            .epic_id
            .filter(|epic| valid_epic(&identity.workspace, epic));
        let mut fact = serde_json::json!({"workspaceRoot": identity.workspace, "epicId": epic});
        if let Some(display_type) = saved.display_type {
            fact["displayType"] = serde_json::json!(display_type);
        }
        fact
    }))
}
