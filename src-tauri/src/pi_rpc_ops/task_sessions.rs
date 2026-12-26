use super::{default_session_dir_for_cwd, kanban_session_stem};
use pivan_domain::task::identity::valid_task_folder_path;
use pivan_domain::task::metadata::{parse_kanban_metadata, KanbanMetadata};
use pivan_domain::task::session_details::{
    planner_session, saved_sessions, session_file_name, task_sessions, PlannerSession,
    SavedSession, SessionDetailsBuilder, SessionObservation, SessionPlace, SessionRole,
    TaskSession, TaskSessionDetails,
};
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

fn list_session_files(directory: &Path, sessions_root: &Path) -> Result<Vec<PathBuf>, String> {
    let listed = physical_child_dir(directory, sessions_root).and_then(|()| {
        fs::read_dir(directory)?
            .map(|entry| Ok(entry?.path()))
            .collect::<io::Result<Vec<_>>>()
    });
    match listed {
        Ok(paths) => Ok(paths),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(format!("Cannot list local Pi sessions: {error}")),
    }
}

fn matching_files(paths: &[PathBuf], epic: &str, task: &str) -> Vec<(PathBuf, bool)> {
    paths
        .iter()
        .filter_map(|path| {
            let review = task_session(path.file_name()?.to_str()?, epic, task)?;
            Some((path.clone(), review))
        })
        .collect()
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
    details: &SessionDetailsBuilder,
    root: &Path,
    path: &Path,
    role: SessionRole,
) -> io::Result<SessionObservation> {
    details.observe_transcript(role, transcript_entries(open_transcript(root, path)?))
}

fn observe_session(
    details: &mut SessionDetailsBuilder,
    root: &Path,
    session: &TaskSession,
    copy: Option<&SavedSession>,
) {
    let role = session.role();
    let read = if session.readable {
        observe_transcript(details, root, &session.path, role)
    } else {
        Err(io::ErrorKind::NotFound.into())
    };
    match (read, copy, session.saved.as_ref()) {
        (Ok(observation), _, _) => details.add_session(role, observation),
        (Err(_), Some(copy), _) => details.add_session(role, copy.observation()),
        (Err(error), None, Some(saved)) if error.kind() == io::ErrorKind::NotFound => {
            details.add_missing(saved);
        }
        (Err(_), None, saved) => details.add_unreadable(session.review, saved),
    }
}

fn observe_planner(
    details: &mut SessionDetailsBuilder,
    root: &Path,
    planner: &PlannerSession,
    copy: Option<&SavedSession>,
) {
    let read = planner
        .path
        .as_deref()
        .and_then(|path| observe_transcript(details, root, path, SessionRole::Planner).ok());
    if let Some(observation) = read.or_else(|| copy.map(SavedSession::observation)) {
        details.add_session(SessionRole::Planner, observation);
    }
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
    let copies = saved_sessions(&metadata);
    if let Some(planner) = planner_session(&metadata, directory) {
        observe_planner(
            &mut details,
            sessions_root,
            &planner,
            copies.get(&planner.name),
        );
    }
    let listed = matching_files(&list_session_files(directory, sessions_root)?, epic, task);
    let place = SessionPlace {
        sessions_root,
        directory,
        belongs: &|path| saved_candidate(path, sessions_root, epic, task),
    };
    for session in task_sessions(&listed, &metadata, &copies, &place) {
        let copy = session_file_name(&session.path).and_then(|name| copies.get(&name));
        observe_session(&mut details, sessions_root, &session, copy);
    }
    Ok(details.finish(&trace))
}

pub(crate) mod save;

#[cfg(test)]
mod tests;
