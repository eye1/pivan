use super::Context;
use std::{io::Write, path::Path};

pub(super) fn write_context_file(directory: &Path, context: &Context) -> Result<(), String> {
    let bytes = serde_json::to_vec(context).map_err(|e| e.to_string())?;
    crate::atomic_file::replace_preserving_mode(&directory.join("context.json"), &bytes)
        .map_err(|e| e.to_string())
}

pub(super) fn bind_planner_history(directory: &Path, context: &Context) {
    let result = (|| -> Result<(), String> {
        let mut file = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
        file.write_all(&serde_json::to_vec(context).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        file.persist(directory.join("planner-history.json"))
            .map_err(|e| e.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        eprintln!("planner-model: live history binding unavailable; provenance remains Unknown");
    }
}
