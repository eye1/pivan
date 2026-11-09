//! Optional display-only epic association. Never transcript mutation or execution authority.
#[cfg(test)]
mod tests;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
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
    device: u64,
    inode: u64,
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
            device: meta.dev(),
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
        hash.update(self.device.to_le_bytes());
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

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope {
    schema_version: u32,
    identity: Identity,
    generation: u64,
    epic_id: Option<String>,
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
fn load(root: &Path, identity: &Identity) -> Result<Option<Envelope>, String> {
    check_root(root)?;
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(root.join(identity.filename()))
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
    let saved: Envelope =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid grouping metadata")?;
    if saved.schema_version != 1 || saved.identity != *identity || saved.generation == 0 {
        return Err("Unsupported or inconsistent grouping metadata".into());
    }
    Ok(Some(saved))
}
fn save(
    root: &Path,
    identity: &Identity,
    generation: u64,
    epic: Option<&str>,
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
    if epic.is_some_and(|epic| !valid_epic(&identity.workspace, epic)) {
        return Err("Unknown grouping epic".into());
    }
    if let Some(saved) = load(root, identity)? {
        if saved.generation >= generation {
            return if saved.epic_id.as_deref() == epic && saved.generation == generation {
                Ok(())
            } else {
                Err("Superseded grouping writer".into())
            };
        }
    }
    check_root(root)?;
    let bytes = serde_json::to_vec(&Envelope {
        schema_version: 1,
        identity: identity.clone(),
        generation,
        epic_id: epic.map(str::to_owned),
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
    generation: u64,
    published: Option<(String, Option<String>)>,
}
impl LiveGrouping {
    pub(crate) fn context(&mut self, epic: Option<String>, explicit: bool) {
        if (explicit || self.desired.is_some()) && self.desired.as_ref() != Some(&epic) {
            self.desired = Some(epic);
            self.generation = generation();
            self.published = None;
        }
    }
    pub(crate) fn invalidate(&mut self) {
        self.desired = None;
        self.published = None;
    }
    pub(crate) fn observe(&mut self, workspace: &str, path: &str) -> Result<(), String> {
        let Some(epic) = &self.desired else {
            return Ok(());
        };
        let key = (path.to_owned(), epic.clone());
        if self.published.as_ref() == Some(&key) {
            return Ok(());
        }
        let identity = Identity::read(Path::new(path), Path::new(workspace))?;
        // An authoritative invalid assignment clears the old fallback, never guesses.
        let epic = epic
            .as_deref()
            .filter(|epic| valid_epic(&identity.workspace, epic));
        save(&root()?, &identity, self.generation, epic)?;
        self.published = Some(key);
        Ok(())
    }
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
        serde_json::json!({"workspaceRoot": identity.workspace, "epicId": epic})
    }))
}
