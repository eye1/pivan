//! Exact pending publications are distinct from publication-v1 receipts and Start.
#[cfg(test)]
mod tests;
use super::Channel;
use pivan_domain::task_authority::PendingPublicationRequest as Request;
use serde::Serialize;
use serde_json::Value;
use std::{fs, io::Read, path::Path};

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
    serde_json::from_slice(&raw).map_err(|_| "invalid pending publication record".into())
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
        let descriptor = fs::read(super::ready::runtime().join("task-created-protocol.json"))
            .ok()
            .filter(|raw| raw.len() <= 1024)
            .and_then(|raw| serde_json::from_slice::<Value>(&raw).ok());
        if !descriptor
            .is_some_and(|value| value["schemaVersion"] == 1 && value["pendingPublication"] == 1)
        {
            return Ok(()); // Explicitly unsupported; never reinterpret an old success protocol.
        }
        // Capability is live-channel-owned; old helpers/apps never reinterpret a
        // pending request as a legacy publication receipt.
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
            let request = read(&path)?;
            if request.request_id != id
                || !request.matches_origin(&self.context.origin, &workspace.to_string_lossy())
            {
                return Err("pending publication origin/workspace/identity mismatch".into());
            }
            let task = request.result["task_dir"]
                .as_str()
                .ok_or("pending publication task missing")?;
            let task = workspace.join(task);
            let canonical = task
                .canonicalize()
                .map_err(|_| "pending publication task unavailable")?;
            let relative = canonical
                .strip_prefix(workspace)
                .map_err(|_| "pending publication task escaped workspace")?;
            let relative = relative
                .to_str()
                .ok_or("pending publication task path invalid")?;
            let parts: Vec<_> = relative.split('/').collect();
            if canonical != task
                || parts.len() != 3
                || parts[0] != "epics"
                || !parts[1].starts_with('E')
                || !parts[2].starts_with('T')
            {
                return Err("pending publication task path rejected".into());
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                let info = canonical.metadata().map_err(|e| e.to_string())?;
                if [info.dev(), info.ino()] != request.task_identity {
                    return Err("pending publication directory replaced".into());
                }
            }
            let mut fact = PendingPublication {
                request_id: id.into(),
                task_path: relative.into(),
                state: "pending".into(),
                owner: "creator".into(),
                handoff: "refused".into(),
                message: request.failure,
                attempted: false,
            };
            match execute(&path, &self.context.origin) {
                Ok(result) => {
                    let publication = &result["publication"];
                    fact.state = publication["state"].as_str().unwrap_or("uncertain").into();
                    fact.owner = publication["owner"].as_str().unwrap_or("creator").into();
                    fact.handoff = publication["handoff"]
                        .as_str()
                        .unwrap_or("acknowledged")
                        .into();
                    fact.message = publication["failure"]
                        .as_str()
                        .unwrap_or("")
                        .chars()
                        .take(2000)
                        .collect();
                    // The child takes cross-process exclusion nonblocking: a busy
                    // creation interval cannot carry stale native admission across
                    // a wait. No claim/effect exists, so a normal snapshot may retry.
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
                    break; // At most one admitted subprocess/effect per snapshot.
                }
                Err(error) if error.starts_with("publication owner") => {
                    // No admission/effect: a later normal snapshot may see On or
                    // a released Git mutex. No private claim is reset or forged.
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
                    break;
                }
            }
        }
        Ok(())
    }
}
