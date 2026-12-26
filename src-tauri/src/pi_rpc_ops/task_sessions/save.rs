use super::{
    default_session_dir_for_cwd, list_session_files, matching_files, observe_transcript,
    saved_candidate, task_text,
};
use pivan_domain::task::identity::valid_task_folder_path;
use pivan_domain::task::metadata::{parse_kanban_metadata, KanbanMetadata};
use pivan_domain::task::session_details::{
    closed_for_saving, copy_state, planner_session, saved_sessions, session_file_name,
    task_sessions, CopyState, SavedSession, SessionDetailsBuilder, SessionPlace, SessionRole,
};
use serde_json::{json, Value};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const RUN_BUDGET: Duration = Duration::from_secs(30);
const BATCH_BYTES: usize = 128 * 1024;

#[derive(Default)]
pub(crate) struct Busy {
    pub(crate) tasks: BTreeSet<PathBuf>,
    pub(crate) files: BTreeSet<String>,
}

type Retry = BTreeSet<(PathBuf, u64)>;

type Step = Box<dyn FnMut(&Path, &AtomicBool) + Send>;

struct DueSession {
    name: String,
    path: PathBuf,
    role: SessionRole,
    bytes: u64,
}

struct DueTask {
    path: PathBuf,
    closed: i64,
    metadata: KanbanMetadata,
    names: Vec<String>,
    sessions: Vec<DueSession>,
}

#[derive(Debug, Default, PartialEq)]
struct Report {
    saved: usize,
    tasks_written: u64,
    busy_tasks: usize,
    refused_tasks: usize,
    failed: usize,
    shrunk: usize,
    left: usize,
    problems: Vec<String>,
}

impl Report {
    fn problem(&mut self, text: String) {
        if self.problems.len() < 3 {
            self.problems.push(text.chars().take(300).collect());
        }
    }
}

struct Run<'a> {
    workspace: &'a Path,
    sessions_root: &'a Path,
    directory: &'a Path,
    cancelled: &'a AtomicBool,
    budget: Duration,
}

fn listing_by_task(files: Vec<PathBuf>) -> BTreeMap<(String, String), Vec<PathBuf>> {
    let mut grouped = BTreeMap::<_, Vec<_>>::new();
    for path in files {
        let Some(key) = session_file_name(&path).and_then(|name| {
            let (head, task) = name.split_once("__epic.md__")?;
            let epic = head.rsplit_once("__")?.1;
            Some((epic.to_owned(), task.get(..5)?.to_owned()))
        }) else {
            continue;
        };
        grouped.entry(key).or_default().push(path);
    }
    grouped
}

fn child_folders(folder: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path())
        .collect()
}

