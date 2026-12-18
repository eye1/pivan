use base64::Engine;
use pivan_domain::pi_history::attachments::{
    prompt_image_extension, supported_prompt_image_mime_type, MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES,
};
use pivan_domain::pi_history::attachments::{PiRpcPromptImageInput, PiRpcTempImageAttachment};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde_json::Value;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;
static TEMP_IMAGE_ATTACHMENT_COUNTER: AtomicU64 = AtomicU64::new(1);
#[path = "pi_attachments/temp_storage.rs"]
mod temp_storage;
use temp_storage::TempImageRoot;
#[path = "pi_attachments/drop_files.rs"]
pub(crate) mod drop_files;
#[path = "pi_attachments/drop_storage.rs"]
mod drop_storage;

#[cfg(test)]
#[path = "pi_attachments/guided_tests.rs"]
mod guided_tests;

fn decode_image_base64(data_base64: &str) -> Result<Vec<u8>, String> {
    let raw = data_base64
        .split_once(",")
        .filter(|(prefix, _)| prefix.contains(";base64"))
        .map(|(_, value)| value)
        .unwrap_or(data_base64);
    base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|error| format!("Invalid image attachment data: {error}"))
}

pub(crate) fn create_temp_image_attachment(
    name: Option<String>,
    mime_type: String,
    data_base64: String,
) -> Result<PiRpcTempImageAttachment, String> {
    pivan_application::pi_history::attachments::create_temp_image_attachment(
        &NativeAttachments,
        name,
        mime_type,
        &data_base64,
    )
}
pub(crate) fn delete_temp_image_attachment(temp_path: &str) -> Result<bool, String> {
    pivan_application::pi_history::attachments::delete_temp_image_attachment(
        &NativeAttachments,
        temp_path,
    )
}
struct NativeAttachments;
impl pivan_application::pi_history::attachments::AttachmentStorage for NativeAttachments {
    type Decoded = Vec<u8>;
    fn decode(&self, data: &str) -> Result<Vec<u8>, String> {
        decode_image_base64(data)
    }
    fn byte_size(&self, image: &Vec<u8>) -> usize {
        image.len()
    }
    fn create(
        &self,
        name: Option<String>,
        mime_type: String,
        bytes: &Vec<u8>,
    ) -> Result<PiRpcTempImageAttachment, String> {
        persist_image(name, mime_type, bytes)
    }
    fn delete(&self, path: &str) -> Result<bool, String> {
        remove_image(path)
    }
}
fn persist_image(
    name: Option<String>,
    mime_type: String,
    bytes: &[u8],
) -> Result<PiRpcTempImageAttachment, String> {
    persist_image_in(&TempImageRoot::selected()?, name, mime_type, bytes)
}

fn persist_image_in(
    root: &TempImageRoot,
    name: Option<String>,
    mime_type: String,
    bytes: &[u8],
) -> Result<PiRpcTempImageAttachment, String> {
    let sequence = TEMP_IMAGE_ATTACHMENT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let timestamp = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let id = format!("pi-image-{}-{timestamp}-{sequence}", std::process::id());
    let filename = format!("{}.{}", id, prompt_image_extension(&mime_type));
    let temp_path = root.path.join(&filename);
    use std::io::Write;
    let mut file = root.create(&filename)?;
    if let Err(error) = file
        .write_all(bytes)
        .map_err(|error| error.to_string())
        .and_then(|()| root.verify_current())
    {
        if root.unlink_owned(&temp_path).is_err() {
            eprintln!("[pi-attachments] Could not remove incomplete temporary image");
        }
        return Err(format!(
            "Failed to write Pi image attachment temp file: {error}"
        ));
    }

    Ok(PiRpcTempImageAttachment {
        id,
        name,
        mime_type,
        byte_size: bytes.len() as u64,
        temp_path: temp_path.to_string_lossy().to_string(),
    })
}

#[derive(Default)]
pub(crate) struct GuidedImages(Vec<PiRpcTempImageAttachment>, Option<TempImageRoot>);

impl GuidedImages {
    pub(crate) fn prepare(images: &[PiRpcPromptImageInput]) -> Result<Self, String> {
        if images.is_empty() || images.len() > 8 {
            return Err("Create task accepts between 1 and 8 screenshots".into());
        }
        Self::copy_sources(images)
    }

