//! Observation and checked delegation are distinct effects; helper revalidation remains authoritative.
use pivan_domain::remote_ci::{
    is_exact_concurrent_kanban_overwrite_error, snapshot_from_raw, unavailable_snapshot, value_u64,
    RemoteCiMonitorObservation, RemoteCiMonitorSnapshot, RemoteCiMonitorStartRequest,
};
use serde_json::Value;
use std::path::{Path, PathBuf};
pub const REMOTE_CI_OBSERVER_MAX_ATTEMPTS: usize = 3;

pub trait ObservationDelivery {
    fn cancelled(&self) -> bool;
    fn emit(&mut self, snapshot: RemoteCiMonitorSnapshot);
    fn suppressed(&mut self, error: &str);
}
pub fn publish_observation(
    observation: RemoteCiMonitorObservation,
    delivery: &mut impl ObservationDelivery,
) {
    if delivery.cancelled() {
        return;
    }
    match observation {
        RemoteCiMonitorObservation::Snapshot(snapshot) => delivery.emit(snapshot),
        RemoteCiMonitorObservation::SuppressedTransient { error, .. } => {
            delivery.suppressed(&error)
        }
    }
}

pub trait RemoteEffects {
    fn observe(&mut self) -> Result<Value, String>;
    fn execute_delegation(&mut self, identity: &Value) -> Result<Value, String>;
}
pub trait Observation {
    fn timestamp(&mut self) -> String;
    fn workspace_directory(&mut self, path: &Path) -> bool;
    fn executable_available(&mut self, path: &Path) -> bool;
    fn run_observer(&mut self, path: &Path) -> Result<RemoteCiCommandResult, String>;
    fn retry_pause(&mut self);
}
#[derive(Debug)]
pub struct RemoteCiCommandResult {
    pub success: bool,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

fn observer_error_message(output: &RemoteCiCommandResult) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.is_empty() {
        "Remote CI observer failed without stderr".to_string()
    } else {
        stderr
    }
}

pub fn observe_and_delegate(
    effects: &mut impl RemoteEffects,
) -> Result<RemoteCiCommandResult, String> {
    let mut observed = effects.observe()?;
    // Explicit app-owned handoff, not an observation side effect. Every identity
    // is revalidated against persisted policy and current GitHub state by producer.
    let delegations = observed
        .get("delegations")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for identity in delegations {
        let mut result = effects.execute_delegation(&identity)?;
        if let Some(items) = observed.get_mut("items").and_then(Value::as_array_mut) {
            if let Some(item) = items
                .iter_mut()
                .find(|item| item.get("path") == result.get("path"))
            {
                result["changed"] = Value::Bool(
                    item.get("changed")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                        || result
                            .get("changed")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                );
                result["resolved"] =
                    Value::from(value_u64(item, "resolved") + value_u64(&result, "resolved"));
                *item = result;
            }
        }
    }
    if let Some(items) = observed.get("items").and_then(Value::as_array).cloned() {
        for key in [
            "active",
            "resolved",
            "failed",
            "unavailable",
            "mergePending",
        ] {
            observed[key] = Value::from(items.iter().map(|item| value_u64(item, key)).sum::<u64>());
        }
        observed["changed"] = Value::from(
            items
                .iter()
                .filter(|item| item.get("changed").and_then(Value::as_bool) == Some(true))
                .count(),
        );
    }
    Ok(RemoteCiCommandResult {
        success: true,
        stdout: serde_json::to_vec(&observed).map_err(|err| err.to_string())?,
        stderr: Vec::new(),
    })
}

pub fn query_with_runner(
    request: RemoteCiMonitorStartRequest,
    effects: &mut impl Observation,
) -> RemoteCiMonitorObservation {
    let checked_at = effects.timestamp();
    let workspace_path = PathBuf::from(request.workspace_root.trim());
    if !effects.workspace_directory(&workspace_path) {
        return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
            request.workspace_root,
            checked_at,
            format!(
                "Workspace root does not exist or is not a directory: {}",
                workspace_path.display()
            ),
        ));
    }

    let mut last_transient_error: Option<String> = None;
    for attempt in 1..=REMOTE_CI_OBSERVER_MAX_ATTEMPTS {
        let output = match effects.run_observer(&workspace_path) {
            Ok(output) => output,
            Err(error) => RemoteCiCommandResult {
                success: false,
                stdout: Vec::new(),
                stderr: error.into_bytes(),
            },
        };

        if !output.success {
            let error = observer_error_message(&output);
            if is_exact_concurrent_kanban_overwrite_error(&error) {
                last_transient_error = Some(error);
                if attempt < REMOTE_CI_OBSERVER_MAX_ATTEMPTS {
                    effects.retry_pause();
                    continue;
                }
                break;
            }
            return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
                request.workspace_root,
                checked_at,
                error,
            ));
        }

        let raw: Value = match serde_json::from_slice(&output.stdout) {
            Ok(raw) => raw,
            Err(error) => {
                return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
                    request.workspace_root,
                    checked_at,
                    format!("Failed to parse remote CI observer JSON: {error}"),
                ));
            }
        };
        return RemoteCiMonitorObservation::Snapshot(snapshot_from_raw(request, checked_at, raw));
    }

    RemoteCiMonitorObservation::SuppressedTransient {
        checked_at,
        workspace_root: request.workspace_root,
        error: last_transient_error.unwrap_or_else(|| {
            "Remote CI observation skipped after transient kanban.json contention".to_string()
        }),
    }
}

pub fn query(
    request: RemoteCiMonitorStartRequest,
    effects: &mut impl Observation,
) -> RemoteCiMonitorObservation {
    let checked_at = effects.timestamp();
    let workspace_path = PathBuf::from(request.workspace_root.trim());
    if !effects.workspace_directory(&workspace_path) {
        return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
            request.workspace_root,
            checked_at,
            format!(
                "Workspace root does not exist or is not a directory: {}",
                workspace_path.display()
            ),
        ));
    }
    if !effects.executable_available(&workspace_path) {
        return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
            request.workspace_root,
            checked_at,
            "Required installed command is missing: pivan-harness".to_string(),
        ));
    };
    query_with_runner(request, effects)
}

#[cfg(test)]
mod tests;
