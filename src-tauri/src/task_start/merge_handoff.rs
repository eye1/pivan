//! One explicit delayed merge from the live delivery worker, not operator consent.
use super::{read, read_metadata, valid_id, write, Channel};
use pivan_domain::task_authority::MergeHandoffRequest;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub(super) struct Delivery {
    task: PathBuf,
    identity: String,
    run: String,
    session: String,
}

impl Delivery {
    pub(super) fn capture(
        workspace: &Path,
        task: Option<&str>,
        rpc: &str,
        session: Option<&str>,
    ) -> Option<Self> {
        let task = Path::new(task?);
        super::canonical_target(workspace, task.to_str()?).ok()?;
        let metadata = read_metadata(&task.join("kanban.json")).ok()?;
        let scheduler = &metadata["scheduler"];
        let run = scheduler["runId"].as_str()?.to_owned();
        let session = session?.to_owned();
        if run.is_empty()
            || scheduler["piSessionPath"] != session
            || scheduler["taskPath"] != task.to_str()?
        {
            return None;
        }
        let fresh = scheduler["runState"] == "preflight" && scheduler["piSession"] == rpc;
        // The existing Kanban Resume route supplies this exact transcript after
        // native exclusive task/transcript admission. Do not rearm Start/close.
        let resume = rpc
            .strip_prefix(&format!("kanban-task-{run}-resume-"))
            .is_some_and(|suffix| suffix.parse::<u32>().is_ok_and(|n| n > 0));
        if !fresh && !resume {
            return None;
        }
        Some(Self {
            task: task.to_owned(),
            identity: crate::task_successor::directory_identity(task).ok()?,
            run,
            session,
        })
    }
}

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
            if outcome.exists() {
                continue;
            }
            let validated = (|| {
                let request: MergeHandoffRequest = serde_json::from_value(read(&entry.path())?)
                    .map_err(|e| format!("Invalid merge handoff: {e}"))?;
                self.merge_handoff_payload(workspace, id, &request)
            })();
            let value = match validated {
                Err(message) => json!({"status":"refused", "submissionId":id, "message":message}),
                Ok(payload) => {
                    write(
                        &outcome,
                        &json!({"status":"unknown", "submissionId":id,
                        "message":"Handoff submission in flight; inspect exact control and retained outcome, never replay."}),
                    )?;
                    match crate::app_operations::call(
                        workspace,
                        crate::app_operations::Operation::MergeHandoff(&payload),
                    ) {
                        Ok(control) => {
                            json!({"status":"acknowledged", "submissionId":id, "control":control})
                        }
                        // Transport failure can follow persistence. Retain exact identity.
                        Err(message) => {
                            json!({"status":"unknown", "submissionId":id, "message":message})
                        }
                    }
                }
            };
            write(&outcome, &value)?;
        }
        Ok(())
    }

    fn merge_handoff_payload(
        &self,
        workspace: &Path,
        id: &str,
        request: &MergeHandoffRequest,
    ) -> Result<Value, String> {
        let binding = self.delivery.as_ref().ok_or("Merge handoff requires a live native task-delivery binding; planning/unbound sessions cannot enqueue")?;
        if self.invalidated
            || !self.worker_started
            || workspace != self.context.workspace_root
            || request.merge_handoff != 1
            || request.id != id
            || request.target != binding.task
            || request.target_identity != binding.identity
            || crate::task_successor::directory_identity(&binding.task)? != binding.identity
        {
            return Err("Merge handoff native task/session/directory binding changed".into());
        }
        super::canonical_target(workspace, binding.task.to_str().ok_or("Invalid task path")?)?;
        let metadata = read_metadata(&binding.task.join("kanban.json"))?;
        let scheduler = &metadata["scheduler"];
        let rpc = scheduler["piSession"]
            .as_str()
            .unwrap_or("")
            .split_whitespace()
            .next();
        if scheduler["runId"] != binding.run
            || scheduler["taskPath"].as_str() != binding.task.to_str()
            || scheduler["piSessionPath"] != binding.session
            || rpc != Some(self.context.rpc_session_id.as_str())
            || !matches!(
                scheduler["runState"].as_str(),
                Some("running" | "handoff-writing")
            )
        {
            return Err("Merge handoff requires the current exact live run/RPC/transcript; use supported Resume, not editable environment authority".into());
        }
        if scheduler["stopRequested"] == true || scheduler["pauseRequested"] == true {
            return Err("Merge handoff refused by current Stop/Pause".into());
        }
        Ok(
            json!({"taskPath":binding.task, "requestId":request.request_id,
            "expectedHead":request.expected_head, "baseBranch":request.base_branch,
            "generation":request.generation, "repository":request.repository, "prNumber":request.pr_number,
            "rpcSessionId":self.context.rpc_session_id, "runId":binding.run, "sessionPath":binding.session,
            "taskIdentity":binding.identity, "submissionId":id, "pendingRefusal":request.pending_refusal}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::process::Command;

    fn setup() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tools/pivan-harness/tests/fixtures/merge_handoff_native.py");
        let result = Command::new("python3")
            .arg(&fixture)
            .arg("setup")
            .arg(&root)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let bin = root.join(".test-bin");
        std::fs::create_dir(&bin).unwrap();
        let helper = bin.join("pivan-harness");
        std::fs::write(
            &helper,
            format!("#!/bin/sh\nexec python3 '{}' \"$@\"\n", fixture.display()),
        )
        .unwrap();
        std::fs::set_permissions(helper, std::fs::Permissions::from_mode(0o755)).unwrap();
        let runtime = root.join("runtime");
        std::fs::create_dir(&runtime).unwrap();
        write(
            &runtime.join("task-start-protocol.json"),
            &json!({"taskStart":1}),
        )
        .unwrap();
        (temp, root, runtime)
    }
    fn channel(root: &Path, runtime: &Path, rpc: &str) -> Channel {
        let task = root.join("epics/E0005-fixture/T1425-fixture");
        let session = root.join("session.jsonl");
        let mut channel = Channel::provision(
            &root.join("channels"),
            root,
            rpc,
            task.to_str(),
            session.to_str(),
            runtime,
        )
        .unwrap()
        .unwrap();
        channel.worker_started();
        channel
    }
    fn running(root: &Path, rpc: &str) -> Value {
        let path = root.join("epics/E0005-fixture/T1425-fixture/kanban.json");
        let mut data = read_metadata(&path).unwrap();
        data["scheduler"]["runState"] = json!("running");
        data["scheduler"]["piSession"] = json!(format!("{rpc} cockpit:1"));
        write(&path, &data).unwrap();
        data
    }
    fn request(root: &Path, data: &Value) -> MergeHandoffRequest {
        let task = root.join("epics/E0005-fixture/T1425-fixture");
        serde_json::from_value(json!({"mergeHandoff":1,"id":"c".repeat(64),"target":task,
            "targetIdentity":crate::task_successor::directory_identity(&task).unwrap(),
            "requestId":data["remoteCi"]["activeRequests"][0]["requestId"],"expectedHead":"a".repeat(40),
            "baseBranch":"main","generation":"0","repository":"example/fixture","prNumber":"42",
            "pendingRefusal":"Required status check test is pending"})).unwrap()
    }

    #[test]
    fn native_handoff_crosses_real_helper_once_and_survives_settlement_for_checked_execution() {
        let (_temp, root, runtime) = setup();
        let mut channel = channel(&root, &runtime, "kanban-task-fixture");
        let data = running(&root, "kanban-task-fixture");
        let request = request(&root, &data);
        let cli = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tools/pivan-harness/runtime/agent/rh-task-merge.py");
        let child = Command::new("python3")
            .arg(cli)
            .arg(&request.target)
            .arg("handoff")
            .args([
                "--request-id",
                &request.request_id,
                "--repository",
                "example/fixture",
                "--pr",
                "42",
                "--head",
                &request.expected_head,
                "--base",
                "main",
                "--generation",
                "0",
                "--pending-refusal",
                "Required status check test is pending",
            ])
            .env("PIVAN_TASK_START_CHANNEL", &channel.directory)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !std::fs::read_dir(&channel.directory).unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("handoff-request-")
        }) {
            assert!(
                std::time::Instant::now() < deadline,
                "CLI did not publish its explicit request"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        channel.reconcile_merge_handoffs(&root).unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let ack: Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(ack["status"], "acknowledged", "{ack}");
        assert_eq!(ack["control"]["control"]["version"], 2);
        let provider_reads = std::fs::read_to_string(root.join("provider-reads.jsonl")).unwrap();
        for endpoint in [
            "/protection",
            "/rules/branches/",
            "/git/trees/",
            "/check-runs",
        ] {
            assert!(provider_reads.contains(endpoint), "{provider_reads}");
        }
        assert_eq!(
            ack["control"]["control"]["history"][0]["origin"],
            "task-session"
        );
        channel.reconcile_merge_handoffs(&root).unwrap();
        channel.settle(false).unwrap();
        drop(channel);
        let task = root.join("epics/E0005-fixture/T1425-fixture");
        let mut pr = read(&root.join("pr.json")).unwrap();
        pr["statusCheckRollup"] = json!([]);
        write(&root.join("pr.json"), &pr).unwrap();
        let identity = json!({"taskPath":task,"requestId":request.request_id,"expectedHead":"a".repeat(40),"expectedGeneration":"1"});
        let result = crate::app_operations::call(
            &root,
            crate::app_operations::Operation::ExecuteDelegation(&identity),
        )
        .unwrap();
        assert_eq!(result["resolved"], 1);
        let after = read_metadata(&task.join("kanban.json")).unwrap();
        serde_json::from_value::<pivan_domain::task::metadata::KanbanMetadata>(after.clone())
            .unwrap()
            .validate_schema_v1()
            .unwrap();
        assert_eq!(after["remoteCi"]["activeRequests"][0]["kind"], "base");
        assert_eq!(
            after["remoteCi"]["activeRequests"][0]["mergeDelegation"]["state"],
            "merged"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("merges.jsonl"))
                .unwrap()
                .lines()
                .count(),
            1
        );
    }

    #[test]
    fn uncertain_native_response_retains_scope_and_never_resubmits_persisted_handoff() {
        let (_temp, root, runtime) = setup();
        let mut channel = channel(&root, &runtime, "kanban-task-fixture");
        let data = running(&root, "kanban-task-fixture");
        let request = request(&root, &data);
        write(
            &channel
                .directory
                .join(format!("handoff-request-{}.json", request.id)),
            &request,
        )
        .unwrap();
        std::fs::write(root.join("transport-lost"), "fixture transport failure").unwrap();
        channel.reconcile_merge_handoffs(&root).unwrap();
        let outcome = read(
            &channel
                .directory
                .join(format!("handoff-outcome-{}.json", request.id)),
        )
        .unwrap();
        assert_eq!(outcome["status"], "unknown");
        assert_eq!(outcome["submissionId"], request.id);
        channel.reconcile_merge_handoffs(&root).unwrap();
        let saved = read_metadata(&request.target.join("kanban.json")).unwrap();
        assert_eq!(
            saved["remoteCi"]["activeRequests"][0]["mergeDelegation"]["generation"],
            1
        );
        assert_eq!(
            saved["remoteCi"]["activeRequests"][0]["mergeDelegation"]["history"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn native_admission_rejects_planning_stale_foreign_replaced_and_invalidated_bindings() {
        let (_temp, root, runtime) = setup();
        let mut live = channel(&root, &runtime, "kanban-task-fixture");
        let data = running(&root, "kanban-task-fixture");
        let mut request = request(&root, &data);
        assert!(live
            .merge_handoff_payload(&root, &request.id, &request)
            .is_ok());
        let planning = channel(&root, &runtime, "planning");
        assert!(planning
            .merge_handoff_payload(&root, &request.id, &request)
            .is_err());
        request.target_identity = "1:2".into();
        assert!(live
            .merge_handoff_payload(&root, &request.id, &request)
            .is_err());
        request.target_identity =
            crate::task_successor::directory_identity(&request.target).unwrap();
        let metadata = request.target.join("kanban.json");
        let mut changed = data.clone();
        for key in ["runId", "taskPath", "piSession", "piSessionPath"] {
            changed["scheduler"][key] = json!("foreign");
            write(&metadata, &changed).unwrap();
            assert!(live
                .merge_handoff_payload(&root, &request.id, &request)
                .is_err());
            changed = data.clone();
        }
        write(&metadata, &data).unwrap();
        live.invalidate();
        assert!(live
            .merge_handoff_payload(&root, &request.id, &request)
            .is_err());
    }

    #[test]
    fn exact_kanban_resume_binds_only_after_current_rpc_linkage_and_directory_match() {
        let (_temp, root, runtime) = setup();
        running(&root, "kanban-task-fixture");
        let resumed = channel(&root, &runtime, "kanban-task-fixture-resume-2");
        let before =
            read_metadata(&root.join("epics/E0005-fixture/T1425-fixture/kanban.json")).unwrap();
        let request = request(&root, &before);
        assert!(resumed
            .merge_handoff_payload(&root, &request.id, &request)
            .is_err());
        running(&root, "kanban-task-fixture-resume-2");
        assert!(resumed
            .merge_handoff_payload(&root, &request.id, &request)
            .is_ok());
        assert!(!resumed.completion_enabled);
        let old = request.target.with_file_name("retained-task");
        std::fs::rename(&request.target, old).unwrap();
        std::fs::create_dir(&request.target).unwrap();
        assert!(resumed
            .merge_handoff_payload(&root, &request.id, &request)
            .is_err());
    }
}
