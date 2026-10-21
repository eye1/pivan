//! Native image encoding, temporary storage and canonical path authority.
use base64::Engine;
use pivan_domain::pi_history::attachments::{
    prompt_image_extension, supported_prompt_image_mime_type, MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES,
};
use pivan_domain::pi_history::attachments::{PiRpcPromptImageInput, PiRpcTempImageAttachment};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;
static TEMP_IMAGE_ATTACHMENT_COUNTER: AtomicU64 = AtomicU64::new(1);
fn pi_rpc_temp_image_root() -> PathBuf {
    std::env::temp_dir().join("pivan-pi-rpc-image-attachments")
}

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
    let root = pi_rpc_temp_image_root();
    fs::create_dir_all(&root)
        .map_err(|error| format!("Failed to create Pi image attachment temp directory: {error}"))?;
    let sequence = TEMP_IMAGE_ATTACHMENT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let timestamp = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let id = format!("pi-image-{}-{timestamp}-{sequence}", std::process::id());
    let temp_path = root.join(format!("{}.{}", id, prompt_image_extension(&mime_type)));
    use std::io::Write;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp_path)
        .map_err(|error| format!("Failed to create Pi image attachment temp file: {error}"))?;
    if let Err(error) = file.write_all(bytes) {
        let _ = fs::remove_file(&temp_path);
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

/// Validated copies owned by one live session, independent of composer originals.
/// Shared by guided intake and ordinary prompt batches. Drop only unlinks generated entries.
#[derive(Default)]
pub(crate) struct GuidedImages(Vec<PiRpcTempImageAttachment>);

impl GuidedImages {
    pub(crate) fn prepare(images: &[PiRpcPromptImageInput]) -> Result<Self, String> {
        if images.is_empty() || images.len() > 8 {
            return Err("Create task accepts between 1 and 8 screenshots".into());
        }
        Self::copy_sources(images)
    }

    fn copy_sources(images: &[PiRpcPromptImageInput]) -> Result<Self, String> {
        let mut owned = Self::default();
        for image in images {
            if !supported_prompt_image_mime_type(&image.mime_type) {
                return Err("Unsupported Create task image type".into());
            }
            let source = Path::new(&image.temp_path);
            if source
                .components()
                .any(|part| matches!(part, std::path::Component::ParentDir))
            {
                return Err("Refusing traversing image source".into());
            }
            if fs::symlink_metadata(source)
                .map_err(|_| "Image source unavailable")?
                .file_type()
                .is_symlink()
            {
                return Err("Refusing symlink image source".into());
            }
            let path = ensure_temp_image_path(source)?;
            let metadata = fs::metadata(&path).map_err(|_| "Image source unavailable")?;
            if !metadata.is_file()
                || metadata.len() == 0
                || metadata.len() > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES as u64
            {
                return Err("Image must be nonempty and at most 50 MiB".into());
            }
            let mut options = fs::OpenOptions::new();
            options.read(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.custom_flags(libc::O_NOFOLLOW);
            }
            let file = options
                .open(&path)
                .map_err(|_| "Could not read image source")?;
            let mut bytes = Vec::new();
            file.take(MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| "Could not read image source")?;
            if bytes.is_empty() || bytes.len() > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES {
                return Err("Image must be nonempty and at most 50 MiB".into());
            }
            owned
                .0
                .push(persist_image(None, image.mime_type.clone(), &bytes)?);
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
            // Unlink only our generated entry; never follow a replacement symlink.
            if let Err(error) = fs::remove_file(&image.temp_path) {
                eprintln!("Session image cleanup failed: {error}");
            }
        }
    }
}

/// Ordinary image batches belong to the current logical session, not a single turn.
#[derive(Default)]
pub(crate) struct PromptImages(Vec<GuidedImages>);

impl PromptImages {
    #[cfg(test)]
    pub(crate) fn source_paths(&self) -> Vec<String> {
        self.0
            .iter()
            .flat_map(|batch| batch.manifest().iter().map(|image| image.temp_path.clone()))
            .collect()
    }

    pub(crate) fn prepare_prompt(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
    ) -> Result<serde_json::Value, String> {
        // Ordinary chat never had guided intake's eight-image count limit.
        // Share validation/ownership without introducing a new send rejection.
        let owned = GuidedImages::copy_sources(images)?;
        let references: Vec<_> = owned
            .manifest()
            .iter()
            .map(|image| PiRpcPromptImageInput {
                temp_path: image.temp_path.clone(),
                mime_type: image.mime_type.clone(),
            })
            .collect();
        let payload_images = prompt_images_from_temp_files(&references)?;
        let model_message = pivan_domain::pi_history::attachments::prompt_with_image_sources(
            message,
            owned.manifest(),
        )?;
        let payload =
            serde_json::json!({"type":"prompt", "message":model_message, "images":payload_images});
        // A write/flush error can be uncertain acceptance. Keep readable sources until
        // disposal rather than deleting files already advertised to a running model.
        self.0.push(owned);
        Ok(payload)
    }
}

fn ensure_temp_image_path(path: &Path) -> Result<PathBuf, String> {
    let root = pi_rpc_temp_image_root();
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("Pi image attachment temp directory is unavailable: {error}"))?;
    let canonical_path = path
        .canonicalize()
        .map_err(|error| format!("Pi image attachment temp file is unavailable: {error}"))?;
    if !canonical_path.starts_with(&canonical_root) {
        return Err(
            "Refusing to access image attachment outside the Pi temp directory".to_string(),
        );
    }
    Ok(canonical_path)
}

fn remove_image(temp_path: &str) -> Result<bool, String> {
    let path = Path::new(temp_path);
    let canonical_path = match ensure_temp_image_path(path) {
        Ok(path) => path,
        Err(_error) if !path.exists() => return Ok(false),
        Err(error) => return Err(error),
    };
    match fs::remove_file(&canonical_path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!(
            "Failed to remove Pi image attachment temp file: {error}"
        )),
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
            let path = ensure_temp_image_path(Path::new(&image.temp_path))?;
            let bytes = fs::read(&path).map_err(|error| {
                format!("Failed to read Pi image attachment temp file: {error}")
            })?;
            if bytes.len() > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES {
                return Err("Pi image attachment exceeds the 50 MiB send limit".to_string());
            }
            Ok(serde_json::json!({
                "type": "image",
                "data": base64::engine::general_purpose::STANDARD.encode(bytes),
                "mimeType": image.mime_type,
            }))
        })
        .collect()
}
