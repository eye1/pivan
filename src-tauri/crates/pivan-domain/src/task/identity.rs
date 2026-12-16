mod association_compat;
pub use association_compat::{parse_historical_paths, HistoricalPathOutcome, ASSOCIATIONS_FILE};

use std::path::{Component, Path};

pub const MIGRATION_GUIDANCE: &str = "Task ID migration required: use the reviewed four-digit workspace migration. Canonical task IDs are T0001–T9999; do not rename individual tasks or run an older writer.";

pub fn task_directory_candidate(value: &str) -> bool {
    value.starts_with('T')
        || (value.starts_with('t') && value.chars().nth(1).is_some_and(char::is_numeric))
}

fn numbered_id(bytes: &[u8], prefix: u8) -> bool {
    let Some((&first, rest)) = bytes.split_first() else {
        return false;
    };
    bytes.len() == 5 && first == prefix && rest.iter().all(u8::is_ascii_digit)
}

pub fn valid_task_id(value: &str) -> bool {
    numbered_id(value.as_bytes(), b'T') && value != "T0000"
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

fn epic_parts(value: &str) -> Option<(&str, &str)> {
    let (id, slug) = value.split_once('-')?;
    (numbered_id(id.as_bytes(), b'E') && valid_slug(slug)).then_some((id, slug))
}

fn path_parts<'a>(mut parts: impl Iterator<Item = &'a str>) -> Option<(&'a str, &'a str)> {
    if parts.next()? != "epics" {
        return None;
    }
    let epic = parts.next()?;
    let task = parts.next()?;
    epic_parts(epic)?;
    parts.next().is_none().then_some((epic, task))
}

fn valid_task_folder_components<'a>(parts: impl Iterator<Item = &'a str>) -> bool {
    path_parts(parts).is_some_and(|(_, task)| task_parts(task).is_some())
}

pub fn valid_task_reference(value: &str) -> bool {
    valid_task_folder_components(value.split('/'))
}

pub fn valid_task_folder_path(relative: &Path) -> bool {
    valid_task_folder_components(
        relative
            .iter()
            .map(|part| part.to_str().unwrap_or_default()),
    )
}

pub fn canonical_task_owner(path: &str) -> Option<String> {
    let mut parts = path.split('/');
    if parts.next()? != "epics" {
        return None;
    }
    let (epic, _) = epic_parts(parts.next()?)?;
    let (task, _) = task_parts(parts.next()?)?;
    let first_child = parts.next()?;
    if epic == "E0000"
        || std::iter::once(first_child)
            .chain(parts)
            .any(|part| matches!(part, "" | "." | ".."))
    {
        return None;
    }
    Some(format!("{epic}/{task}"))
}

pub fn is_disposable_scratch_path(relative: &Path) -> bool {
    let mut parts = relative.components();
    let component_is_id = |part, prefix| match part {
        Some(Component::Normal(name)) => numbered_id(name.as_encoded_bytes(), prefix),
        _ => false,
    };
    component_is_id(parts.next(), b'E')
        && component_is_id(parts.next(), b'T')
        && parts.next() == Some(Component::Normal("disposable".as_ref()))
        && parts.next().is_none()
}

pub fn catalog_folder_selector(name: &[u8], prefix: u8, allow_slug_suffix: bool) -> Option<&str> {
    let id = name.get(..5)?;
    if !numbered_id(id, prefix)
        || !(name.len() == 5 || (allow_slug_suffix && name.get(5) == Some(&b'-')))
    {
        return None;
    }
    std::str::from_utf8(id).ok()
}

#[cfg(test)]
mod folder_tests;
