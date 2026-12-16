use std::{
    fs,
    io::{ErrorKind, Write},
    os::unix::fs::OpenOptionsExt,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub(crate) const STARTUP_RESERVED: &str = "Startup reserved or outcome unknown: another Start claimed this task and has not confirmed or released it. Inspect the recorded Kanban and Pi session first; Resume a preserved session. Do not start again until you have confirmed no worker started.";

pub(crate) fn claim(
    workspace: &Path,
    task_path: &str,
    release: Option<&str>,
) -> Result<String, String> {
    let task = Path::new(task_path)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if task != Path::new(task_path) {
        return Err("noncanonical task path".into());
    }
    let relative = task
        .strip_prefix(workspace)
        .map_err(|_e| "foreign task workspace")?;
    let parts: Vec<_> = relative.components().collect();
    let (epic_part, task_part) = match parts.as_slice() {
        [p0, p1, p2] if p0.as_os_str() == "epics" => {
            let task_name = p2.as_os_str().to_string_lossy();
            if pivan_domain::task::identity::task_parts(&task_name).is_none() {
                return Err("invalid task path".into());
            }
            (p1.as_os_str().to_string_lossy(), task_name)
        }
        _ => return Err("invalid task path".into()),
    };
    let root = workspace.join(".pivan/kanban-start-claims");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    if root.canonicalize().map_err(|e| e.to_string())? != root {
        return Err("unsafe startup claim root".into());
    }
    let path = root.join(format!("{}--{}", epic_part, task_part));
    if let Some(token) = release {
        if fs::read_to_string(&path).map_err(|e| e.to_string())? != token {
            return Err("startup claim ownership changed".into());
        }
        fs::remove_file(path).map_err(|e| e.to_string())?;
        return Ok(String::new());
    }
    let token = format!(
        "{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(&path)
        .map_err(|error| {
            if error.kind() == ErrorKind::AlreadyExists {
                STARTUP_RESERVED.to_string()
            } else {
                format!("Cannot create startup claim; no Start was attempted: {error}")
            }
        })?;
    if let Err(error) = file
        .write_all(token.as_bytes())
        .and_then(|()| file.sync_all())
    {
        let created = file.metadata().map(|m| crate::writer_lock::identity(&m));
        let named = fs::symlink_metadata(&path).map(|m| crate::writer_lock::identity(&m));
        if matches!((created, named), (Ok(a), Ok(b)) if a == b)
            && fs::remove_file(&path)
                .is_err_and(|error| error.kind() != std::io::ErrorKind::NotFound)
        {
            eprintln!("[kanban-start] Could not remove incomplete startup claim");
        }
        return Err(format!(
            "Cannot record startup claim; no Start was attempted: {error}"
        ));
    }
    Ok(token)
}

#[cfg(test)]
mod tests;
