use super::task_reference;
use pivan_domain::pi_live::task_watch::{IdleEvent, Watches};
use std::{
    collections::BTreeMap,
    fs::File,
    io::{ErrorKind, Read},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::Mutex,
};

const MAX_BYTES: usize = 16 * 1024 * 1024;
static ACCESS: Mutex<()> = Mutex::new(());

type Workspaces = BTreeMap<String, Watches>;

pub(super) fn path() -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .map(|root| root.join("task-session-watch-v1.json"))
        .ok_or_else(|| "Task subscription storage unavailable".into())
}

pub(super) fn read<T>(
    path: &Path,
    workspace: &str,
    action: impl FnOnce(&Watches) -> T,
) -> Result<T, String> {
    let _guard = ACCESS
        .lock()
        .map_err(|error| format!("Task subscriptions unavailable: {error}"))?;
    let all = load(path)?;
    Ok(action(all.get(workspace).unwrap_or(&Watches::default())))
}

pub(super) fn update<T>(
    path: &Path,
    workspace: &str,
    action: impl FnOnce(&mut Watches) -> Result<T, String>,
) -> Result<T, String> {
    update_with_hint(path, workspace, action, super::relations::notify)
}

pub(super) fn update_with_hint<T>(
    path: &Path,
    workspace: &str,
    action: impl FnOnce(&mut Watches) -> Result<T, String>,
    notify: impl FnOnce(),
) -> Result<T, String> {
    let guard = ACCESS
        .lock()
        .map_err(|error| format!("Task subscriptions unavailable: {error}"))?;
    let mut all = load(path)?;
    let result = action(all.entry(workspace.to_owned()).or_default())?;
    let bytes = serde_json::to_vec(&all)
        .map_err(|error| format!("Cannot encode task subscriptions: {:?}", error.classify()))?;
    if bytes.len() > MAX_BYTES {
        return Err("Task subscription storage is full; unsubscribe from unused tasks".into());
    }
    crate::atomic_file::replace(path, &bytes)
        .map_err(|error| format!("Cannot save task subscriptions: {}", error.kind()))?;
    drop(guard);
    notify();
    Ok(result)
}

fn load(path: &Path) -> Result<Workspaces, String> {
    let file = match File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(error) => return Err(format!("Cannot read task subscriptions: {}", error.kind())),
    };
    if !file
        .metadata()
        .is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_BYTES as u64)
    {
        return Err("Invalid task subscription store".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Cannot read task subscriptions: {}", error.kind()))?;
    if bytes.len() > MAX_BYTES {
        return Err("Task subscriptions exceed storage limit".into());
    }
    serde_json::from_slice(&bytes).map_err(|error| {
        format!(
            "Invalid task subscription store ({:?}); retained it unchanged",
            error.classify()
        )
    })
}

pub(super) fn available(watches: &Watches, workspace: &str, subscriber: &str) -> Vec<IdleEvent> {
    watches
        .pending(subscriber)
        .iter()
        .filter(|event| match event.source.creator_request_id.as_deref() {
            Some(request) => {
                watches.creator_watch(&event.payload.transcript) == Some((request, subscriber))
            }
            None => task_reference(Path::new(workspace), &event.source.task, true).is_ok(),
        })
        .cloned()
        .collect()
}
