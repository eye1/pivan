use pivan_domain::{
    pi_live::task_watch::eviction::{Facts, TaskFact},
    task::{
        identity::valid_task_reference,
        metadata::{checklist_lifecycle, ChecklistLifecycle},
    },
};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{ErrorKind, Read},
    os::unix::fs::OpenOptionsExt,
    path::Path,
};

const MAX_CHECKLIST: u64 = 256 * 1024;

#[derive(Default)]
pub(super) struct Cache {
    workspaces: HashMap<String, Workspace>,
    missing: HashMap<String, bool>,
}

#[derive(Default)]
struct Workspace {
    readable: Option<bool>,
    tasks: HashMap<String, TaskFact>,
}

pub(in super::super) struct WorkspaceFacts<'a> {
    root: &'a Path,
    workspace: &'a mut Workspace,
    missing: &'a mut HashMap<String, bool>,
}

impl Cache {
    pub(super) fn for_workspace<'a>(&'a mut self, root: &'a str) -> WorkspaceFacts<'a> {
        WorkspaceFacts {
            root: Path::new(root),
            workspace: self.workspaces.entry(root.into()).or_default(),
            missing: &mut self.missing,
        }
    }
}

impl WorkspaceFacts<'_> {
    fn readable(&mut self) -> bool {
        *self.workspace.readable.get_or_insert_with(|| {
            self.root.is_absolute()
                && self.root.canonicalize().ok().as_deref() == Some(self.root)
                && self.root.is_dir()
        })
    }
}

impl Facts for WorkspaceFacts<'_> {
    fn task(&mut self, task: &str) -> TaskFact {
        if !self.readable() {
            return TaskFact::Keep;
        }
        if let Some(fact) = self.workspace.tasks.get(task) {
            return *fact;
        }
        let fact = task_fact(self.root, task);
        self.workspace.tasks.insert(task.into(), fact);
        fact
    }

    fn conversation_missing(&mut self, transcript: &str) -> bool {
        let path = Path::new(transcript);
        if !path.is_absolute() || !self.readable() {
            return false;
        }
        if let Some(missing) = self.missing.get(transcript) {
            return *missing;
        }
        let missing =
            fs::symlink_metadata(path).is_err_and(|error| error.kind() == ErrorKind::NotFound);
        self.missing.insert(transcript.into(), missing);
        missing
    }
}

fn task_fact(root: &Path, task: &str) -> TaskFact {
    if !valid_task_reference(task) {
        return TaskFact::Keep;
    }
    let mut directory = root.to_path_buf();
    for component in Path::new(task).components() {
        directory.push(component);
        match fs::symlink_metadata(&directory) {
            Ok(metadata) if metadata.is_dir() => (),
            Err(error) if error.kind() == ErrorKind::NotFound => return TaskFact::Missing,
            _ => return TaskFact::Keep,
        }
    }
    let Ok(file) = File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(directory.join("checklist.md"))
    else {
        return TaskFact::Keep;
    };
    if !file
        .metadata()
        .is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_CHECKLIST)
    {
        return TaskFact::Keep;
    }
    let mut text = String::new();
    if file
        .take(MAX_CHECKLIST + 1)
        .read_to_string(&mut text)
        .is_err()
        || text.len() as u64 > MAX_CHECKLIST
    {
        return TaskFact::Keep;
    }
    match checklist_lifecycle(&text) {
        ChecklistLifecycle::Closed(at) => TaskFact::Closed(at),
        ChecklistLifecycle::Unknown | ChecklistLifecycle::Active => TaskFact::Keep,
    }
}
