//! Temporary attachment admission precedes concrete decoding/storage effects.
use pivan_domain::pi_history::attachments::{
    supported_prompt_image_mime_type, PiRpcTempImageAttachment, MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES,
};

pub trait AttachmentStorage {
    type Decoded;
    fn decode(&self, data: &str) -> Result<Self::Decoded, String>;
    fn byte_size(&self, image: &Self::Decoded) -> usize;
    fn create(
        &self,
        name: Option<String>,
        mime_type: String,
        image: &Self::Decoded,
    ) -> Result<PiRpcTempImageAttachment, String>;
    /// Revalidate canonical temporary-root containment on every deletion; stale files return false.
    fn delete(&self, path: &str) -> Result<bool, String>;
}

pub fn create_temp_image_attachment(
    store: &impl AttachmentStorage,
    name: Option<String>,
    mime_type: String,
    data: &str,
) -> Result<PiRpcTempImageAttachment, String> {
    if !supported_prompt_image_mime_type(&mime_type) {
        return Err(format!("Unsupported image attachment type: {mime_type}"));
    }
    let bytes = store.decode(data)?;
    let size = store.byte_size(&bytes);
    if size == 0 {
        return Err("Pasted image attachment is empty".to_string());
    }
    if size > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES {
        return Err(
            "Pasted image attachment exceeds the 50 MiB temporary storage limit".to_string(),
        );
    }
    store.create(
        name.and_then(|value| {
            let trimmed = value.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }),
        mime_type,
        &bytes,
    )
}
pub fn delete_temp_image_attachment(
    store: &impl AttachmentStorage,
    path: &str,
) -> Result<bool, String> {
    store.delete(path)
}
