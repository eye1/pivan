use super::{path_parts, task_parts};
use serde::Deserialize;
use std::collections::BTreeMap;

pub const ASSOCIATIONS_FILE: &str = ".pivan/task-id-associations.json";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HistoricalAssociations {
    schema_version: u32,
    paths: BTreeMap<String, String>,
}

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
            let (old_epic, old_name) = path_parts(old.split('/')).ok_or_else(invalid)?;
            let (new_epic, new_name) = path_parts(new.split('/')).ok_or_else(invalid)?;
            let (old_id, old_slug) = old_name.split_once('-').ok_or_else(invalid)?;
            let (new_id, new_slug) = task_parts(new_name).ok_or_else(invalid)?;
            let old_bytes = old_id.as_bytes();
            let old_digits = old_bytes.get(1..);
            if old_bytes.len() != 4
                || old_bytes.first() != Some(&b'T')
                || !old_digits.is_some_and(|d| d.iter().all(u8::is_ascii_digit))
                || old_id == "T000"
                || old_epic != new_epic
                || old_slug != new_slug
                || new_id
                    != old_digits
                        .and_then(|d| std::str::from_utf8(d).ok())
                        .map(|d| format!("T0{d}"))
                        .as_deref()
                        .unwrap_or("")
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
