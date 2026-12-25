use super::{default_session_dir_for_cwd, kanban_session_stem};
use pivan_domain::task::identity::valid_task_folder_path;
use pivan_domain::task::metadata::{parse_kanban_metadata, KanbanMetadata};
use pivan_domain::task::session_details::{
    saved_workers, SavedWorker, SessionDetailsBuilder, TaskSessionDetails,
};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Read};
use std::path::{Component, Path, PathBuf};

fn matching_run_id<'a>(filename: &'a str, epic: &str, task: &str) -> Option<&'a str> {
    let stem = filename.strip_suffix(".jsonl")?;
    let (run_id, tail) = stem.strip_prefix("kanban__")?.split_once("__attempt-")?;
    let (attempt, _) = tail.split_once("__")?;
    (kanban_session_stem(run_id, attempt.parse().ok()?, epic, task) == stem).then_some(run_id)
}

fn task_session(filename: &str, epic: &str, task: &str) -> Option<bool> {
    let run_id = matching_run_id(filename, epic, task)?;
    let review = run_id.starts_with("review-");
    (review || run_id.starts_with("workflow-")).then_some(review)
}

pub(crate) fn is_earlier_worker(task: &str, transcript: &str) -> bool {
    let Some((_, Some(recorded))) = crate::task_start::recorded_worker_link(task) else {
        return false;
    };
    let name = |path: &str| Path::new(path).file_name()?.to_str().map(str::to_owned);
    let folder = |path: Option<&Path>| path?.file_name()?.to_str().map(str::to_owned);
    let task = Path::new(task);
    let Some(((epic, task), transcript)) = folder(task.parent())
        .zip(folder(Some(task)))
        .zip(name(transcript))
    else {
        return false;
    };
    name(&recorded).as_ref() != Some(&transcript)
        && task_session(&transcript, &epic, &task) == Some(false)
}

fn open_regular(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::other("not a regular file"));
    }
    Ok(file)
}

fn task_text(task: &Path, name: &str) -> Result<Option<String>, String> {
    const MAX_BYTES: u64 = 8 * 1024 * 1024;
    let file = match open_regular(&task.join(name)) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Cannot read {name}: {error}")),
    };
    let mut text = String::new();
    file.take(MAX_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|error| format!("Cannot read {name}: {error}"))?;
    if text.len() as u64 > MAX_BYTES {
        return Err(format!("{name} is too large to read in Task Details"));
    }
    Ok(Some(text))
}

fn saved_candidate(path: &Path, root: &Path, epic: &str, task: &str) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    let Some(name) = relative.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
        && name.ends_with(".jsonl")
        && (!name.starts_with("kanban__")
            || matching_run_id(name, epic, task).is_some_and(|run| !run.starts_with("review-")))
}

fn list_candidates(
    directory: &Path,
    epic: &str,
    task: &str,
) -> Result<BTreeMap<PathBuf, (bool, Option<SavedWorker>)>, String> {
    let mut paths = BTreeMap::new();
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(paths),
        Err(error) => return Err(format!("Cannot list local Pi sessions: {error}")),
    };
    for entry in entries {
        let entry = entry.map_err(|error| format!("Cannot list local Pi sessions: {error}"))?;
        if let Some(review) = entry
            .file_name()
            .to_str()
            .and_then(|name| task_session(name, epic, task))
        {
            paths.insert(entry.path(), (review, None));
        }
    }
    Ok(paths)
}

fn physical_child_dir(path: &Path, root: &Path) -> Result<(), io::Error> {
    let canonical_root = root.canonicalize()?;
    let canonical_path = path.canonicalize()?;
    if canonical_path.strip_prefix(canonical_root).ok() != path.strip_prefix(root).ok() {
        return Err(io::Error::other(
            "session directory leaves its expected scope",
        ));
    }
    Ok(())
}

fn open_transcript(root: &Path, path: &Path) -> io::Result<File> {
    physical_child_dir(path.parent().unwrap_or(root), root)?;
    open_regular(path)
}

