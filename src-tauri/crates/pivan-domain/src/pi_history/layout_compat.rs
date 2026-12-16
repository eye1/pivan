use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub(super) fn activity_branch(records: &[Value]) -> (Vec<&Value>, bool) {
    let mut complete = true;
    let mut selected = Vec::new();
    let history: Vec<_> = records
        .iter()
        .filter(|entry| entry.get("type").and_then(Value::as_str) != Some("session"))
        .collect();
    if history.iter().any(|entry| entry.get("parentId").is_some()) {
        let mut index = HashMap::new();
        for (i, entry) in history.iter().enumerate() {
            if let Some(id) = entry.get("id").and_then(Value::as_str) {
                if index.insert(id, i).is_some() {
                    complete = false;
                }
            } else {
                complete = false;
            }
        }
        let mut current = history.len().checked_sub(1);
        let mut visited = HashSet::new();
        while let Some(i) = current {
            if !visited.insert(i) {
                complete = false;
                break;
            }
            let Some(&entry) = history.get(i) else {
                complete = false;
                break;
            };
            selected.push(entry);
            current = match entry.get("parentId") {
                Some(Value::Null) => None,
                Some(Value::String(parent)) => match index.get(parent.as_str()) {
                    Some(parent) if *parent < i => Some(*parent),
                    _ => {
                        complete = false;
                        None
                    }
                },
                _ => {
                    complete = false;
                    None
                }
            };
        }
        selected.reverse();
    } else {
        selected = history;
    }
    (selected, complete)
}

pub(super) fn settings_branch(entries: &[Value]) -> Vec<&Value> {
    let index: HashMap<_, _> = entries
        .iter()
        .enumerate()
        .filter(|(_, entry)| entry.get("type").and_then(Value::as_str) != Some("session"))
        .filter_map(|(i, entry)| entry.get("id").and_then(Value::as_str).map(|id| (id, i)))
        .collect();
    let mut branch = Vec::new();
    if let Some(mut current) = entries.iter().rposition(|entry| {
        entry.get("type").and_then(Value::as_str) != Some("session")
            && entry.get("id").is_some_and(Value::is_string)
    }) {
        let mut visited = HashSet::new();
        while visited.insert(current) {
            let Some(entry) = entries.get(current) else {
                break;
            };
            branch.push(entry);
            let Some(parent) = entry
                .get("parentId")
                .and_then(Value::as_str)
                .and_then(|id| index.get(id))
            else {
                break;
            };
            current = *parent;
        }
        branch.reverse();
    } else {
        branch.extend(entries.iter());
    }
    branch
}
