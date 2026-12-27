#[cfg(test)]
mod tests;
use super::Channel;
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::task_authority::PendingPublicationRequest as Request;
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PendingPublication {
    request_id: String,
    task_path: String,
    state: String,
    owner: String,
    handoff: String,
    message: String,
    #[serde(skip)]
    attempted: bool,
}

fn read(path: &Path) -> Result<Request, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > 16384 {
        return Err("invalid pending publication record type/size".into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let mut raw = Vec::new();
    options
        .open(path)
        .map_err(|e| e.to_string())?
        .take(16385)
        .read_to_end(&mut raw)
        .map_err(|e| e.to_string())?;
    serde_json::from_slice(&raw)
        .inspect_err(|e| {
            eprintln!(
                "[task-created pending] parse record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "invalid pending publication record".into())
}

fn validate_pending_entry(
    path: &std::path::Path,
    id: &str,
    origin: &str,
    workspace: &std::path::Path,
) -> Result<PendingPublication, String> {
    let request = read(path)?;
    if request.request_id != id || !request.matches_origin(origin, &workspace.to_string_lossy()) {
        return Err("pending publication origin/workspace/identity mismatch".into());
    }
    let task = request
        .result
        .get("task_dir")
        .and_then(Value::as_str)
        .ok_or("pending publication task missing")?;
    let task = workspace.join(task);
    let canonical = task
        .canonicalize()
        .inspect_err(|e| {
            eprintln!(
                "[task-created pending] canonicalize: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "pending publication task unavailable")?;
    let relative = canonical
        .strip_prefix(workspace)
        .map_err(|_e| "pending publication task escaped workspace")?;
    let relative = relative
        .to_str()
        .ok_or("pending publication task path invalid")?;
    let parts: Vec<_> = relative.split('/').collect();
    let path_valid = matches!(parts.as_slice(),
        [root, epic, task] if *root == "epics" && epic.starts_with('E') && task.starts_with('T')
    );
    if canonical != task || !path_valid {
        return Err("pending publication task path rejected".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let info = canonical.metadata().map_err(|e| e.to_string())?;
        if info.ino() != request.task_identity[1] {
            return Err("pending publication directory replaced".into());
        }
    }
    let fact = PendingPublication {
        request_id: id.into(),
        task_path: relative.into(),
        state: "pending".into(),
        owner: "creator".into(),
        handoff: "refused".into(),
        message: request.failure,
        attempted: false,
    };
    Ok(fact)
}

fn runtime() -> PathBuf {
    std::env::var_os("PIVAN_HARNESS_RUNTIME_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            if cfg!(test) {
                Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime")
            } else {
                PathBuf::from(crate::harness_runtime::INSTALLED_HARNESS_RUNTIME)
            }
        })
}

impl Channel {
    pub(crate) fn reconcile_pending(
        &mut self,
        workspace: &Path,
        execute: &impl Fn(&Path, &str) -> Result<Value, String>,
    ) -> Result<(), String> {
        if self.invalidated || workspace != self.context.workspace_root {
            return Ok(());
        }
        self.ensure_current_directory()?;
        let descriptor = fs::read(runtime().join("task-created-protocol.json"))
            .ok()
            .filter(|raw| raw.len() <= 1024)
            .and_then(|raw| serde_json::from_slice::<Value>(&raw).ok());
        if !descriptor.is_some_and(|value| {
            value.get("schemaVersion").and_then(Value::as_i64) == Some(1)
                && value.get("pendingPublication").and_then(Value::as_i64) == Some(1)
        }) {
            return Ok(());
        }
        let capability = self.directory.join("pending-capability.json");
        if !capability.exists() {
            let mut temporary =
                tempfile::NamedTempFile::new_in(&self.directory).map_err(|e| e.to_string())?;
            use std::io::Write;
            temporary
                .write_all(b"{\"schemaVersion\":1,\"pendingPublication\":1}")
                .map_err(|e| e.to_string())?;
            temporary.as_file().sync_all().map_err(|e| e.to_string())?;
            temporary.persist(&capability).map_err(|e| e.to_string())?;
        }
        let paths = fs::read_dir(&self.directory)
            .map_err(|e| e.to_string())?
            .take(513)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        if paths.len() > 512 {
            return Err("pending publication channel capacity exceeded".into());
        }
        let mut pending_count = 0;
        for entry in paths {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let Some(id) = name
                .strip_prefix("pending-")
                .and_then(|s| s.strip_suffix(".json"))
            else {
                continue;
            };
            if !matches!(id.len(), 40 | 64)
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            {
                continue;
            }
            pending_count += 1;
            if pending_count > 64 {
                return Err("pending publication capacity exceeded".into());
            }
            let path = entry.path();
            if self
                .pending_publications
                .get(&path)
                .is_some_and(|fact| fact.attempted)
            {
                continue;
            }
            let fact = validate_pending_entry(&path, id, &self.context.origin, workspace)?;
            let origin = self.context.origin.clone();
            if self.apply_pending_execute(path, id, fact, &origin, execute) {
                break;
            }
        }
        Ok(())
    }
    fn apply_pending_execute(
        &mut self,
        path: std::path::PathBuf,
        id: &str,
        mut fact: PendingPublication,
        origin: &str,
        execute: &impl Fn(&std::path::Path, &str) -> Result<Value, String>,
    ) -> bool {
        match execute(&path, origin) {
            Ok(result) => {
                let publication = result.get("publication").unwrap_or(&Value::Null);
                fact.state = publication
                    .get("state")
                    .and_then(Value::as_str)
                    .unwrap_or("uncertain")
                    .into();
                fact.owner = publication
                    .get("owner")
                    .and_then(Value::as_str)
                    .unwrap_or("creator")
                    .into();
                fact.handoff = publication
                    .get("handoff")
                    .and_then(Value::as_str)
                    .unwrap_or("acknowledged")
                    .into();
                fact.message = publication
                    .get("failure")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .chars()
                    .take(2000)
                    .collect();
                let unclaimed_busy = fact.handoff == "not-admitted"
                    && !self
                        .directory
                        .join(format!("pending-claim-{id}.json"))
                        .try_exists()
                        .unwrap_or(true);
                fact.attempted = !unclaimed_busy;
                if fact.handoff == "not-admitted" && !unclaimed_busy {
                    fact.state = "uncertain".into();
                    fact.handoff = "unknown".into();
                }
                self.pending_publications.insert(path, fact);
                return true;
            }
            Err(error) if error.starts_with("publication owner") => {
                fact.message = error;
                self.pending_publications.insert(path, fact);
            }
            Err(error) => {
                fact.attempted = true;
                fact.state = "uncertain".into();
                fact.owner = "creator".into();
                fact.handoff = "unknown".into();
                fact.message = error.chars().take(2000).collect();
                self.pending_publications.insert(path, fact);
                return true;
            }
        }
        false
    }
}
