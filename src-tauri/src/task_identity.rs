//! Canonical task identities and explicitly retained historical associations.
//! Historical paths are evidence aliases, never accepted task selectors.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub(crate) const MIGRATION_GUIDANCE: &str = "Task ID migration required: use the reviewed four-digit workspace migration. Canonical task IDs are T0001–T9999; do not rename individual tasks or run an older writer.";
pub(crate) const ASSOCIATIONS_FILE: &str = ".pivan/task-id-associations.json";

pub(crate) fn runtime_supports_ids(runtime: &Path) -> bool {
    fs::read(runtime.join("task-identity-protocol.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|value| {
            value["schemaVersion"] == 1
                && value["digits"] == 4
                && value["minimum"] == 1
                && value["maximum"] == 9999
        })
}

pub(crate) fn task_directory_candidate(value: &str) -> bool {
    value.starts_with('T')
        || (value.starts_with('t') && value.chars().nth(1).is_some_and(char::is_numeric))
}

pub(crate) fn valid_task_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 5
        && bytes[0] == b'T'
        && bytes[1..].iter().all(u8::is_ascii_digit)
        && value != "T0000"
}

fn valid_slug(value: &str) -> bool {
    !value.is_empty()
        && !value.starts_with('-')
        && !value.ends_with('-')
        && !value.contains("--")
        && value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

pub(crate) fn task_parts(value: &str) -> Option<(&str, &str)> {
    let (id, slug) = value.split_once('-')?;
    (valid_task_id(id) && valid_slug(slug)).then_some((id, slug))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HistoricalAssociations {
    schema_version: u32,
    paths: BTreeMap<String, String>,
}

fn path_parts(value: &str) -> Option<(&str, &str)> {
    let parts: Vec<_> = value.split('/').collect();
    if parts.len() != 3 || parts[0] != "epics" {
        return None;
    }
    let (epic_id, slug) = parts[1].split_once('-')?;
    if epic_id.len() != 5
        || !epic_id.starts_with('E')
        || !epic_id.as_bytes()[1..].iter().all(u8::is_ascii_digit)
        || !valid_slug(slug)
    {
        return None;
    }
    Some((parts[1], parts[2]))
}

pub(crate) fn valid_task_reference(value: &str) -> bool {
    path_parts(value).is_some_and(|(_, task)| task_parts(task).is_some())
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
    let record: HistoricalAssociations =
        serde_json::from_slice(&fs::read(&file).map_err(|error| error.to_string())?)
            .map_err(|error| format!("Invalid task identity associations: {error}"))?;
    if record.schema_version != 1 {
        return Err("Unsupported task identity association schema".into());
    }
    let mut destinations = std::collections::BTreeSet::new();
    for (old, new) in &record.paths {
        let invalid = || format!("Invalid historical task association: {old} -> {new}");
        let (old_epic, old_name) = path_parts(old).ok_or_else(invalid)?;
        let (new_epic, new_name) = path_parts(new).ok_or_else(invalid)?;
        let (old_id, old_slug) = old_name.split_once('-').ok_or_else(invalid)?;
        let (new_id, new_slug) = task_parts(new_name).ok_or_else(invalid)?;
        let old_bytes = old_id.as_bytes();
        if old_bytes.len() != 4
            || old_bytes[0] != b'T'
            || !old_bytes[1..].iter().all(u8::is_ascii_digit)
            || old_id == "T000"
            || old_epic != new_epic
            || old_slug != new_slug
            || new_id != format!("T0{}", &old_id[1..])
            || !destinations.insert(new)
        {
            return Err(invalid());
        }
        let task = workspace.join(new);
        if task.canonicalize().map_err(|_| invalid())? != task || !task.is_dir() {
            return Err(invalid());
        }
    }
    Ok(record.paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_identity_contract_and_runtime_preflight() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/task-id-contract-v1.json"
        ))
        .unwrap();
        for value in fixture["valid"].as_array().unwrap() {
            assert!(valid_task_id(value.as_str().unwrap()));
        }
        for value in fixture["invalid"].as_array().unwrap() {
            assert!(!valid_task_id(value.as_str().unwrap()));
        }
        let temporary = tempfile::tempdir().unwrap();
        assert!(!runtime_supports_ids(temporary.path()));
        fs::write(
            temporary.path().join("task-identity-protocol.json"),
            include_str!("../../tools/pivan-harness/runtime/task-identity-protocol.json"),
        )
        .unwrap();
        assert!(runtime_supports_ids(temporary.path()));
    }

    #[test]
    fn strict_ascii_identity_boundaries() {
        for id in ["T0001", "T0099", "T0100", "T0999", "T1000", "T9999"] {
            assert!(valid_task_id(id), "{id}");
        }
        for id in [
            "T001",
            "T0000",
            "T10000",
            "T０００１",
            "T0001\n",
            "T0001junk",
            "",
        ] {
            assert!(!valid_task_id(id), "{id}");
        }
        assert_eq!(
            task_parts("T1000-valid-task"),
            Some(("T1000", "valid-task"))
        );
        assert!(task_parts("T1000-../escape").is_none());
    }

    #[test]
    fn retained_alias_requires_exact_numeric_slug_and_epic_identity() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().canonicalize().unwrap();
        fs::create_dir_all(root.join(".pivan")).unwrap();
        fs::create_dir_all(root.join("epics/E0001-example/T0001-example")).unwrap();
        let file = root.join(ASSOCIATIONS_FILE);
        fs::write(&file, r#"{"schemaVersion":1,"paths":{"epics/E0001-example/T001-example":"epics/E0001-example/T0001-example"}}"#).unwrap();
        assert_eq!(read_historical_paths(&root).unwrap().len(), 1);
        fs::write(&file, r#"{"schemaVersion":1,"paths":{"epics/E0001-example/T002-example":"epics/E0001-example/T0001-example"}}"#).unwrap();
        assert!(read_historical_paths(&root).is_err());
    }
}
