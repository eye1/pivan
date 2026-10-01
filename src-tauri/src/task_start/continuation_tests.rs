use super::super::{read, write, Channel};
use super::*;
use std::{path::PathBuf, process::Command};

struct Fixture {
    root: tempfile::TempDir,
    task: PathBuf,
    channel: Channel,
}
impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let task = workspace.join("epics/E9999-fixture/T0999-fixture");
        fs::create_dir_all(&task).unwrap();
        fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
        fs::write(workspace.join("README.md"), "Fixture").unwrap();
        fs::write(task.join("checklist.md"), "# Task T0999 — Fixture\n## Status: 🟡 In progress\n**Epic:** E9999-fixture\n## 👉 What's left\n- [ ] Phase 1 — Work\n## Goal\nTest continuation.\n## Phases\n### Phase 1 — Work\n- [ ] Work\n").unwrap();
        let scheduler = json!({"runState":"preflight","runId":"run-1","attempt":1,"controller":"test","taskPath":task,
            "version":null,"piSession":"rpc-1","piSessionName":"Original name","piSessionPath":"/fixture/session.jsonl",
            "continuationOf":null,"executionModel":"fixture","sessionCostUsd":2.5,"started":"2026-09-27T09:00:00Z",
            "lastHeartbeat":"2026-09-27T10:00:00Z","pauseRequested":null,"stopRequested":null,"stopReason":null,"lastOutcome":"Operator gate"});
        write(&task.join("kanban.json"), &json!({
            "schemaVersion":3,"phaseDeclaredAt":null,"localValidation":{"version":2,"legacyFailure":null,"requirements":[],"observations":[]},"modeType":"Dispatcher-managed","autonomyLevel":"A3","ownerSession":null,
            "lastUpdated":"2026-09-27T10:00:00Z","allowedActions":[],"forbiddenActions":[],"timeBudget":null,
            "stopConditions":[],"lanePersona":null,"hitlGates":{"qaManualSmoke":true,"reviewPr":true,"deployRelease":true},
            "currentLane":"Review/PR","substate":"Needs operator","returnCount":0,"targetReturnLane":null,
            "repositories":[],"guardrails":[],"handoffNextAction":"Resolve bounded design choice", "handoffResumePrompt":"Old hint",
            "handoffEvidence":"Operator design decision needed","transitions":[],"pushback":null,"warnings":[],
            "historicalExecutionEvidence":[],"implementationStartedAt":"2026-09-27T09:00:00Z","planningSessionCostUsd":4.0,
            "successor":"epics/E9999-fixture/T1000-next",
            "scheduler":scheduler
        })).unwrap();
        let runtime = workspace.join("runtime");
        fs::create_dir(&runtime).unwrap();
        write(
            &runtime.join("task-start-protocol.json"),
            &json!({"taskStart":1}),
        )
        .unwrap();
        write(
            &runtime.join("task-continue-protocol.json"),
            &json!({"taskContinue":1}),
        )
        .unwrap();
        let channel = Channel::provision(
            &workspace.join("channels"),
            &workspace,
            "rpc-1",
            task.to_str(),
            Some("/fixture/session.jsonl"),
            &runtime,
        )
        .unwrap()
        .unwrap();
        let mut result = Self {
            root,
            task,
            channel,
        };
        result.change(|value| {
            value["scheduler"]["runState"] = json!("needs-operator");
            value["scheduler"]["piSession"] = json!("rpc-1 cockpit:6");
        });
        result
    }
    fn workspace(&self) -> PathBuf {
        self.root.path().canonicalize().unwrap()
    }
    fn change(&mut self, change: impl FnOnce(&mut Value)) {
        let mut value = read(&self.task.join("kanban.json")).unwrap();
        change(&mut value);
        write(&self.task.join("kanban.json"), &value).unwrap();
    }
    fn v3_waiting(&mut self, condition: &str) {
        self.change(|v| {
            v["schemaVersion"] = json!(3);
            v["currentLane"] = json!("QA");
            v["substate"] = json!(condition);
            v["phaseDeclaredAt"] = json!("2026-09-27T10:00:00Z");
            v["localValidation"] =
                json!({"version":2,"legacyFailure":null,"requirements":[],"observations":[]});
        });
        if let Ok(writer) = std::env::var("PIVAN_V3_WORKER_WRITER") {
            use std::io::Write;
            use std::process::Stdio;
            self.change(|v| v["scheduler"]["runState"] = json!("running"));
            let before = read(&self.task.join("kanban.json")).unwrap();
            let mut child = Command::new("node")
                .arg(writer)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(&serde_json::to_vec(&before).unwrap())
                .unwrap();
            let output = child.wait_with_output().unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            let produced: Value = serde_json::from_slice(&output.stdout).unwrap();
            assert_eq!(produced["scheduler"]["runState"], "needs-operator");
            for field in [
                "currentLane",
                "substate",
                "phaseDeclaredAt",
                "hitlGates",
                "localValidation",
            ] {
                assert_eq!(produced[field], before[field]);
            }
            write(&self.task.join("kanban.json"), &produced).unwrap();
        }
    }
    fn request(&mut self) -> String {
        self.channel.operator_input("Use the proposed design and continue this task in this conversation; do not waive the saved merge/deploy gates.").unwrap();
        self.request_for(self.channel.messages.last().unwrap().clone())
    }
    fn request_for(&self, message: String) -> String {
        let id = "a".repeat(64);
        let request = ContinueRequest {
            task_continue: 1,
            id: id.clone(),
            operator_message_id: message,
            target: self.task.to_string_lossy().into(),
            target_identity: crate::task_successor::directory_identity(&self.task).unwrap(),
            run_id: "run-1".into(),
            rpc_session_id: "rpc-1".into(),
            session_path: "/fixture/session.jsonl".into(),
            checklist_sha256: digest(&text(&self.task.join("checklist.md")).unwrap()),
            kanban_sha256: digest(&text(&self.task.join("kanban.json")).unwrap()),
            phase: "implementation".into(),
            next_action: "Implement approved design".into(),
            evidence: "Operator resolved the design choice; remaining gates preserved".into(),
        };
        write(
            &self.channel.directory.join(format!("continue-{id}.json")),
            &request,
        )
        .unwrap();
        id
    }
    fn claim(&mut self, id: &str) -> Result<Value, String> {
        self.channel
            .operation(&self.workspace(), "claim", Some(id), None)
    }
    fn checkpoint(&self) -> std::process::Output {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        Command::new(std::env::var("PIVAN_HARNESS_PYTHON").unwrap_or_else(|_| "python3".into()))
            .arg(repo.join("tools/pivan-harness/cli.py"))
            .arg("--workspace")
            .arg(self.workspace())
            .args(["checklist", "update"])
            .arg(self.task.join("checklist.md"))
            .arg("--content-file")
            .arg(self.task.join("checklist.md"))
            .args([
                "--expected-sha256",
                &digest(&text(&self.task.join("checklist.md")).unwrap()),
                "--expected-kanban-sha256",
                &digest(&text(&self.task.join("kanban.json")).unwrap()),
                "--run-id",
                "run-1",
                "--phase",
                "qa",
                "--next-action",
                "Native helper smoke",
                "--evidence",
                "Same-worker continuation acknowledged",
            ])
            .env_remove("BASH_ENV")
            .env_remove("ENV")
            .output()
            .unwrap()
    }
}

