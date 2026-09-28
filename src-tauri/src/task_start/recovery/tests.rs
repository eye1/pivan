use super::*;
use std::process::Command;

struct Fixture {
    root: tempfile::TempDir,
    task: PathBuf,
    repo: PathBuf,
    channel: Channel,
    sequence: u64,
}
impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let task = workspace.join("epics/E9999-fixture/T0999-fixture");
        fs::create_dir_all(task.join("content")).unwrap();
        fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
        fs::write(workspace.join("README.md"), "Fixture").unwrap();
        fs::write(task.join("checklist.md"),"# Task T0999 — Fixture\n## Status: 🟡 In progress\n**Epic:** E9999-fixture\n## 👉 What's left\n- [ ] Phase 1 — Work\n## Goal\nTest recovery.\n## Phases\n### Phase 1 — Work\n- [ ] Work\n").unwrap();
        let scheduler = json!({"runState":"preflight","runId":"run-1","attempt":1,"controller":"test","taskPath":task,
            "version":null,"piSession":"rpc-1","piSessionName":"Original","piSessionPath":"/fixture/session.jsonl",
            "continuationOf":null,"executionModel":"fixture","sessionCostUsd":2.5,"started":"2026-09-27T09:00:00Z",
            "lastHeartbeat":"2026-09-27T10:00:00Z","pauseRequested":null,"stopRequested":null,"stopReason":null,"lastOutcome":"Work"});
        write(&task.join("kanban.json"),&json!({
            "schemaVersion":1,"modeType":"Dispatcher-managed","autonomyLevel":"A3","ownerSession":null,
            "lastUpdated":"2026-09-27T10:00:00Z","allowedActions":[],"forbiddenActions":[],"timeBudget":null,
            "stopConditions":[],"lanePersona":null,"hitlGates":{"qaManualSmoke":false,"reviewPr":false,"deployRelease":false},
            "currentLane":"Coding","substate":"Running","returnCount":0,"targetReturnLane":null,
            "repositories":[],"guardrails":[],"handoffNextAction":"Work","handoffResumePrompt":null,
            "handoffEvidence":"Work authorized","transitions":[],"pushback":null,"warnings":[],"historicalExecutionEvidence":[],
            "implementationStartedAt":"2026-09-27T09:00:00Z","planningSessionCostUsd":4.0,
            "scheduler":scheduler
        })).unwrap();
        write(&task.join("content/recovery-contract.json"),&json!({"schemaVersion":1,"requirements":[
            {"id":"final","kind":"final-validation","repository":"fixture","argv":["/bin/sh","validate.sh"]},
            {"id":"smoke","kind":"smoke","repository":"fixture","argv":["/bin/sh","smoke.sh"]}
        ]})).unwrap();
        let repo = workspace.join("source");
        fs::create_dir(&repo).unwrap();
        git(&repo, &["init", "-q"]);
        git(&repo, &["config", "user.name", "Fixture"]);
        git(&repo, &["config", "user.email", "fixture@example.invalid"]);
        fs::write(repo.join("validate.sh"), "grep -qx pass check-state\n").unwrap();
        fs::write(repo.join("smoke.sh"), "grep -qx pass smoke-state\n").unwrap();
        fs::write(repo.join("check-state"), "fail\n").unwrap();
        fs::write(repo.join("smoke-state"), "pass\n").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-qm", "fixture"]);
        let aliases = workspace.join("tmp/E9999/T0999/source-worktrees");
        fs::create_dir_all(&aliases).unwrap();
        std::os::unix::fs::symlink(&repo, aliases.join("fixture")).unwrap();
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
        write(
            &runtime.join("task-recover-protocol.json"),
            &json!({"taskRecover":1}),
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
        let mut fixture = Self {
            root,
            task,
            repo,
            channel,
            sequence: 0,
        };
        fixture.change(|v| {
            v["scheduler"]["runState"] = json!("running");
            v["scheduler"]["piSession"] = json!("rpc-1 cockpit:6");
        });
        fixture
    }
    fn workspace(&self) -> PathBuf {
        self.root.path().canonicalize().unwrap()
    }
    fn change(&mut self, f: impl FnOnce(&mut Value)) {
        let mut v = read(&self.task.join("kanban.json")).unwrap();
        f(&mut v);
        write(&self.task.join("kanban.json"), &v).unwrap();
    }
    fn request(&mut self, requirement: Option<&str>) -> String {
        self.sequence += 1;
        let id = format!("{:064x}", self.sequence);
        let request = RecoveryRequest {
            task_recover: 1,
            id: id.clone(),
            target: self.task.to_string_lossy().into(),
            target_identity: crate::task_successor::directory_identity(&self.task).unwrap(),
            run_id: "run-1".into(),
            rpc_session_id: "rpc-1".into(),
            session_path: "/fixture/session.jsonl".into(),
            checklist_sha256: digest(&text(&self.task.join("checklist.md")).unwrap()),
            kanban_sha256: digest(&text(&self.task.join("kanban.json")).unwrap()),
            phase: "qa".into(),
            next_action: "Finish authorized task".into(),
            evidence: "Required checks observed; other close gates retained".into(),
            requirement: requirement.map(str::to_owned),
            cancel_smoke: None,
            operator_message_id: None,
        };
        write(
            &self.channel.directory.join(format!(
                "{}-{id}.json",
                if requirement.is_some() {
                    "check"
                } else {
                    "recover"
                }
            )),
            &request,
        )
        .unwrap();
        id
    }
    fn check(&mut self, requirement: &str) -> Value {
        let id = self.request(Some(requirement));
        let job = self.channel.begin_check(&self.workspace(), &id).unwrap();
        let outcome = job.execute();
        self.channel.finish_check(job, outcome).unwrap()
    }
    fn repair(&self) {
        fs::write(self.repo.join("check-state"), "pass\n").unwrap();
        git(&self.repo, &["add", "."]);
        git(&self.repo, &["commit", "-qm", "repair"]);
    }
    fn repaired(&mut self) {
        assert_eq!(self.check("final")["passed"], false);
        self.repair();
        assert_eq!(self.check("final")["passed"], true);
        assert_eq!(self.check("smoke")["passed"], true);
    }
    fn recover(&mut self, id: &str) -> Value {
        self.channel
            .operation(&self.workspace(), "claim", Some(id), None)
            .unwrap()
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
                "review-pr",
                "--next-action",
                "Finish fixture",
                "--evidence",
                "Native recovery acknowledged",
            ])
            .env_remove("BASH_ENV")
            .env_remove("ENV")
            .output()
            .unwrap()
    }
}
fn git(repo: &Path, args: &[&str]) {
    let o = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
}

