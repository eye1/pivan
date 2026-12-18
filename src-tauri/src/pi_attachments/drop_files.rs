use super::drop_storage::{next_id, Snapshot};
use super::temp_storage::TempImageRoot;
use base64::Engine;
use pivan_domain::pi_history::attachments::{DroppedFileSource, PiRpcTempImageAttachment};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::{BufReader, Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

pub(crate) const MAX_DROP_ITEMS: usize = 8;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DropAttachment {
    id: String,
    name: String,
    byte_size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    mime_type: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    preview_url: Option<String>,
}

#[derive(Default, Serialize)]
pub(crate) struct StageResult {
    attachments: Vec<DropAttachment>,
    refused: Vec<String>,
}

#[derive(Clone)]
struct DraftFile {
    name: String,
    snapshot: Arc<Snapshot>,
}

#[derive(Default)]
pub(crate) struct DropFiles {
    staging: Mutex<()>,
    files: Mutex<OwnedFiles>,
}

#[derive(Default)]
struct OwnedFiles {
    drafts: HashMap<String, DraftFile>,
    sent: HashMap<String, SentBatch>,
}

struct SentBatch {
    prompt: [u8; 32],
    snapshots: Vec<Arc<Snapshot>>,
}

pub(crate) struct PreparedDrop {
    snapshots: Vec<Arc<Snapshot>>,
    pub(crate) files: Vec<DroppedFileSource>,
    pub(crate) image_sources: Vec<PiRpcTempImageAttachment>,
    pub(crate) inline_images: Vec<Value>,
}

fn display_name(path: &Path) -> String {
    let name: String = path.file_name().unwrap_or_default().to_string_lossy().chars()
        .filter(|&ch| !ch.is_control() && !matches!(ch, '\u{061c}' | '\u{200e}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .take(120)
        .collect();
    if name.trim().is_empty() {
        "Unnamed file".into()
    } else {
        name
    }
}

fn preview_error(error: image::ImageError) -> String {
    match error {
        image::ImageError::Limits(_) => "image is too large to preview".into(),
        image::ImageError::IoError(error) => {
            format!("could not preview image ({:?})", error.kind())
        }
        image::ImageError::Decoding(_)
        | image::ImageError::Encoding(_)
        | image::ImageError::Parameter(_)
        | image::ImageError::Unsupported(_) => "could not decode or preview image".into(),
    }
}

fn image_preview(copy: &Snapshot) -> Result<Option<String>, String> {
    if copy.mime.is_none() {
        return Ok(None);
    }
    let mut reader = image::ImageReader::new(BufReader::new(copy.open()?))
        .with_guessed_format()
        .map_err(|error| preview_error(error.into()))?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let mut png = Cursor::new(Vec::new());
    reader
        .decode()
        .map_err(preview_error)?
        .thumbnail(96, 96)
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(preview_error)?;
    Ok(Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png.into_inner())
    )))
}

