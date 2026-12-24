use pivan_domain::duty::{finished_since, open_item, OpenItem};
use std::{
    fs,
    io::{ErrorKind, Read},
    os::unix::fs::OpenOptionsExt,
    path::Path,
    time::{Duration, UNIX_EPOCH},
};

const RECORD_LIMIT: u64 = 8 * 1024 * 1024;

pub(crate) fn epic_of(task: &str) -> Option<&str> {
    task.strip_prefix("epics/")?.get(..5)
}

fn read_record(path: &Path) -> Result<String, String> {
    let mut options = fs::OpenOptions::new();
    options
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = match options.open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(String::new()),
        Err(error) => return Err(error.to_string()),
    };
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("not a regular file".into());
    }
    let mut text = String::new();
    file.take(RECORD_LIMIT + 1)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    if text.len() as u64 > RECORD_LIMIT {
        return Err("file is too large".into());
    }
    Ok(text)
}

fn record(task: &Path, name: &str) -> Option<String> {
    read_record(&task.join(name))
        .inspect_err(|error| eprintln!("[duty] Cannot read {name} of a task: {error}"))
        .ok()
}

fn changed_since(path: &Path, since_ms: i64) -> bool {
    let floor = UNIX_EPOCH + Duration::from_millis(since_ms.max(0).unsigned_abs());
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .map_or(true, |modified| modified + Duration::from_secs(60) >= floor)
}

pub(crate) fn item(workspace: &Path, task: &str, since_ms: i64) -> Option<OpenItem> {
    let folder = workspace.join(task);
    if !changed_since(&folder.join("checklist.md"), since_ms) {
        return None;
    }
    let closed_at = finished_since(&record(&folder, "checklist.md")?, since_ms)?;
    open_item(
        task,
        closed_at,
        &record(&folder, "trace.md")?,
        &record(&folder, "friction.md")?,
    )
}

pub(crate) fn is_done(workspace: &Path, task: &str) -> bool {
    record(&workspace.join(task), "checklist.md").is_none_or(|checklist| {
        pivan_domain::task::metadata::is_successful_done_status(
            pivan_domain::task::metadata::parse_task_status(&checklist)
                .0
                .as_deref(),
        )
    })
}

pub(crate) fn is_not_started(workspace: &Path, task: &str) -> bool {
    record(&workspace.join(task), "checklist.md").is_some_and(|checklist| {
        pivan_domain::task::metadata::is_not_started_status(
            pivan_domain::task::metadata::parse_task_status(&checklist)
                .0
                .as_deref(),
        )
    })
}

pub(crate) fn open_items(workspace: &Path, epic: &str, since_ms: i64) -> Vec<OpenItem> {
    let Some(folder) = crate::pi_session_grouping::epic_folder(workspace, epic) else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(&folder) else {
        eprintln!("[duty] Cannot list the tasks of {epic}");
        return Vec::new();
    };
    let mut items: Vec<_> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let path = entry.path();
            let task = path.strip_prefix(workspace).ok()?.to_str()?;
            pivan_domain::task::identity::valid_task_reference(task)
                .then(|| item(workspace, task, since_ms))?
        })
        .collect();
    items.sort_by(|a, b| (a.closed_at_ms, &a.task).cmp(&(b.closed_at_ms, &b.task)));
    items
}

#[cfg(test)]
#[path = "work_tests.rs"]
mod tests;
