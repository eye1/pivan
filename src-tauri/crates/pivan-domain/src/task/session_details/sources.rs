use super::{saved_workers, SavedSession, SavedWorker, SessionKind, SessionRole};
use crate::task::metadata::KanbanMetadata;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub struct TaskSession {
    pub path: PathBuf,
    pub readable: bool,
    pub review: bool,
    pub saved: Option<SavedWorker>,
}

impl TaskSession {
    pub fn role(&self) -> SessionRole {
        if self.review {
            SessionRole::Review
        } else {
            SessionRole::Worker
        }
    }
}

pub struct PlannerSession {
    pub name: String,
    pub path: Option<PathBuf>,
}

pub struct SessionPlace<'a> {
    pub sessions_root: &'a Path,
    pub directory: &'a Path,
    pub belongs: &'a dyn Fn(&Path) -> bool,
}

pub fn session_file_name(path: &Path) -> Option<String> {
    path.file_name()?.to_str().map(str::to_owned)
}

pub(super) fn planner_file_name(path: &str) -> Option<String> {
    let name = session_file_name(Path::new(path))?;
    let origin = name
        .strip_prefix("guided-create-origin-")?
        .strip_suffix(".jsonl")?;
    (!origin.is_empty()).then_some(name)
}

pub fn planner_session(metadata: &KanbanMetadata, directory: &Path) -> Option<PlannerSession> {
    let saved = metadata.planner_session_path.as_deref()?;
    let name = planner_file_name(saved)?;
    let path = Path::new(saved);
    Some(PlannerSession {
        path: (path.parent() == Some(directory)).then(|| path.to_owned()),
        name,
    })
}

pub fn task_sessions(
    listed: &[(PathBuf, bool)],
    metadata: &KanbanMetadata,
    copies: &BTreeMap<String, SavedSession>,
    place: &SessionPlace,
) -> Vec<TaskSession> {
    let elsewhere = |name: &str| {
        let path = place.directory.join(name);
        TaskSession {
            readable: (place.belongs)(&path),
            path,
            review: false,
            saved: None,
        }
    };
    let mut sessions = BTreeMap::<String, TaskSession>::new();
    for (path, review) in listed {
        if let Some(name) = session_file_name(path) {
            let session = TaskSession {
                path: path.clone(),
                readable: true,
                review: *review,
                saved: None,
            };
            sessions.insert(name, session);
        }
    }
    for (link, saved) in saved_workers(metadata) {
        let link = PathBuf::from(link);
        let here = (place.belongs)(&link);
        let other_mac = !here
            && link.is_absolute()
            && link.extension().is_some_and(|ext| ext == "jsonl")
            && !link.starts_with(place.sessions_root);
        let Some(name) = session_file_name(&link).filter(|_| here || other_mac) else {
            continue;
        };
        let session = sessions
            .entry(name.clone())
            .or_insert_with(|| elsewhere(&name));
        if here && !listed.iter().any(|(path, _)| *path == session.path) {
            session.path = link;
            session.readable = true;
        }
        session.saved = Some(saved);
    }
    let planner = planner_session(metadata, place.directory).map(|planner| planner.name);
    for (name, copy) in copies {
        if planner.as_ref() == Some(name) {
            continue;
        }
        let session = sessions
            .entry(name.clone())
            .or_insert_with(|| elsewhere(name));
        session.review |= copy.rows.iter().any(|row| row.kind == SessionKind::Review);
    }
    let mut sessions: Vec<_> = sessions.into_values().collect();
    sessions.sort_by(|left, right| left.path.cmp(&right.path));
    sessions
}