fn transcript_entries(file: File) -> impl Iterator<Item = io::Result<serde_json::Value>> {
    BufReader::new(file).lines().filter_map(|line| match line {
        Ok(line) if line.trim().is_empty() => None,
        other => Some(other.and_then(|line| serde_json::from_str(&line).map_err(io::Error::other))),
    })
}

fn observe_transcript(
    details: &mut SessionDetailsBuilder,
    root: &Path,
    path: &Path,
    review: bool,
    saved: Option<&SavedWorker>,
) {
    match open_transcript(root, path) {
        Ok(file) => {
            if details
                .add_transcript(review, transcript_entries(file))
                .is_err()
            {
                details.add_unreadable(review, saved);
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if let Some(saved) = saved {
                details.add_missing(saved);
            } else {
                details.add_unreadable(review, None);
            }
        }
        Err(_) => details.add_unreadable(review, saved),
    }
}

fn planner_transcript(directory: &Path, root: &Path, path: &Path) -> Option<File> {
    let name = path.strip_prefix(directory).ok()?.to_str()?;
    let origin = name
        .strip_prefix("guided-create-origin-")?
        .strip_suffix(".jsonl")?;
    if origin.is_empty() || origin.contains('/') {
        return None;
    }
    open_transcript(root, path).ok()
}

pub(crate) fn read(workspace: &Path, task_path: &Path) -> Result<TaskSessionDetails, String> {
    let directory = default_session_dir_for_cwd(workspace);
    let sessions_root = directory
        .parent()
        .ok_or("Local Pi sessions directory unavailable")?;
    read_from(workspace, task_path, sessions_root, &directory)
}

fn read_from(
    workspace: &Path,
    task_path: &Path,
    sessions_root: &Path,
    directory: &Path,
) -> Result<TaskSessionDetails, String> {
    let Ok(relative) = task_path.strip_prefix(workspace) else {
        return Err("Task is outside the selected workspace".into());
    };
    if !valid_task_folder_path(relative) {
        return Err("Expected a canonical task folder".into());
    }
    let (epic, task) = relative
        .to_str()
        .and_then(|path| path.strip_prefix("epics/")?.split_once('/'))
        .ok_or("Expected a canonical task folder")?;
    let workspace = workspace
        .canonicalize()
        .map_err(|error| format!("Workspace unavailable: {error}"))?;
    let physical = task_path
        .canonicalize()
        .map_err(|error| format!("Task folder unavailable: {error}"))?;
    if physical != workspace.join(relative) {
        return Err("Task folder leaves its expected scope".into());
    }
    let metadata = task_text(&physical, "kanban.json")?
        .map_or_else(KanbanMetadata::default, |text| parse_kanban_metadata(&text));
    if !metadata.read_warnings.is_empty() {
        return Err("kanban.json is not a valid task record".into());
    }
    let trace = task_text(&physical, "trace.md")?.unwrap_or_default();
    let mut details = SessionDetailsBuilder::new(&metadata);
    if let Some(file) = metadata
        .planner_session_path
        .as_deref()
        .and_then(|path| planner_transcript(directory, sessions_root, Path::new(path)))
    {
        let _ = details.add_planner_transcript(transcript_entries(file));
    }
    let mut paths = match physical_child_dir(directory, sessions_root) {
        Ok(()) => list_candidates(directory, epic, task)?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
        Err(error) => return Err(format!("Cannot list local Pi sessions: {error}")),
    };
    for (path, saved) in saved_workers(&metadata) {
        let path = PathBuf::from(path);
        if saved_candidate(&path, sessions_root, epic, task) {
            paths.entry(path).or_insert((false, None)).1 = Some(saved);
        } else if path.is_absolute()
            && path.extension().is_some_and(|ext| ext == "jsonl")
            && !path.starts_with(sessions_root)
        {
            details.add_missing(&saved);
        }
    }
    for (path, (review, saved)) in &paths {
        observe_transcript(&mut details, sessions_root, path, *review, saved.as_ref());
    }
    Ok(details.finish(&trace))
}

#[cfg(test)]
mod tests;
