use serde::{Deserialize, Serialize};
use std::path::Path;

pub const MAX_LOG_TAIL_BYTES: u64 = 64 * 1024;

pub fn is_log_path(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            ["log", "progress", "stderr", "err"]
                .iter()
                .any(|suffix| extension.eq_ignore_ascii_case(suffix))
        })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LogTailRequest {
    pub workspace: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogTailSnapshot {
    pub state: String,
    pub path: String,
    pub text: String,
    pub message: Option<String>,
    pub size: u64,
    pub start: u64,
    pub version: String,
    pub omitted_prefix: bool,
}

impl LogTailSnapshot {
    pub fn unavailable(state: &str, path: &str, message: &str) -> Self {
        Self {
            state: state.into(),
            path: path.into(),
            text: String::new(),
            message: Some(message.into()),
            size: 0,
            start: 0,
            version: String::new(),
            omitted_prefix: false,
        }
    }
}

#[cfg(test)]
mod tests;
