//! Check-time description of the exact native-generated Bash startup, not a sandbox.
//! The generator owns these bounded effects. Dynamic source aliases are deliberately
//! absent: a later diagnostic receipt is never pre-execution authorization.
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

pub(crate) fn manifest_path(startup: &Path) -> PathBuf {
    startup.with_extension("boundary-context.json")
}

pub(crate) fn publish(
    startup: &Path,
    content: &str,
    path_prepend: &str,
    python_bin: &Path,
    literals: BTreeMap<String, String>,
) -> Result<(), String> {
    let value = serde_json::json!({
        "schemaVersion": 1,
        "kind": "pivan-bash-startup-v1",
        "startupPath": startup,
        "startupSha256": format!("{:x}", Sha256::digest(content.as_bytes())),
        "pathPrepend": path_prepend,
        "pythonBin": python_bin,
        "literals": literals,
    });
    let parent = startup.parent().ok_or("Startup has no parent")?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    staged
        .write_all(value.to_string().as_bytes())
        .map_err(|e| e.to_string())?;
    staged
        .persist(manifest_path(startup))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests;
