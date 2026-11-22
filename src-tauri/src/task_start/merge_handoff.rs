//! Compatibility for stale submissions: retain outcomes and refuse new effects.
use super::{valid_id, write, Channel};
use serde_json::json;
use std::path::Path;

impl Channel {
    pub(super) fn reconcile_merge_handoffs(&mut self, workspace: &Path) -> Result<(), String> {
        if self.invalidated || workspace != self.context.workspace_root {
            return Ok(());
        }
        let entries = std::fs::read_dir(&self.directory)
            .map_err(|e| e.to_string())?
            .take(260)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        if entries.len() >= 260 {
            return Err("Delivery channel capacity reached; inspect retained outcomes".into());
        }
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(id) = name
                .strip_prefix("handoff-request-")
                .and_then(|s| s.strip_suffix(".json"))
                .filter(|s| valid_id(s))
            else {
                continue;
            };
            let outcome = self.directory.join(format!("handoff-outcome-{id}.json"));
            // Unknown/acknowledged outcomes may already have crossed an external
            // boundary. Never replay or rewrite them as revoked/rolled back.
            if !outcome.exists() {
                write(
                    &outcome,
                    &json!({"status":"refused", "submissionId":id,
                    "message":"Unattended merge handoff retired; use bounded foreground observation and checked merge. Existing external effects require provider reconciliation, never replay."}),
                )?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
