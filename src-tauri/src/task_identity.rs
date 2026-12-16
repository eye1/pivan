use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

#[cfg(test)]
use pivan_domain::task::identity::task_parts;
use pivan_domain::task::identity::ASSOCIATIONS_FILE;

pub(crate) fn runtime_supports_ids(runtime: &Path) -> bool {
    fs::read(runtime.join("task-identity-protocol.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|value| {
            value
                .get("schemaVersion")
                .and_then(serde_json::Value::as_i64)
                == Some(1)
                && value.get("digits").and_then(serde_json::Value::as_i64) == Some(4)
                && value.get("minimum").and_then(serde_json::Value::as_i64) == Some(1)
                && value.get("maximum").and_then(serde_json::Value::as_i64) == Some(9999)
        })
}

pub(crate) fn read_historical_paths(workspace: &Path) -> Result<BTreeMap<String, String>, String> {
    let file = workspace.join(ASSOCIATIONS_FILE);
    if !file.try_exists().map_err(|error| error.to_string())? {
        return Ok(BTreeMap::new());
    }
    if file.canonicalize().map_err(|error| error.to_string())? != file
        || file.metadata().map_err(|error| error.to_string())?.len() > 2 * 1024 * 1024
    {
        return Err("Unsafe or oversized task identity association file".into());
    }
    let outcomes = pivan_domain::task::identity::parse_historical_paths(
        &fs::read(&file).map_err(|error| error.to_string())?,
    )?;
    let mut paths = BTreeMap::new();
    for outcome in outcomes {
        let (old, new) = outcome?;
        let task = workspace.join(&new);
        let invalid = || format!("Invalid historical task association: {old} -> {new}");
        if task.canonicalize().map_err(|_e| invalid())? != task || !task.is_dir() {
            return Err(invalid());
        }
        paths.insert(old, new);
    }
    Ok(paths)
}

#[cfg(test)]
mod tests;