#[test]
fn real_child_repair_and_native_recovery_unlock_checkpoint_without_operator_or_new_worker() {
    let mut f = Fixture::new();
    let before = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(f.check("final")["passed"], false);
    assert!(!f.checkpoint().status.success());
    f.repair();
    assert_eq!(f.check("final")["passed"], true);
    let incomplete = f.request(None);
    assert_eq!(f.recover(&incomplete)["status"], "rejected");
    assert_eq!(f.check("smoke")["passed"], true);
    let id = f.request(None);
    assert_eq!(f.recover(&id)["status"], "applied");
    let after = read(&f.task.join("kanban.json")).unwrap();
    for field in [
        "hitlGates",
        "repositories",
        "guardrails",
        "implementationStartedAt",
        "planningSessionCostUsd",
    ] {
        assert_eq!(after[field], before[field], "{field}");
    }
    for field in [
        "runId",
        "attempt",
        "piSession",
        "piSessionPath",
        "started",
        "sessionCostUsd",
    ] {
        assert_eq!(
            after["scheduler"][field], before["scheduler"][field],
            "{field}"
        );
    }
    assert!(after["historicalExecutionEvidence"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["field"] == "nativeRecoveryReceipts"));
    assert!(f.channel.attempts.is_empty());
    assert!(f.channel.messages.is_empty());
    assert_eq!(f.recover(&id)["status"], "already-consumed");
    let pass = f.checkpoint();
    assert!(
        pass.status.success(),
        "{}",
        String::from_utf8_lossy(&pass.stderr)
    );
}

