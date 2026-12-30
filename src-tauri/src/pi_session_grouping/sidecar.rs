use super::{check_root, epic_folder, DisplayType, Identity, SavedEpic, LIMIT};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde::Deserialize;
use std::{
    fs::OpenOptions,
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SavedIdentity {
    pub(super) transcript: PathBuf,
    pub(super) workspace: PathBuf,
    header_id: String,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SavedEnvelope {
    schema_version: u32,
    pub(super) identity: SavedIdentity,
    pub(super) generation: u64,
    pub(super) epic_id: Option<String>,
    #[serde(default)]
    pub(super) display_type: Option<DisplayType>,
    #[serde(default)]
    pub(super) brief_file: Option<String>,
    #[serde(default)]
    pub(super) open_questions: Option<u32>,
}

impl SavedEnvelope {
    fn supported(&self) -> bool {
        self.schema_version == 2 && self.generation != 0
    }

    pub(super) fn epic_record(&self) -> Option<SavedEpic> {
        let file_name = self.identity.transcript.file_name()?.to_str()?;
        self.supported().then(|| SavedEpic {
            file_name: file_name.to_owned(),
            header_id: self.identity.header_id.clone(),
            epic_id: self.epic_id.clone(),
        })
    }

    pub(super) fn brief_path(&self, workspace: &Path) -> Option<PathBuf> {
        let name = self
            .brief_file
            .as_deref()
            .filter(|name| valid_brief_file(name))?;
        if !self.display_type.is_some_and(DisplayType::is_assistant) {
            return None;
        }
        Some(
            epic_folder(workspace, self.epic_id.as_deref()?)?
                .join("briefs")
                .join(name),
        )
    }
}

pub(super) fn valid_brief_file(name: &str) -> bool {
    let path = Path::new(name);
    path.file_name() == Some(path.as_os_str()) && path.extension().is_some_and(|ext| ext == "md")
}

pub(super) fn read_saved(path: &Path) -> Result<Option<SavedEnvelope>, String> {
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
        .inspect_err(|e| {
            eprintln!(
                "[session grouping sidecar] read: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Grouping read failed")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Grouping metadata exceeds bound".into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .inspect_err(|e| {
            eprintln!(
                "[session grouping sidecar] parse: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid grouping metadata".into())
}
pub(super) fn load(root: &Path, identity: &Identity) -> Result<Option<SavedEnvelope>, String> {
    check_root(root)?;
    match read_saved(&root.join(identity.filename()))? {
        Some(saved) if !saved.supported() || !saved.identity.is(identity) => {
            Err("Unsupported or inconsistent grouping metadata".into())
        }
        other => Ok(other),
    }
}
