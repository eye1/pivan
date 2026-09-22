use serde::{Deserialize, Serialize};
pub const MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES: usize = 50 * 1024 * 1024;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiRpcPromptImageInput {
    pub temp_path: String,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiRpcTempImageAttachment {
    pub id: String,
    pub name: Option<String>,
    pub mime_type: String,
    pub byte_size: u64,
    pub temp_path: String,
}

pub fn supported_prompt_image_mime_type(mime_type: &str) -> bool {
    matches!(
        mime_type.to_ascii_lowercase().as_str(),
        "image/png" | "image/jpeg" | "image/gif" | "image/webp"
    )
}

pub fn prompt_image_extension(mime_type: &str) -> &'static str {
    match mime_type.to_ascii_lowercase().as_str() {
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "png",
    }
}