#[test]
fn recovery_rejects_stale_foreign_failed_and_unresolved_authority_with_unchanged_task_bytes() {
    for case in [
        "head",
        "dirty",
        "receipt",
        "failed",
        "generation",
        "contract",
        "stop",
        "pause",
        "gate",
        "guardrail",
        "ci",
        "run",
        "rpc",
        "session",
        "task",
        "checklist",
        "reassigned",
        "disconnected",
        "capability",
        "writer",
        "incomplete",
        "new-failure",
    ] {
        let mut f = Fixture::new();
        f.repaired();
        let id = f.request(None);
        let mut writer = None;
        match case {
            "head" => git(&f.repo, &["commit", "--allow-empty", "-qm", "new head"]),
            "dirty" => fs::write(f.repo.join("new-file"), "dirty").unwrap(),
            "receipt" => {
                f.channel.recovery.receipts.clear();
            }
            "failed" => f.channel.recovery.receipts.get_mut("final").unwrap().passed = false,
            "generation" => f.channel.recovery.generation += 1,
            "contract" => fs::write(f.task.join("content/recovery-contract.json"), "{}").unwrap(),
            "stop" => f.change(|v| v["scheduler"]["stopRequested"] = json!(true)),
            "pause" => f.change(|v| v["scheduler"]["pauseRequested"] = json!(true)),
            "gate" => f.change(|v| v["hitlGates"]["reviewPr"] = json!(true)),
            "guardrail" => f.change(|v| v["guardrails"] = json!([{"status":"failed"}])),
            "ci" => f.change(|v| v["remoteCi"] = json!({"activeRequests":[{"state":"failed"}]})),
            "run" => f.change(|v| v["scheduler"]["runId"] = json!("other")),
            "rpc" => f.change(|v| v["scheduler"]["piSession"] = json!("other")),
            "session" => f.change(|v| v["scheduler"]["piSessionPath"] = json!("other")),
            "task" => f.change(|v| v["scheduler"]["taskPath"] = json!("/other")),
            "checklist" => fs::write(f.task.join("checklist.md"), "## Status: ✅ Done\n").unwrap(),
            "reassigned" => f.channel.invalidate_continuation(),
            "disconnected" => f.channel.invalidate(),
            "capability" => f.channel.context.task_recover = None,
            "writer" => {
                let lease = crate::task_resource_fence::admit(&f.workspace()).unwrap();
                lease
                    .record_write(&f.workspace(), &f.task.join("kanban.json"))
                    .unwrap();
                writer = Some(lease);
            }
            "incomplete" => fs::write(
                f.workspace()
                    .join("tmp/E9999/T0999/checkpoint-incomplete.json"),
                "{}",
            )
            .unwrap(),
            "new-failure" => f.change(|v| v["handoffEvidence"] = json!("Another current failure")),
            _ => unreachable!(),
        }
        let bytes = fs::read(f.task.join("kanban.json")).unwrap();
        let result = f
            .channel
            .operation(&f.workspace(), "claim", Some(&id), None);
        assert!(
            result.is_err() || result.unwrap()["status"] == "rejected",
            "{case}"
        );
        assert_eq!(
            fs::read(f.task.join("kanban.json")).unwrap(),
            bytes,
            "{case}"
        );
        assert!(f.channel.attempts.is_empty());
        drop(writer);
    }
}

#[test]
fn unknown_and_focused_checks_or_unregistered_failure_cannot_mint_recovery_authority() {
    let mut f = Fixture::new();
    let id = f.request(Some("focused"));
    assert!(f.channel.begin_check(&f.workspace(), &id).is_err());
    f.change(|v| {
        v["scheduler"]["runState"] = json!("failed");
        v["currentLane"] = json!("Review/PR");
        v["substate"] = json!("Validation failed");
    });
    let id = f.request(Some("final"));
    assert!(f.channel.begin_check(&f.workspace(), &id).is_err());
    let id = f.request(None);
    assert_eq!(f.recover(&id)["status"], "rejected");
}

#[test]
fn stop_during_check_does_not_resurrect_or_overwrite_newer_task_facts() {
    let mut f = Fixture::new();
    f.repair();
    let id = f.request(Some("final"));
    let job = f.channel.begin_check(&f.workspace(), &id).unwrap();
    f.change(|v| v["scheduler"]["stopRequested"] = json!(true));
    let before = fs::read(f.task.join("kanban.json")).unwrap();
    let execution = job.execute();
    assert_eq!(
        f.channel.finish_check(job, execution).unwrap()["status"],
        "rejected"
    );
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    assert!(f.channel.recovery.receipts.is_empty());
}

