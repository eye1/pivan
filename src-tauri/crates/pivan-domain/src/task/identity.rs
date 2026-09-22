//! Canonical selectors and historical evidence aliases (never selectors).
use serde::Deserialize;
use std::collections::BTreeMap;

pub const MIGRATION_GUIDANCE: &str = "Task ID migration required: use the reviewed four-digit workspace migration. Canonical task IDs are T0001–T9999; do not rename individual tasks or run an older writer.";
pub const ASSOCIATIONS_FILE: &str = ".pivan/task-id-associations.json";

pub fn task_directory_candidate(value: &str) -> bool {
    value.starts_with('T')
        || (value.starts_with('t') && value.chars().nth(1).is_some_and(char::is_numeric))
}

pub fn valid_task_id(value: &str) -> bool {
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

pub fn task_parts(value: &str) -> Option<(&str, &str)> {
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

pub fn valid_task_reference(value: &str) -> bool {
    path_parts(value).is_some_and(|(_, task)| task_parts(task).is_some())
}

/// Ordered lexical outcomes let adapters interleave canonical target checks,
/// preserving the first error without giving domain code an I/O callback.
pub type HistoricalPathOutcome = Result<(String, String), String>;

pub fn parse_historical_paths(content: &[u8]) -> Result<Vec<HistoricalPathOutcome>, String> {
    let record: HistoricalAssociations = serde_json::from_slice(content)
        .map_err(|error| format!("Invalid task identity associations: {error}"))?;
    if record.schema_version != 1 {
        return Err("Unsupported task identity association schema".into());
    }
    let mut destinations = std::collections::BTreeSet::new();
    let mut outcomes = Vec::new();
    for (old, new) in &record.paths {
        let outcome = (|| {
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
            Ok((old.clone(), new.clone()))
        })();
        outcomes.push(outcome);
    }
    Ok(outcomes)
}