impl Run<'_> {
    fn due_task(
        &self,
        path: PathBuf,
        listing: &BTreeMap<(String, String), Vec<PathBuf>>,
        now_ms: i64,
        report: &mut Report,
    ) -> Option<DueTask> {
        let relative = path.strip_prefix(self.workspace).ok()?;
        if !valid_task_folder_path(relative) {
            return None;
        }
        let (epic, task) = relative.to_str()?.strip_prefix("epics/")?.split_once('/')?;
        let checklist = task_text(&path, "checklist.md").ok()??;
        let metadata = parse_kanban_metadata(&task_text(&path, "kanban.json").ok()??);
        if !metadata.read_warnings.is_empty() {
            return None;
        }
        let closed = closed_for_saving(&checklist, &metadata, now_ms)?;
        let copies = saved_sessions(&metadata);
        let listed = listing
            .get(&(epic.to_owned(), task.get(..5)?.to_owned()))
            .map_or_else(Vec::new, |files| matching_files(files, epic, task));
        let place = SessionPlace {
            sessions_root: self.sessions_root,
            directory: self.directory,
            belongs: &|file| saved_candidate(file, self.sessions_root, epic, task),
        };
        let mut files: Vec<(PathBuf, SessionRole)> =
            task_sessions(&listed, &metadata, &copies, &place)
                .into_iter()
                .filter(|session| session.readable)
                .map(|session| {
                    let role = session.role();
                    (session.path, role)
                })
                .collect();
        if let Some(planner) = planner_session(&metadata, self.directory).and_then(|link| link.path)
        {
            files.push((planner, SessionRole::Planner));
        }
        let mut names = Vec::new();
        let mut sessions = Vec::new();
        for (file, role) in files {
            let Some(name) = session_file_name(&file) else {
                continue;
            };
            names.push(name.clone());
            let Some(bytes) = fs::symlink_metadata(&file)
                .ok()
                .filter(fs::Metadata::is_file)
                .map(|metadata| metadata.len())
            else {
                continue;
            };
            match copy_state(copies.get(&name), bytes) {
                CopyState::Current => {}
                CopyState::Outdated => sessions.push(DueSession {
                    name,
                    path: file,
                    role,
                    bytes,
                }),
                CopyState::Shrunk => {
                    report.shrunk += 1;
                    report.problem(format!("{name} is smaller than its copy; the copy is kept"));
                }
            }
        }
        (!sessions.is_empty()).then_some(DueTask {
            path,
            closed,
            metadata,
            names,
            sessions,
        })
    }

    fn due_tasks(&self, retry: &Retry, report: &mut Report) -> Result<Vec<DueTask>, String> {
        let listing = listing_by_task(list_session_files(self.directory, self.sessions_root)?);
        let now_ms = chrono::Utc::now().timestamp_millis();
        let mut due = Vec::new();
        for epic in child_folders(&self.workspace.join("epics")) {
            for task in child_folders(&epic) {
                if self.cancelled.load(Ordering::Acquire) {
                    return Ok(Vec::new());
                }
                due.extend(self.due_task(task, &listing, now_ms, report));
            }
        }
        let tried = |session: &DueSession| retry.contains(&(session.path.clone(), session.bytes));
        for task in &mut due {
            task.sessions.sort_by_key(tried);
        }
        due.sort_by_cached_key(|task| {
            (
                task.sessions.iter().all(tried),
                Reverse(task.closed),
                task.path.clone(),
            )
        });
        Ok(due)
    }

    fn copy_of(
        &self,
        details: &SessionDetailsBuilder,
        session: &DueSession,
    ) -> Result<SavedSession, String> {
        let observation =
            observe_transcript(details, self.sessions_root, &session.path, session.role)
                .map_err(|error| format!("{} could not be read: {error}", session.name))?;
        if fs::symlink_metadata(&session.path)
            .map(|file| file.len())
            .ok()
            != Some(session.bytes)
        {
            return Err(format!("{} changed while it was read", session.name));
        }
        Ok(SavedSession {
            file: session.name.clone(),
            bytes: session.bytes,
            rows: observation.rows,
            handoff: observation.handoff,
        })
    }

    fn save(
        &self,
        retry: &mut Retry,
        mut busy: impl FnMut() -> Result<Busy, String>,
        mut write: impl FnMut(&str) -> Result<Value, String>,
    ) -> Result<Report, String> {
        let started = Instant::now();
        let mut report = Report::default();
        let due = self.due_tasks(retry, &mut report)?;
        report.left = due.iter().map(|task| task.sessions.len()).sum();
        let mut batch = Batch::default();
        let mut attempted = false;
        'tasks: for task in due {
            if attempted && started.elapsed() >= self.budget {
                break;
            }
            let working = busy()?;
            if working.tasks.contains(&task.path)
                || task.names.iter().any(|name| working.files.contains(name))
            {
                report.busy_tasks += 1;
                report.left -= task.sessions.len();
                continue;
            }
            let details = SessionDetailsBuilder::new(&task.metadata);
            let mut copies = Vec::new();
            let mut keys = Vec::new();
            for session in &task.sessions {
                if self.cancelled.load(Ordering::Acquire) {
                    break 'tasks;
                }
                if attempted && started.elapsed() >= self.budget {
                    break;
                }
                attempted = true;
                report.left -= 1;
                let key = (session.path.clone(), session.bytes);
                match self.copy_of(&details, session) {
                    Ok(copy) => {
                        copies.push(copy);
                        keys.push(key);
                    }
                    Err(problem) => {
                        report.failed += 1;
                        report.problem(problem);
                        retry.insert(key);
                    }
                }
            }
            if !copies.is_empty() {
                batch.add(&task.path, &copies, keys);
                if batch.bytes >= BATCH_BYTES {
                    self.flush(&mut batch, retry, &mut report, &mut write)?;
                }
            }
        }
        self.flush(&mut batch, retry, &mut report, &mut write)?;
        Ok(report)
    }

    fn flush(
        &self,
        batch: &mut Batch,
        retry: &mut Retry,
        report: &mut Report,
        write: &mut impl FnMut(&str) -> Result<Value, String>,
    ) -> Result<(), String> {
        let Batch {
            tasks, mut keys, ..
        } = std::mem::take(batch);
        if tasks.is_empty() || self.cancelled.load(Ordering::Acquire) {
            return Ok(());
        }
        let outcome = write(&json!({"tasks": tasks}).to_string())?;
        let text = |value: &Value, key: &str| {
            value
                .get(key)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned()
        };
        report.tasks_written += outcome.get("written").and_then(Value::as_u64).unwrap_or(0);
        for skipped in outcome
            .get("skipped")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let task = text(skipped, "taskPath");
            let task = task.as_str();
            report.refused_tasks += 1;
            report.problem(format!("{task}: {}", text(skipped, "reason")));
            retry.extend(keys.remove(task).into_iter().flatten());
        }
        for key in keys.into_values().flatten() {
            retry.remove(&key);
            report.saved += 1;
        }
        Ok(())
    }
}

