//! Merge-specific requests reuse the live native operator-message channel.
//! No launch, generic permission, or consent restored from editable files.
use super::{read, valid_id, write, Channel};
use pivan_domain::task_authority::MergeControlRequest as Request;
use serde_json::json;
use std::path::Path;

impl Channel {
    pub(super) fn reconcile_merge_controls(&mut self, workspace: &Path) -> Result<(), String> {
        if self.invalidated || workspace != self.context.workspace_root {
            return Ok(());
        }
        let entries = std::fs::read_dir(&self.directory)
            .map_err(|e| e.to_string())?
            .take(260)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        if entries.len() >= 260 {
            return Err(
                "Operator channel request capacity reached; inspect retained outcomes".into(),
            );
        }
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(id) = name
                .strip_prefix("merge-request-")
                .and_then(|s| s.strip_suffix(".json"))
                .filter(|s| valid_id(s))
            else {
                continue;
            };
            let outcome = self.directory.join(format!("merge-outcome-{id}.json"));
            if outcome.exists() {
                continue;
            }
            let result = (|| {
                let request: Request = serde_json::from_value(read(&entry.path())?)
                    .map_err(|e| format!("Invalid merge request: {e}"))?;
                self.validate_merge_request(workspace, id, &request)?;
                // Persist before handing off: timeout/crash is unknown, never a replay.
                write(
                    &outcome,
                    &json!({"status":"unknown", "requestId":request.request_id,
                    "message":"Control submission in flight; inspect exact request before retry."}),
                )?;
                let payload = json!({"taskPath": request.target, "requestId":request.request_id,
                    "action":request.action, "expectedHead":request.expected_head,
                    "baseBranch":request.base_branch, "generation":request.generation,
                    "origin":"chat", "messageId":request.operator_message_id});
                crate::app_operations::call(
                    workspace,
                    crate::app_operations::Operation::MergeControl(&payload),
                )
            })();
            let value = match result {
                Ok(control) => json!({"status":"acknowledged", "control":control}),
                Err(message) => json!({"status":"refused-or-unknown", "message":message}),
            };
            write(&outcome, &value)?;
        }
        Ok(())
    }

    fn validate_merge_request(
        &self,
        workspace: &Path,
        id: &str,
        request: &Request,
    ) -> Result<(), String> {
        if request.merge_control != 1
            || request.id != id
            || !self.messages.contains(&request.operator_message_id)
        {
            return Err("Merge control requires a live native operator message; generated prompts are not consent".into());
        }
        if request.action != "revoke" {
            return Err(
                "Unattended merge grants retired; only explicit legacy revocation remains".into(),
            );
        }
        let canonical = std::fs::canonicalize(&request.target).map_err(|e| e.to_string())?;
        if canonical != request.target
            || canonical.parent().and_then(Path::parent) != Some(workspace.join("epics").as_path())
        {
            return Err("Merge control target is not canonical in the current workspace".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let metadata = std::fs::metadata(&canonical).map_err(|e| e.to_string())?;
            if !crate::task_successor::same_identity(
                &request.target_identity,
                &format!("{}:{}", metadata.dev(), metadata.ino()),
            ) {
                return Err("Merge control task directory identity changed".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