#[test]
fn explicit_native_smoke_cancellation_is_historical_not_a_pass() {
    let mut f = Fixture::new();
    assert_eq!(f.check("final")["passed"], false);
    f.repair();
    assert_eq!(f.check("final")["passed"], true);
    f.channel
        .operator_input(
            "Cancel the smoke requirement for this fixture and continue; do not waive validation.",
        )
        .unwrap();
    let id = f.request(None);
    let path = f.channel.directory.join(format!("recover-{id}.json"));
    let mut request = read(&path).unwrap();
    request["cancelSmoke"] = json!("smoke");
    request["operatorMessageId"] = json!(f.channel.messages.last().unwrap());
    write(&path, &request).unwrap();
    assert_eq!(f.recover(&id)["status"], "applied");
    let metadata = read(&f.task.join("kanban.json")).unwrap();
    let history = metadata["historicalExecutionEvidence"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["field"] == "nativeRecoveryReceipts")
        .unwrap();
    assert_eq!(history["value"][1]["status"], "cancelled");
    assert!(history["value"][1].get("passed").is_none());
}

#[test]
fn current_cost_and_delivered_pr_facts_survive_check_completion_and_recovery() {
    let mut f = Fixture::new();
    assert_eq!(f.check("final")["passed"], false);
    f.repair();
    let id = f.request(Some("final"));
    let job = f.channel.begin_check(&f.workspace(), &id).unwrap();
    let execution = job.execute();
    f.change(|v| {
        v["scheduler"]["sessionCostUsd"] = json!(19.5);
        v["repositories"] = json!([{"name":"fixture","baseBranch":"main","featureBranch":"task-fixture","deployTarget":null,"pullRequests":[{"number":1,"url":"https://github.com/example/fixture/pull/1","state":"MERGED","ci":"passed","taskLink":"fixture"}]}]);
    });
    assert_eq!(
        f.channel.finish_check(job, execution).unwrap()["passed"],
        true
    );
    assert_eq!(f.check("smoke")["passed"], true);
    let before = read(&f.task.join("kanban.json")).unwrap();
    let id = f.request(None);
    assert_eq!(f.recover(&id)["status"], "applied");
    let after = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(after["scheduler"]["sessionCostUsd"], 19.5);
    assert_eq!(after["repositories"], before["repositories"]);
}

#[test]
fn partial_recovery_persistence_fences_checkpoint_and_duplicate_requests() {
    let mut f = Fixture::new();
    f.repaired();
    let id = f.request(None);
    fs::create_dir(f.channel.directory.join(format!("commit-{id}.json"))).unwrap();
    assert_eq!(f.recover(&id)["status"], "uncertain");
    assert!(f
        .workspace()
        .join("tmp/E9999/T0999/checkpoint-incomplete.json")
        .exists());
    assert!(!f.checkpoint().status.success());
    assert_eq!(f.recover(&id)["status"], "already-consumed");
    let second = f.request(None);
    assert_eq!(f.recover(&second)["status"], "uncertain");
}

#[test]
fn copied_chat_and_final_validation_cancellation_do_not_waive_checks() {
    for cancel in ["smoke", "final"] {
        let mut f = Fixture::new();
        f.repaired();
        let id = f.request(None);
        let path = f.channel.directory.join(format!("recover-{id}.json"));
        let mut request = read(&path).unwrap();
        request["cancelSmoke"] = json!(cancel);
        request["operatorMessageId"] = json!("a".repeat(64));
        write(&path, &request).unwrap();
        let before = fs::read(f.task.join("kanban.json")).unwrap();
        assert_eq!(f.recover(&id)["status"], "rejected");
        assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), before);
    }
}

#[test]
fn contract_validation_rejects_missing_final_unknown_kinds_and_ambiguous_requirements() {
    let base = json!({"schemaVersion":1,"requirements":[{"id":"final","kind":"final-validation","repository":"repo","argv":["/bin/sh","validate.sh"]}]});
    for case in [
        "version",
        "empty",
        "duplicate",
        "traversal",
        "argv",
        "smoke-only",
        "focused",
    ] {
        let mut value = base.clone();
        match case {
            "version" => value["schemaVersion"] = json!(2),
            "empty" => value["requirements"] = json!([]),
            "duplicate" => {
                value["requirements"] = json!([base["requirements"][0], base["requirements"][0]])
            }
            "traversal" => value["requirements"][0]["repository"] = json!("../outside"),
            "argv" => value["requirements"][0]["argv"] = json!([]),
            "smoke-only" => value["requirements"][0]["kind"] = json!("smoke"),
            "focused" => value["requirements"][0]["kind"] = json!("focused"),
            _ => unreachable!(),
        }
        let contract = serde_json::from_value::<RecoveryContract>(value);
        assert!(
            contract.is_err() || policy::validate_contract(&contract.unwrap()).is_err(),
            "{case}"
        );
    }
    assert!(policy::validate_contract(&serde_json::from_value(base).unwrap()).is_ok());
}
