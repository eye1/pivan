mod sidecar;
#[cfg(test)]
mod tests;
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::task::identity::valid_epic_id;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use sidecar::{load, read_saved, SavedEnvelope};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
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
    let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH);
    let now = u64::try_from(since_epoch.unwrap_or_default().as_micros()).unwrap_or(u64::MAX);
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
impl Identity {
    fn read(path: &Path, workspace: &Path) -> Result<Self, String> {
        if !path.is_absolute() || !workspace.is_absolute() {
            return Err("Nonabsolute grouping identity".into());
        }
        let transcript = path
            .canonicalize()
            .inspect_err(|e| {
                eprintln!(
                    "[session grouping] canonicalize history: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Grouping history unavailable")?;
        if fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return Err("Grouping history alias refused".into());
        }
        let workspace = workspace
            .canonicalize()
            .inspect_err(|e| {
                eprintln!(
                    "[session grouping] canonicalize workspace: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Grouping workspace unavailable")?;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&transcript)
            .inspect_err(|e| {
                eprintln!(
                    "[session grouping] open history: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Grouping history unavailable")?;
        let meta = file
            .metadata()
            .inspect_err(|e| {
                eprintln!(
                    "[session grouping] metadata: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Grouping identity unavailable")?;
        if !meta.is_file() {
            return Err("Grouping history is not a regular file".into());
        }
        let mut header = String::new();
        BufReader::new(file.take(LIMIT))
            .read_line(&mut header)
            .inspect_err(|e| {
                eprintln!(
                    "[session grouping] read header: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Grouping header read failed")?;
        if !header.ends_with('\n') {
            return Err("Grouping header exceeds bound".into());
        }
        let value: Value = serde_json::from_str(&header)
            .inspect_err(|e| {
                eprintln!(
                    "[session grouping] parse header: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Invalid grouping header")?;
        let id = value
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty() && id.len() <= 256)
            .ok_or("Missing grouping header ID")?;
        if value.get("type").and_then(Value::as_str) != Some("session")
            || value
                .get("cwd")
                .and_then(Value::as_str)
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
    #[serde(skip_serializing_if = "Option::is_none")]
    brief_file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    open_questions: Option<u32>,
}

pub(crate) fn valid_epic(workspace: &Path, epic: &str) -> bool {
    epic_folder(workspace, epic).is_some()
}

pub(crate) fn epic_folder(workspace: &Path, epic: &str) -> Option<PathBuf> {
    if !valid_epic_id(epic) {
        return None;
    }
    let prefix = format!("{epic}-");
    fs::read_dir(workspace.join("epics"))
        .ok()?
        .flatten()
        .find(|entry| {
            entry.file_type().is_ok_and(|kind| kind.is_dir())
                && entry
                    .file_name()
                    .to_str()
                    .is_some_and(|name| name.starts_with(&prefix))
        })
        .map(|entry| entry.path())
}
pub(crate) fn root() -> PathBuf {
    crate::pi_history::pi_agent_dir().join("pivan-session-groups")
}
fn check_root(root: &Path) -> Result<(), String> {
    match fs::symlink_metadata(root) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err("Grouping directory unavailable or aliased".into()),
    }
}
enum BriefUpdate<'a> {
    Link(&'a Path, Option<u32>),
    Copy(Option<&'a str>),
}

fn save(
    root: &Path,
    identity: &Identity,
    generation: u64,
    epic: Option<Option<&str>>,
    display_type: Option<DisplayType>,
    brief: Option<BriefUpdate<'_>>,
) -> Result<Option<PathBuf>, String> {
    let _disk = DISK.lock().map_err(|_e| "Grouping storage busy")?;
    check_root(root)?;
    fs::create_dir_all(root)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping] create dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping directory unavailable")?;
    let directory = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(root)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping] open dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping directory unavailable")?;
    let _directory_lock = crate::writer_lock::acquire(
        directory,
        crate::writer_lock::Resource::SessionGrouping,
        std::time::Duration::ZERO,
    )?
    .held()?;
    #[cfg(test)]
    crate::test_support::inherited_writer::after_lock_acquired();
    identity.revalidate()?;
    if epic
        .flatten()
        .is_some_and(|epic| !valid_epic(&identity.workspace, epic))
    {
        return Err("Unknown grouping epic".into());
    }
    let saved = load(root, identity)?;
    let epic_id = epic
        .map(|value| value.map(str::to_owned))
        .unwrap_or_else(|| saved.as_ref().and_then(|value| value.epic_id.clone()));
    let display_type = display_type.or_else(|| saved.as_ref().and_then(|value| value.display_type));
    let saved_questions = saved.as_ref().and_then(|value| value.open_questions);
    let (brief_file, open_questions, linked_path) = match brief {
        Some(BriefUpdate::Link(path, count)) => {
            let (name, path) = validate_brief(&identity.workspace, saved.as_ref(), path)?;
            (Some(name), count.or(saved_questions), Some(path))
        }
        Some(BriefUpdate::Copy(name)) => (name.map(str::to_owned), None, None),
        None => (
            saved.as_ref().and_then(|value| value.brief_file.clone()),
            saved_questions,
            None,
        ),
    };
    if let Some(saved) = &saved {
        if saved.generation >= generation {
            return if saved.epic_id == epic_id
                && saved.display_type == display_type
                && saved.brief_file == brief_file
                && saved.open_questions == open_questions
                && saved.generation == generation
            {
                Ok(linked_path)
            } else {
                Err("Superseded grouping writer".into())
            };
        }
    }
    persist(
        root,
        Envelope {
            schema_version: 2,
            identity: identity.clone(),
            generation,
            epic_id,
            display_type,
            brief_file,
            open_questions,
        },
    )?;
    Ok(linked_path)
}

fn persist(root: &Path, envelope: Envelope) -> Result<(), String> {
    check_root(root)?;
    let bytes = serde_json::to_vec(&envelope)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping] encode: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping encoding failed")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Grouping metadata exceeds bound".into());
    }
    let mut file = tempfile::NamedTempFile::new_in(root)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping] tempfile: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping preparation failed")?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .inspect_err(|e| {
            eprintln!(
                "[session grouping] write: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping write failed")?;
    envelope.identity.revalidate()?;
    file.persist(root.join(envelope.identity.filename()))
        .map_err(|e| {
            eprintln!(
                "[session grouping] persist: {}",
                sanitize_diagnostic(&e.to_string())
            );
            "Grouping replacement failed"
        })?;
    Ok(())
}

fn validate_brief(
    workspace: &Path,
    saved: Option<&SavedEnvelope>,
    path: &Path,
) -> Result<(String, PathBuf), String> {
    let saved = saved
        .filter(|saved| saved.display_type.is_some_and(DisplayType::is_assistant))
        .ok_or("Only an open or resumed epic assistant can link a brief")?;
    let folder = saved
        .epic_id
        .as_deref()
        .and_then(|epic| epic_folder(workspace, epic))
        .ok_or("Attach this assistant to its epic with pivan-harness session-epic first")?;
    let resolved = path
        .canonicalize()
        .ok()
        .filter(|file| file.is_file())
        .ok_or("Pass the path to an existing file to link a brief")?;
    let name = resolved
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| {
            sidecar::valid_brief_file(name) && resolved.parent() == Some(&folder.join("briefs"))
        })
        .ok_or("Choose a .md file directly inside this epic's briefs/ folder")?;
    Ok((name.into(), resolved))
}

pub(crate) fn link_brief(
    path: &Path,
    workspace: &Path,
    brief: &Path,
    open_questions: Option<u32>,
) -> Result<Option<PathBuf>, String> {
    let identity = Identity::read(path, workspace)?;
    let root = root();
    let linked = save(
        &root,
        &identity,
        generation(),
        None,
        None,
        Some(BriefUpdate::Link(brief, open_questions)),
    )?;
    let confirmed = load(&root, &identity)
        .ok()
        .flatten()
        .filter(|saved| {
            identity.revalidate().is_ok()
                && open_questions.is_none_or(|count| saved.open_questions == Some(count))
        })
        .and_then(|saved| saved.brief_path(&identity.workspace));
    Ok(linked
        .filter(|expected| Some(expected) == confirmed.as_ref())
        .and_then(|path| {
            path.strip_prefix(&identity.workspace)
                .ok()
                .map(|relative| workspace.join(relative))
        }))
}

pub(crate) fn linked_brief(path: &Path, workspace: &Path) -> Option<(PathBuf, Option<u32>)> {
    let identity = Identity::read(path, workspace).ok()?;
    let saved = load(&root(), &identity).ok()??;
    identity.revalidate().ok()?;
    Some((saved.brief_path(workspace)?, saved.open_questions))
}

#[derive(Default)]
pub(crate) struct LiveGrouping {
    desired: Option<Option<String>>,
    copied_epic: Option<Option<String>>,
    copied_brief: Option<Option<String>>,
    display_type: Option<DisplayType>,
    generation: u64,
    published: Option<(String, Option<String>)>,
}
impl LiveGrouping {
    pub(crate) fn recovery_context(&self) -> (Option<DisplayType>, Option<Option<String>>) {
        (
            self.display_type,
            self.desired.as_ref().or(self.copied_epic.as_ref()).cloned(),
        )
    }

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
    pub(crate) fn carry_to_copy(&mut self, workspace: &str, source: Option<&str>) {
        let saved = source.and_then(|path| {
            let read_source = || {
                let identity = Identity::read(Path::new(path), Path::new(workspace))?;
                let saved = load(&root(), &identity)?;
                identity.revalidate()?;
                Ok::<_, String>(saved)
            };
            match read_source() {
                Ok(saved) => saved,
                Err(error) => {
                    eprintln!("[session grouping] {error}");
                    None
                }
            }
        });
        self.copied_epic = Some(saved.as_ref().and_then(|saved| saved.epic_id.clone()));
        self.copied_brief = Some(saved.as_ref().and_then(|saved| saved.brief_file.clone()));
        self.display_type = self
            .display_type
            .or(saved.and_then(|saved| saved.display_type));
        self.generation = generation();
        self.published = None;
    }

    pub(crate) fn invalidate(&mut self) {
        *self = Self::default();
    }

    pub(crate) fn observe(&mut self, workspace: &str, path: &str) -> Result<(), String> {
        let desired = self.desired.as_ref().or(self.copied_epic.as_ref());
        if desired.is_none() && self.display_type.is_none() {
            return Ok(());
        }
        let key = (path.to_owned(), desired.cloned().flatten());
        if self.published.as_ref() == Some(&key) {
            return Ok(());
        }
        let identity = Identity::read(Path::new(path), Path::new(workspace))?;
        let epic = desired.map(|epic| {
            epic.as_deref()
                .filter(|epic| valid_epic(&identity.workspace, epic))
        });
        save(
            &root(),
            &identity,
            self.generation,
            epic,
            self.display_type,
            self.copied_brief
                .as_ref()
                .map(|name| BriefUpdate::Copy(name.as_deref())),
        )?;
        self.copied_brief = None;
        self.published = Some(key);
        Ok(())
    }
}

pub(crate) fn picker_epics(
    root: &Path,
    workspace: &Path,
    paths: &HashSet<PathBuf>,
    cancelled: &dyn Fn() -> bool,
) -> Result<HashMap<PathBuf, String>, String> {
    let mut candidates = HashSet::new();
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
            let path = entry.map_err(|_e| "Grouping directory unavailable")?.path();
            if path.extension().is_none_or(|ext| ext != "json") {
                continue;
            }
            match read_saved(&path) {
                Ok(Some(saved))
                    if saved.identity.workspace == workspace
                        && paths.contains(&saved.identity.transcript) =>
                {
                    candidates.insert(saved.identity.transcript);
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
    let mut epics = HashMap::new();
    for path in candidates {
        if cancelled() {
            return Err("Session search superseded".into());
        }
        let projection = (|| -> Result<Option<String>, String> {
            let identity = Identity::read(&path, workspace)?;
            let saved = load(root, &identity)?;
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

pub(crate) struct SavedEpic {
    pub(crate) file_name: String,
    pub(crate) header_id: String,
    pub(crate) epic_id: Option<String>,
}

pub(crate) fn saved_epics(root: &Path, workspace: &Path) -> Vec<SavedEpic> {
    let mut found = Vec::new();
    let mut unusable = 0;
    let inventory = (|| -> Result<(), String> {
        check_root(root)?;
        let entries = match fs::read_dir(root) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.to_string()),
        };
        for entry in entries.take(MAX_SIDECARS) {
            let path = entry.map_err(|error| error.to_string())?.path();
            if path.extension().is_none_or(|ext| ext != "json") {
                continue;
            }
            match read_saved(&path) {
                Ok(Some(saved)) if saved.identity.workspace != workspace => {}
                Ok(Some(saved)) => match saved.epic_record() {
                    Some(record) => found.push((saved.generation, record)),
                    None => unusable += 1,
                },
                Ok(None) => {}
                Err(_) => unusable += 1,
            }
        }
        Ok(())
    })();
    if let Err(error) = inventory {
        eprintln!(
            "[session grouping] records unavailable: {}",
            sanitize_diagnostic(&error)
        );
    }
    if unusable > 0 {
        eprintln!("[session grouping] {unusable} unusable records skipped");
    }
    found.sort_by_key(|(generation, _)| *generation);
    found.into_iter().map(|(_, record)| record).collect()
}

pub(crate) fn read(path: &Path, workspace: &Path) -> Result<Option<Value>, String> {
    read_from(&root(), path, workspace)
}

pub(crate) struct SavedGrouping {
    pub(crate) display_type: Option<DisplayType>,
    pub(crate) epic_id: Option<String>,
}

pub(crate) fn saved_grouping(
    path: &Path,
    workspace: &Path,
) -> Result<Option<SavedGrouping>, String> {
    let identity = Identity::read(path, workspace)?;
    let saved = load(&root(), &identity)?;
    identity.revalidate()?;
    Ok(saved.map(|saved| SavedGrouping {
        display_type: saved.display_type,
        epic_id: saved
            .epic_id
            .filter(|epic| valid_epic(&identity.workspace, epic)),
    }))
}

pub(crate) fn saved_display_type(path: &Path, workspace: &Path) -> Option<DisplayType> {
    saved_display_type_from(&root(), path, workspace)
}

fn saved_display_type_from(root: &Path, path: &Path, workspace: &Path) -> Option<DisplayType> {
    let identity = Identity::read(path, workspace).ok()?;
    load(root, &identity).ok()??.display_type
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
        if let (Some(display_type), Some(fields)) = (saved.display_type, fact.as_object_mut()) {
            fields.insert("displayType".into(), serde_json::json!(display_type));
        }
        fact
    }))
}