#[test]
fn same_worker_native_authority_resolves_gate_without_checkpoint_or_launch_permission() {
    let mut f = Fixture::new();
    let original = read(&f.task.join("kanban.json")).unwrap();
    let observation = f.checkpoint();
    assert!(
        observation.status.success(),
        "{}",
        String::from_utf8_lossy(&observation.stderr)
    );
    let observed = read(&f.task.join("kanban.json")).unwrap();
    // V3 factual phase/checklist updates never resolve native operator wait.
    assert_eq!(observed["scheduler"], original["scheduler"]);
    assert_eq!(observed["hitlGates"], original["hitlGates"]);
    assert_eq!(observed["localValidation"], original["localValidation"]);
    assert_eq!(
        f.channel
            .operation(&f.workspace(), "pending", None, None)
            .unwrap(),
        json!([])
    );
    assert!(f.channel.attempts.is_empty());
    let before = read(&f.task.join("kanban.json")).unwrap();
    let id = f.request();
    assert_eq!(
        f.channel
            .operation(&f.workspace(), "pending", None, None)
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(f.claim(&id).unwrap()["status"], "applied");
    let after = read(&f.task.join("kanban.json")).unwrap();
    let mut scheduler = before["scheduler"].clone();
    scheduler["runState"] = json!("running");
    scheduler["lastOutcome"] = json!("Native operator-authorized same-worker continuation");
    assert_eq!(after["scheduler"], scheduler);
    for field in [
        "hitlGates",
        "successor",
        "implementationStartedAt",
        "planningSessionCostUsd",
        "repositories",
        "guardrails",
        "warnings",
    ] {
        assert_eq!(after[field], before[field], "{field}");
    }
    assert_eq!(
        after["historicalExecutionEvidence"][0]["value"],
        before["handoffEvidence"]
    );
    assert!(f.channel.attempts.is_empty());
    assert!(!f.workspace().join(".pivan/kanban-start-claims").exists());
    assert_eq!(f.claim(&id).unwrap()["status"], "already-consumed");
    let pass = f.checkpoint();
    assert!(
        pass.status.success(),
        "{}",
        String::from_utf8_lossy(&pass.stderr)
    );
    assert_eq!(
        read(&f.task.join("kanban.json")).unwrap()["currentLane"],
        "QA"
    );
}

#[test]
fn v3_operator_resolution_preserves_working_and_blocked_declarations() {
    for condition in ["Working", "Blocked"] {
        let mut f = Fixture::new();
        f.v3_waiting(condition);
        let before = read(&f.task.join("kanban.json")).unwrap();
        let id = f.request();
        assert_eq!(f.claim(&id).unwrap()["status"], "applied", "{condition}");
        let after = read(&f.task.join("kanban.json")).unwrap();
        for field in [
            "currentLane",
            "substate",
            "phaseDeclaredAt",
            "hitlGates",
            "localValidation",
        ] {
            assert_eq!(before[field], after[field], "{condition}/{field}");
        }
        assert_eq!(after["scheduler"]["runState"], "running");
        assert!(f.channel.attempts.is_empty());
        assert_eq!(f.claim(&id).unwrap()["status"], "already-consumed");
    }
}

#[test]
fn v3_working_without_operator_wait_or_provenance_cannot_continue() {
    for case in [
        "running",
        "missing-consent",
        "stop",
        "pause",
        "guardrail",
        "foreign",
    ] {
        let mut f = Fixture::new();
        f.v3_waiting("Working");
        let id = f.request();
        match case {
            "running" => f.change(|v| v["scheduler"]["runState"] = json!("running")),
            "missing-consent" => f.channel.continuation.messages.clear(),
            "stop" => f.change(|v| v["scheduler"]["stopRequested"] = json!(true)),
            "pause" => f.change(|v| v["scheduler"]["pauseRequested"] = json!(true)),
            "guardrail" => f.change(|v| v["guardrails"] = json!([{"status":"failed"}])),
            "foreign" => f.change(|v| v["scheduler"]["piSession"] = json!("foreign")),
            _ => unreachable!(),
        }
        let before = fs::read(f.task.join("kanban.json")).unwrap();
        assert_eq!(f.claim(&id).unwrap()["status"], "rejected", "{case}");
        assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
        assert!(f.channel.attempts.is_empty());
    }
}

#[test]
fn gate_resolution_requires_fresh_native_message_and_exact_ownership() {
    for case in [
        "forged",
        "generated",
        "pregate",
        "stale",
        "stop",
        "pause",
        "cancelled",
        "done",
        "failed",
        "guardrail",
        "ci",
        "foreign",
        "session",
        "run",
        "replaced",
        "invalidated",
        "reassigned",
        "expired",
        "capability",
        "recovery",
        "writer",
    ] {
        let mut f = Fixture::new();
        let id = f.request();
        let mut writer = None;
        match case {
            "forged" => {
                let path = f.channel.directory.join(format!("continue-{id}.json"));
                let mut value = read(&path).unwrap();
                value["operatorMessageId"] = json!("f".repeat(64));
                write(&path, &value).unwrap();
            }
            "generated" => f.channel.messages.clear(),
            "pregate" => f.channel.continuation.messages.clear(),
            "stale" => f.change(|v| v["handoffEvidence"] = json!("New gate")),
            "stop" => f.change(|v| v["scheduler"]["stopRequested"] = json!(true)),
            "pause" => f.change(|v| v["scheduler"]["pauseRequested"] = json!(true)),
            "cancelled" => f.channel.settle(true).unwrap(),
            "done" => fs::write(f.task.join("checklist.md"), "## Status: ✅ Done\n").unwrap(),
            "failed" => f.change(|v| v["scheduler"]["runState"] = json!("failed")),
            "guardrail" => f.change(|v| v["guardrails"] = json!([{"status":"needs-operator"}])),
            "ci" => f.change(|v| v["remoteCi"] = json!({"activeRequests":[{"state":"failed"}]})),
            "foreign" => f.change(|v| v["scheduler"]["taskPath"] = json!("/foreign/task")),
            "session" => f.change(|v| v["scheduler"]["piSession"] = json!("foreign cockpit:6")),
            "run" => f.change(|v| v["scheduler"]["runId"] = json!("replacement")),
            "replaced" => {
                fs::rename(&f.task, f.task.with_extension("old")).unwrap();
                fs::create_dir(&f.task).unwrap();
                for name in ["checklist.md", "kanban.json"] {
                    fs::copy(f.task.with_extension("old").join(name), f.task.join(name)).unwrap();
                }
            }
            "invalidated" => f.channel.invalidate(),
            "reassigned" => f.channel.invalidate_continuation(),
            "expired" => {
                for _ in 0..64 {
                    f.channel
                        .operator_input("Unrelated chat is not an approval")
                        .unwrap();
                }
            }
            "capability" => f.channel.context.task_continue = None,
            "recovery" => {
                let scratch = f.workspace().join("tmp/E9999/T0999");
                fs::create_dir_all(&scratch).unwrap();
                fs::write(scratch.join("checkpoint-incomplete.json"), "{}").unwrap();
            }
            "writer" => {
                let lease = crate::task_resource_fence::admit(&f.workspace()).unwrap();
                lease
                    .record_write(&f.workspace(), &f.task.join("kanban.json"))
                    .unwrap();
                writer = Some(lease);
            }
            _ => unreachable!(),
        }
        let before = fs::read(f.task.join("kanban.json")).unwrap();
        let result = f.claim(&id);
        assert!(
            result.is_err() || result.unwrap()["status"] == "rejected",
            "{case}"
        );
        assert_eq!(
            fs::read(f.task.join("kanban.json")).unwrap(),
            before,
            "{case}"
        );
        assert!(f.channel.attempts.is_empty());
        drop(writer);
    }
}

#[test]
fn wrong_state_continuation_rejection_names_state_and_recovery_route() {
    let mut f = Fixture::new();
    let id = f.request();
    f.change(|v| {
        v["currentLane"] = json!("Review/PR");
        v["substate"] = json!("Validation failed");
        v["scheduler"]["runState"] = json!("failed");
    });
    let rejection = f.claim(&id).unwrap();
    assert_eq!(rejection["status"], "rejected");
    let message = rejection["message"].as_str().unwrap();
    assert!(message.contains("Current task state: status=🟡 In progress, lane=Review/PR, substate=Validation failed, runState=failed"), "{message}");
    assert!(
        message.contains("local check failures are script-owned evidence"),
        "{message}"
    );
}

#[test]
fn arbitrary_chat_is_not_an_automatic_resume_and_replayed_message_cannot_resolve_a_new_gate() {
    let mut f = Fixture::new();
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    f.channel
        .operator_input("What is the current status?")
        .unwrap();
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    assert!(f
        .channel
        .operation(&f.workspace(), "pending", None, None)
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty());
    let id = f.request();
    let message = f.channel.messages.last().unwrap().clone();
    assert_eq!(f.claim(&id).unwrap()["status"], "applied");
    f.change(|v| {
        v["scheduler"]["runState"] = json!("needs-operator");
        v["currentLane"] = json!("Review/PR");
        v["substate"] = json!("Needs operator");
    });
    f.request_for(message);
    let new_id = "b".repeat(64);
    let mut replay = read(&f.channel.directory.join(format!("continue-{id}.json"))).unwrap();
    replay["id"] = json!(new_id);
    write(
        &f.channel.directory.join(format!("continue-{new_id}.json")),
        &replay,
    )
    .unwrap();
    assert_eq!(f.claim(&new_id).unwrap()["status"], "rejected");
}

#[test]
fn persistence_failure_retains_recovery_and_never_replays() {
    use std::os::unix::fs::PermissionsExt;
    let mut f = Fixture::new();
    let id = f.request();
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    fs::set_permissions(&f.channel.directory, fs::Permissions::from_mode(0o500)).unwrap();
    let result = f.claim(&id);
    fs::set_permissions(&f.channel.directory, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(result.is_err());
    assert!(f.channel.continuation.uncertain);
    assert!(f
        .workspace()
        .join("tmp/E9999/T0999/checkpoint-incomplete.json")
        .exists());
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    assert_eq!(f.claim(&id).unwrap()["status"], "uncertain");
    assert!(!f.checkpoint().status.success());
}