    fn copy_sources(images: &[PiRpcPromptImageInput]) -> Result<Self, String> {
        let mut owned = Self::default();
        if images.is_empty() {
            return Ok(owned);
        }
        owned.1 = Some(TempImageRoot::selected()?);
        let root = owned.1.as_ref().ok_or("Image storage unavailable")?;
        for image in images {
            if !supported_prompt_image_mime_type(&image.mime_type) {
                return Err("Unsupported Create task image type".into());
            }
            let file = root.open_source(Path::new(&image.temp_path))?;
            let metadata = file
                .metadata()
                .inspect_err(|e| {
                    eprintln!(
                        "[attachments] image metadata: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "Image source unavailable")?;
            if !metadata.is_file()
                || metadata.len() == 0
                || metadata.len() > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES as u64
            {
                return Err("Image must be nonempty and at most 50 MiB".into());
            }
            let mut bytes = Vec::new();
            file.take(MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
                .inspect_err(|e| {
                    eprintln!(
                        "[attachments] read image: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "Could not read image source")?;
            if bytes.is_empty() || bytes.len() > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES {
                return Err("Image must be nonempty and at most 50 MiB".into());
            }
            owned.0.push(persist_image_in(
                root,
                None,
                image.mime_type.clone(),
                &bytes,
            )?);
        }
        Ok(owned)
    }

    pub(crate) fn manifest(&self) -> &[PiRpcTempImageAttachment] {
        &self.0
    }
}

impl Drop for GuidedImages {
    fn drop(&mut self) {
        for image in &self.0 {
            if let Some(root) = &self.1 {
                if let Err(error) = root.unlink_owned(Path::new(&image.temp_path)) {
                    eprintln!("Session image cleanup failed: {error}");
                }
            }
        }
    }
}

#[derive(Default)]
pub(crate) struct PromptImages(Vec<GuidedImages>);

impl PromptImages {
    pub(crate) fn prepare_prompt(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
        dropped: Option<&mut drop_files::PreparedDrop>,
    ) -> Result<serde_json::Map<String, serde_json::Value>, String> {
        let owned = GuidedImages::copy_sources(images)?;
        let mut payload_images = Vec::new();
        if let Some(root) = &owned.1 {
            for image in owned.manifest() {
                let file = root.open_source(Path::new(&image.temp_path))?;
                payload_images.push(inline_image(file, &image.mime_type, None)?);
            }
        }
        let mut sources = owned.manifest().to_vec();
        if let Some(dropped) = dropped {
            payload_images.append(&mut dropped.inline_images);
            sources.append(&mut dropped.image_sources);
        }
        let model_message =
            pivan_domain::pi_history::attachments::prompt_with_image_sources(message, &sources)?;
        let mut payload = serde_json::Map::from_iter([
            ("type".into(), serde_json::Value::String("prompt".into())),
            ("message".into(), serde_json::Value::String(model_message)),
        ]);
        if !payload_images.is_empty() {
            payload.insert("images".into(), serde_json::Value::Array(payload_images));
        }
        if !owned.manifest().is_empty() {
            self.0.push(owned);
        }
        Ok(payload)
    }
}

fn remove_image(temp_path: &str) -> Result<bool, String> {
    let path = Path::new(temp_path);
    match TempImageRoot::selected().and_then(|root| root.remove(path)) {
        Ok(()) => Ok(true),
        Err(_)
            if fs::symlink_metadata(path)
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound) =>
        {
            Ok(false)
        }
        Err(error) => Err(error),
    }
}

pub(crate) fn prompt_images_from_temp_files(
    images: &[PiRpcPromptImageInput],
) -> Result<Vec<serde_json::Value>, String> {
    images
        .iter()
        .map(|image| {
            if !supported_prompt_image_mime_type(&image.mime_type) {
                return Err(format!(
                    "Unsupported image attachment type: {}",
                    image.mime_type
                ));
            }
            let file = TempImageRoot::selected()?.open_source(Path::new(&image.temp_path))?;
            inline_image(file, &image.mime_type, None)
        })
        .collect()
}

fn inline_image(source: impl Read, mime: &str, exact_size: Option<u64>) -> Result<Value, String> {
    let limit = exact_size.unwrap_or(MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES as u64);
    let mut bytes = Vec::new();
    source
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Could not read Pi image attachment ({:?})", error.kind()))?;
    let size = bytes.len() as u64;
    if exact_size.is_some_and(|expected| expected != size) {
        return Err("Dropped image copy changed".into());
    }
    if size > limit {
        return Err("Pi image attachment exceeds the 50 MiB send limit".into());
    }
    Ok(
        serde_json::json!({"type":"image", "data":base64::engine::general_purpose::STANDARD.encode(bytes), "mimeType":mime}),
    )
}

#[cfg(test)]
mod test_support;
