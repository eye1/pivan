//! Read-only tmp-log policy and bounded snapshot wire contract.
use std::path::{Component, Path, PathBuf};
pub const MAX_LOG_TAIL_BYTES: u64 = 128 * 1024;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveLogSnapshot {
    pub status: String,
    pub path: String,
    pub text: String,
    pub omitted: bool,
    pub size: u64,
    pub offset: u64,
    pub version: String,
}
impl LiveLogSnapshot {
    pub fn state(status: &str, path: &str) -> Self {
        Self {
            status: status.into(),
            path: path.into(),
            text: String::new(),
            omitted: false,
            size: 0,
            offset: 0,
            version: String::new(),
        }
    }
}

/// No traversal or caller-selected root. Physical access is independently enforced by the adapter.
pub fn log_relative_path(root: &Path, expected: &str, requested: &str) -> Option<PathBuf> {
    if root != Path::new(expected) {
        return None;
    }
    let requested = Path::new(requested);
    if !requested.is_absolute()
        || requested
            .components()
            .any(|c| matches!(c, Component::ParentDir))
    {
        return None;
    }
    let relative = requested.strip_prefix(root).ok()?;
    if relative.components().next()? != Component::Normal("tmp".as_ref())
        || relative.extension()? != "log"
    {
        return None;
    }
    Some(relative.components().collect())
}
