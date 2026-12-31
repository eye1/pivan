use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::Deserialize;

#[derive(Default)]
pub(super) struct Cutoffs(Mutex<BTreeMap<String, i64>>);

#[derive(Deserialize)]
struct Saved {
    since: BTreeMap<String, i64>,
}

pub(super) fn path() -> Option<PathBuf> {
    crate::app_paths::pivan_app_support_dir().map(|dir| dir.join("duty.json"))
}

fn read(path: &Path) -> BTreeMap<String, i64> {
    super::work::read_optional(path)
        .and_then(|text| {
            text.map(|text| serde_json::from_str::<Saved>(&text))
                .transpose()
                .map_err(|error| error.to_string())
        })
        .unwrap_or_else(|error| {
            eprintln!("[duty] Cannot read the saved cut-offs: {error}");
            None
        })
        .map_or_else(BTreeMap::new, |saved| saved.since)
}

fn save(path: Option<&Path>, since: &BTreeMap<String, i64>) -> Result<(), String> {
    let path = path.ok_or("home directory unavailable")?;
    let parent = path.parent().ok_or("missing parent directory")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let saved = serde_json::json!({"schemaVersion": 1, "since": since});
    let bytes = serde_json::to_vec_pretty(&saved).map_err(|error| error.to_string())?;
    crate::atomic_file::replace(path, &bytes).map_err(|error| error.to_string())
}

impl Cutoffs {
    pub(super) fn get(&self, path: Option<&Path>, workspace: &str, now_ms: i64) -> i64 {
        let mut remembered = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(cutoff) = remembered.get(workspace) {
            return *cutoff;
        }
        let mut since = path.map(read).unwrap_or_default();
        let cutoff = since.get(workspace).copied().unwrap_or_else(|| {
            since.insert(workspace.to_owned(), now_ms);
            if let Err(error) = save(path, &since) {
                eprintln!("[duty] Cannot save the cut-off: {error}");
            }
            now_ms
        });
        remembered.insert(workspace.to_owned(), cutoff);
        cutoff
    }
}

#[cfg(test)]
#[path = "cutoffs_tests.rs"]
mod tests;
