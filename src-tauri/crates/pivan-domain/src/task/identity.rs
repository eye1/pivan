mod association_compat;
pub use association_compat::{parse_historical_paths, HistoricalPathOutcome, ASSOCIATIONS_FILE};

pub const MIGRATION_GUIDANCE: &str = "Task ID migration required: use the reviewed four-digit workspace migration. Canonical task IDs are T0001–T9999; do not rename individual tasks or run an older writer.";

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
