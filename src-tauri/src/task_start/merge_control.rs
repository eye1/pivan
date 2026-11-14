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
mod tests {
    use super::*;
    #[test]
    fn native_chat_origin_is_required_and_outcomes_are_not_replayed() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let runtime = root.join("runtime");
        std::fs::create_dir(&runtime).unwrap();
        write(
            &runtime.join("task-start-protocol.json"),
            &json!({"taskStart":1}),
        )
        .unwrap();
        let task = root.join("epics/E0005-fixture/T1230-fixture");
        std::fs::create_dir_all(&task).unwrap();
        let bin = root.join(".test-bin");
        std::fs::create_dir(&bin).unwrap();
        let helper = bin.join("pivan-harness");
        std::fs::write(&helper, r#"#!/usr/bin/env python3
import json, pathlib, sys
r=json.load(sys.stdin)
p=r['payload']
assert r['operation']=='remote-ci.merge-control'
assert p['origin']=='chat' and len(p['messageId'])==64
with pathlib.Path(r['workspace'],'calls').open('a') as f: f.write(p['action']+'\n')
v=dict(taskPath=p['taskPath'],requestId=p['requestId'],headSha=p['expectedHead'],state='revoked',message='legacy control revoked',generation=1,inFlight=False)
print(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result=v,effects=['merge-delegation-control'],error=None)))
"#).unwrap();
        std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut channel =
            Channel::provision(&root.join("channels"), &root, "rpc", None, None, &runtime)
                .unwrap()
                .unwrap();
        let stat = std::fs::metadata(&task).unwrap();
        let mut payload = json!({"mergeControl":1,"id":"a".repeat(64),"operatorMessageId":"f".repeat(64),
            "target":task,"targetIdentity":format!("{}:{}",stat.dev(),stat.ino()),"requestId":"exact",
            "action":"revoke","expectedHead":"head","baseBranch":"main","generation":"0"});
        let write_request = |channel: &Channel, payload: &serde_json::Value| {
            write(
                &channel.directory.join(format!(
                    "merge-request-{}.json",
                    payload["id"].as_str().unwrap()
                )),
                payload,
            )
            .unwrap();
        };
        write_request(&channel, &payload);
        channel.reconcile_merge_controls(&root).unwrap();
        assert!(!root.join("calls").exists());
        let refused = read(
            &channel
                .directory
                .join(format!("merge-outcome-{}.json", "a".repeat(64))),
        )
        .unwrap();
        assert_eq!(refused["status"], "refused-or-unknown");
        channel
            .operator_input("Delegate this exact PR/head/base merge")
            .unwrap();
        payload["id"] = json!("b".repeat(64));
        payload["operatorMessageId"] = json!(channel.messages.last().unwrap());
        write_request(&channel, &payload);
        channel.reconcile_merge_controls(&root).unwrap();
        let ack = read(
            &channel
                .directory
                .join(format!("merge-outcome-{}.json", "b".repeat(64))),
        )
        .unwrap();
        assert_eq!(ack["status"], "acknowledged");
        channel.reconcile_merge_controls(&root).unwrap();
        assert_eq!(
            std::fs::read_to_string(root.join("calls")).unwrap(),
            "revoke\n"
        );
        payload["id"] = json!("d".repeat(64));
        payload["action"] = json!("grant");
        write_request(&channel, &payload);
        channel.reconcile_merge_controls(&root).unwrap();
        let refused = read(
            &channel
                .directory
                .join(format!("merge-outcome-{}.json", "d".repeat(64))),
        )
        .unwrap();
        assert!(refused["message"].as_str().unwrap().contains("retired"));
        assert_eq!(
            std::fs::read_to_string(root.join("calls")).unwrap(),
            "revoke\n"
        );
        channel.invalidate();
        payload["id"] = json!("c".repeat(64));
        payload["action"] = json!("revoke");
        write_request(&channel, &payload);
        channel.reconcile_merge_controls(&root).unwrap();
        assert_eq!(
            std::fs::read_to_string(root.join("calls")).unwrap(),
            "revoke\n"
        );
    }

    #[test]
    fn wire_rejects_unknown_fields_and_missing_identity() {
        assert!(
            serde_json::from_value::<Request>(json!({"mergeControl":1,"action":"grant"})).is_err()
        );
    }
}
