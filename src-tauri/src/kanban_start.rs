//! Shared manual/automatic startup exclusion, including uncertain process-crash outcomes.
use std::{
    fs,
    io::Write,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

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
        .map_err(|_| "foreign task workspace")?;
    let parts: Vec<_> = relative.components().collect();
    if parts.len() != 3
        || parts[0].as_os_str() != "epics"
        || pivan_domain::task::identity::task_parts(&parts[2].as_os_str().to_string_lossy())
            .is_none()
    {
        return Err("invalid task path".into());
    }
    let root = workspace.join(".pivan/kanban-start-claims");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    if root.canonicalize().map_err(|e| e.to_string())? != root {
        return Err("unsafe startup claim root".into());
    }
    let path = root.join(format!(
        "{}--{}",
        parts[1].as_os_str().to_string_lossy(),
        parts[2].as_os_str().to_string_lossy()
    ));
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
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&path)
        .map_err(|_| "Startup already claimed or outcome uncertain. Inspect recorded Kanban/Pi session and use Resume; do not blindly start again.".to_string())?;
    file.write_all(token.as_bytes())
        .and_then(|()| file.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(token)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_one_start_can_claim_and_only_its_owner_can_release() {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let task = workspace.join("epics/E0005-test/T0951-test");
        fs::create_dir_all(&task).unwrap();
        let path = task.to_str().unwrap();
        let token = claim(&workspace, path, None).unwrap();
        assert!(claim(&workspace, path, None).is_err());
        assert!(claim(&workspace, path, Some("foreign")).is_err());
        claim(&workspace, path, Some(&token)).unwrap();
        assert!(claim(&workspace, path, None).is_ok());
    }
}