#[derive(Default)]
struct Batch {
    tasks: Vec<Value>,
    keys: BTreeMap<String, Vec<(PathBuf, u64)>>,
    bytes: usize,
}

impl Batch {
    fn add(&mut self, task: &Path, copies: &[SavedSession], keys: Vec<(PathBuf, u64)>) {
        let task = task.to_string_lossy().into_owned();
        let entry = json!({"taskPath": &task, "sessions": copies});
        self.bytes += entry.to_string().len();
        self.tasks.push(entry);
        self.keys.insert(task, keys);
    }
}

fn save_workspace(
    workspace: &Path,
    cancelled: &AtomicBool,
    retry: &mut Retry,
    busy: impl FnMut() -> Result<Busy, String>,
    write: impl FnMut(&str) -> Result<Value, String>,
) -> Result<Report, String> {
    let directory = default_session_dir_for_cwd(workspace);
    let sessions_root = directory
        .parent()
        .ok_or("Local Pi sessions directory unavailable")?;
    Run {
        workspace,
        sessions_root,
        directory: &directory,
        cancelled,
        budget: RUN_BUDGET,
    }
    .save(retry, busy, write)
}

pub(crate) fn after_cleanup(busy: impl Fn() -> Result<Busy, String> + Send + 'static) -> Step {
    let mut retry = Retry::new();
    Box::new(move |workspace, cancelled| {
        let write = |batch: &str| {
            if crate::workspace_ops::current_workspace_root()? != workspace {
                return Err("The selected workspace changed".into());
            }
            crate::app_operations::call(
                workspace,
                crate::app_operations::Operation::SaveSessionCopies(batch),
            )
        };
        match save_workspace(workspace, cancelled, &mut retry, &busy, write) {
            Ok(report) if report != Report::default() => {
                eprintln!("Saved session copies {}: {report:?}", workspace.display());
            }
            Ok(_) => {}
            Err(error) => eprintln!(
                "Saved session copies {}: {}",
                workspace.display(),
                error.chars().take(1000).collect::<String>()
            ),
        }
    })
}

#[cfg(test)]
mod tests;