impl DropFiles {
    fn files(&self) -> Result<MutexGuard<'_, OwnedFiles>, String> {
        self.files
            .lock()
            .map_err(|error| format!("Attachments unavailable: {error}"))
    }

    pub(crate) fn stage(
        &self,
        paths: Vec<PathBuf>,
        truncated: bool,
        strict: bool,
    ) -> Result<StageResult, String> {
        let _staging = self.staging.try_lock().map_err(|error| match error {
            std::sync::TryLockError::WouldBlock => "A drop is already being prepared".into(),
            std::sync::TryLockError::Poisoned(error) => {
                format!("Drop preparation unavailable: {error}")
            }
        })?;
        let mut available = MAX_DROP_ITEMS.saturating_sub(self.files()?.drafts.len());
        let mut result = StageResult::default();
        if paths.is_empty() {
            result
                .refused
                .push("This drop did not contain local files.".into());
            return Ok(result);
        }
        let root = Arc::new(TempImageRoot::chat_drop_root(&next_id())?);
        for path in paths.into_iter().take(MAX_DROP_ITEMS) {
            let name = display_name(&path);
            let outcome = if available == 0 {
                Err("up to 8 dropped attachments can be pending".into())
            } else {
                Snapshot::stage(root.clone(), &path).and_then(|copy| {
                    if strict && copy.mime.is_none() {
                        return Err("the strict tool boundary cannot read local file copies".into());
                    }
                    let preview = image_preview(&copy)?;
                    Ok((copy, preview))
                })
            };
            match outcome {
                Ok((copy, preview_url)) => {
                    result.attachments.push(DropAttachment {
                        id: copy.id.clone(),
                        name: name.clone(),
                        byte_size: copy.size,
                        mime_type: copy.mime,
                        preview_url,
                    });
                    self.files()?.drafts.insert(
                        copy.id.clone(),
                        DraftFile {
                            name,
                            snapshot: Arc::new(copy),
                        },
                    );
                    available -= 1;
                }
                Err(reason) => result.refused.push(format!("{name}: {reason}.")),
            }
        }
        if truncated {
            result
                .refused
                .push("Only the first 8 items in a drop are considered.".into());
        }
        Ok(result)
    }

    pub(crate) fn release(&self, ids: &[String]) -> Result<(), String> {
        let mut owned = self.files()?;
        for id in ids {
            owned.drafts.remove(id);
        }
        Ok(())
    }

    pub(crate) fn prepare(&self, ids: &[String]) -> Result<PreparedDrop, String> {
        if ids.len() > MAX_DROP_ITEMS || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
            return Err("Invalid dropped attachments".into());
        }
        let mut prepared = PreparedDrop {
            snapshots: vec![],
            files: vec![],
            image_sources: vec![],
            inline_images: vec![],
        };
        let drafts = {
            let owned = self.files()?;
            ids.iter()
                .map(|id| {
                    owned
                        .drafts
                        .get(id)
                        .cloned()
                        .ok_or("A dropped attachment is no longer available in this session")
                })
                .collect::<Result<Vec<_>, _>>()?
        };
        for DraftFile {
            name,
            snapshot: copy,
        } in drafts
        {
            let file = copy.open()?;
            let source_path = copy
                .path
                .to_str()
                .ok_or("Invalid attachment storage path")?
                .to_owned();
            if let Some(mime_type) = copy.mime {
                let mut bytes = Vec::new();
                file.take(copy.size + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|error| {
                        format!("Could not read the dropped image ({:?})", error.kind())
                    })?;
                if bytes.len() as u64 != copy.size {
                    return Err("Dropped image copy changed".into());
                }
                prepared.inline_images.push(serde_json::json!({
                    "type": "image", "data": base64::engine::general_purpose::STANDARD.encode(bytes), "mimeType": mime_type
                }));
                prepared.image_sources.push(PiRpcTempImageAttachment {
                    id: copy.id.clone(),
                    name: None,
                    byte_size: copy.size,
                    mime_type: mime_type.into(),
                    temp_path: source_path,
                });
            } else {
                prepared.files.push(DroppedFileSource {
                    name,
                    source_path,
                    byte_size: copy.size,
                });
            }
            prepared.snapshots.push(copy);
        }
        Ok(prepared)
    }

    pub(crate) fn retain(
        &self,
        id: &str,
        message: &str,
        prepared: PreparedDrop,
    ) -> Result<(), String> {
        let mut owned = self.files()?;
        let same_snapshot = |existing| {
            prepared
                .snapshots
                .iter()
                .any(|snapshot| Arc::ptr_eq(existing, snapshot))
        };
        if owned.sent.contains_key(id)
            || owned
                .sent
                .values()
                .any(|batch| batch.snapshots.iter().any(same_snapshot))
        {
            return Err("A dropped attachment is already part of a submitted message".into());
        }
        owned.sent.insert(
            id.into(),
            SentBatch {
                prompt: Sha256::digest(message).into(),
                snapshots: prepared.snapshots,
            },
        );
        Ok(())
    }

    pub(crate) fn observe_reply(
        &self,
        command: &str,
        id: Option<&str>,
        success: bool,
        data: &Value,
    ) {
        if command == "prompt" && (!success || data["disposition"] == "handled") {
            if let (Ok(mut owned), Some(id)) = (self.files(), id) {
                owned.sent.remove(id);
            }
        } else if command == "clear_queue" && success {
            let removed: HashSet<[u8; 32]> = ["steering", "followUp"]
                .into_iter()
                .filter_map(|kind| data[kind].as_array())
                .flatten()
                .filter_map(Value::as_str)
                .map(|message| Sha256::digest(message).into())
                .collect();
            if !removed.is_empty() {
                if let Ok(mut owned) = self.files() {
                    owned
                        .sent
                        .retain(|_, batch| !removed.contains(&batch.prompt));
                }
            }
        }
    }
}
