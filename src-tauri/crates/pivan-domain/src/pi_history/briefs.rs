use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};

use super::protocol::input_path_at;

fn file_tool_writes(name: &str) -> Option<bool> {
    match name {
        "read" => Some(false),
        "write" | "edit" => Some(true),
        _ => None,
    }
}

fn brief_path(path: &Path) -> bool {
    path.is_absolute()
        && path.extension().is_some_and(|ext| ext == "md")
        && path
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|dir| dir == "briefs")
}

pub fn brief_tool_path(name: &str, input: &Value, cwd: Option<&Path>) -> Option<PathBuf> {
    file_tool_writes(name)?;
    let path = input_path_at(input, cwd)?;
    if !path.is_absolute() {
        return None;
    }
    let mut resolved = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir | Component::Normal(_) => {
                resolved.push(component.as_os_str());
            }
            Component::ParentDir => {
                resolved.pop();
            }
            Component::CurDir => {}
        }
    }
    brief_path(&resolved).then_some(resolved)
}

#[derive(Serialize)]
pub struct BriefAccess<'a> {
    path: &'a str,
    written: bool,
}

pub fn brief_accesses(entries: &[Value]) -> Vec<BriefAccess<'_>> {
    let mut latest = HashMap::new();
    for (index, entry) in entries.iter().enumerate() {
        let Some(path) = entry.get("briefPath").and_then(Value::as_str) else {
            continue;
        };
        let Some(written) = entry
            .get("toolName")
            .and_then(Value::as_str)
            .and_then(file_tool_writes)
        else {
            continue;
        };
        if written
            || !latest
                .get(path)
                .is_some_and(|&(_, prior_written)| prior_written)
        {
            latest.insert(path, (index, written));
        }
    }
    let mut ordered: Vec<_> = latest.into_iter().collect();
    ordered.sort_unstable_by_key(|&(_, (index, _))| index);
    ordered
        .into_iter()
        .map(|(path, (_, written))| BriefAccess { path, written })
        .collect()
}
