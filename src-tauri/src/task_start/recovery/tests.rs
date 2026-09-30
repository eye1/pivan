use super::*;
use std::process::Command;

fn executable(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

struct Fixture {
    root: tempfile::TempDir,
    task: PathBuf,
    repo: PathBuf,
    channel: Channel,
    sequence: u64,
}
impl Fixture {
    fn new() -> Self {
        Self::with_contract(true)
    }
    fn with_contract(captured: bool) -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let task = workspace.join("epics/E9999-fixture/T0999-fixture");
        fs::create_dir_all(task.join("content")).unwrap();
        fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
        fs::write(workspace.join("README.md"), "Fixture").unwrap();
        fs::write(task.join("checklist.md"),"# Task T0999 — Fixture\n## Status: 🟡 In progress\n**Epic:** E9999-fixture\n## 👉 What's left\n- [ ] Phase 1 — Work\n## Goal\nTest recovery.\n## Phases\n### Phase 1 — Work\n- [ ] Work\n").unwrap();
        let session_path = workspace.join("session.jsonl");
        fs::write(&session_path, "{\"type\":\"session\",\"version\":3}\n").unwrap();
        let scheduler = json!({"runState":"preflight","runId":"run-1","attempt":1,"controller":"test","taskPath":task,
            "version":null,"piSession":"rpc-1","piSessionName":"Original","piSessionPath":session_path,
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
            &json!({"taskRecover": if captured { 1 } else { 2 }}),
        )
        .unwrap();
        if !captured {
            fs::remove_file(task.join("content/recovery-contract.json")).unwrap();
        }
        let channel = Channel::provision(
            &workspace.join("channels"),
            &workspace,
            "rpc-1",
            task.to_str(),
            session_path.to_str(),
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
            task_recover: self.channel.context.task_recover.unwrap(),
            id: id.clone(),
            target: self.task.to_string_lossy().into(),
            target_identity: crate::task_successor::directory_identity(&self.task).unwrap(),
            run_id: "run-1".into(),
            rpc_session_id: self.channel.context.rpc_session_id.clone(),
            session_path: self.channel.context.session_path.clone().unwrap(),
            checklist_sha256: digest(&text(&self.task.join("checklist.md")).unwrap()),
            kanban_sha256: digest(&text(&self.task.join("kanban.json")).unwrap()),
            phase: "qa".into(),
            next_action: "Finish authorized task".into(),
            evidence: "Required checks observed; other close gates retained".into(),
            requirement: requirement.map(str::to_owned),
            check: if self.channel.context.task_recover == Some(2) {
                requirement.map(|name| pivan_domain::task_authority::recovery::Requirement {
                    id: name.into(),
                    kind: if name == "smoke" {
                        CheckKind::Smoke
                    } else {
                        CheckKind::FinalValidation
                    },
                    repository: "fixture".into(),
                    argv: vec![
                        "/bin/sh".into(),
                        if name == "smoke" {
                            "smoke.sh"
                        } else {
                            "validate.sh"
                        }
                        .into(),
                    ],
                })
            } else {
                None
            },
            supersedes_legacy: if requirement == Some("final") {
                self.channel
                    .recovery
                    .validation
                    .as_ref()
                    .and_then(|v| v.legacy_failure.clone())
            } else {
                None
            },
            report: None,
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
fn pending_check_requests_include_bound_task_path_for_setup_guidance() {
    let mut f = Fixture::new();
    let id = f.request(Some("final"));
    let pending = f
        .channel
        .operation(&f.workspace(), "pending", None, None)
        .unwrap();
    let request = &pending.as_array().unwrap()[0];
    assert_eq!(request["id"], id);
    assert_eq!(request["kind"], "check");
    assert_eq!(
        request["taskPath"].as_str(),
        Some(f.task.to_string_lossy().as_ref())
    );
}

// These controls reproduced both incident traps on the pre-refactor source.
// Real children, native ownership, helper checkpoints and failure history remain.
#[test]
fn explicit_profile_real_checks_and_helper_checkpoint_preserve_phase_and_native_owner() {
    let mut f = Fixture::with_contract(false);
    f.change(|value| {
        value["schemaVersion"] = json!(3);
        value["phaseDeclaredAt"] = json!("2026-09-30T10:00:00Z");
        value["currentLane"] = json!("QA");
        value["substate"] = json!("Working");
        value["localValidation"] =
            serde_json::to_value(pivan_domain::task::local_validation::LocalValidation::default())
                .unwrap();
    });
    // This is a disposable predeclared compatible profile, not live adoption.
    f.channel.recovery.validation = Some(Default::default());
    let before = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(f.check("final")["passed"], false);
    let after = read(&f.task.join("kanban.json")).unwrap();
    for field in [
        "currentLane",
        "substate",
        "phaseDeclaredAt",
        "scheduler",
        "hitlGates",
    ] {
        assert_eq!(after[field], before[field], "{field}");
    }
    assert!(f.checkpoint().status.success());
    let checkpoint = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(checkpoint["currentLane"], "Review/PR");
    assert_eq!(checkpoint["substate"], "Working");
    assert_eq!(checkpoint["localValidation"], after["localValidation"]);
    assert_eq!(checkpoint["scheduler"], before["scheduler"]);
    let id = f.request(None);
    let bytes = fs::read(f.task.join("kanban.json")).unwrap();
    assert_eq!(f.recover(&id)["status"], "rejected");
    assert_eq!(fs::read(f.task.join("kanban.json")).unwrap(), bytes);
    assert!(f.channel.attempts.is_empty());
}

#[test]
fn ordinary_no_contract_failure_keeps_same_worker_repair_capable() {
    let mut f = Fixture::with_contract(false);
    let output = Command::new("/bin/sh")
        .arg("validate.sh")
        .current_dir(&f.repo)
        .output()
        .unwrap();
    assert!(!output.status.success());
    f.change(|v| {
        v["currentLane"] = json!("Review/PR");
        v["substate"] = json!("Validation failed");
        v["scheduler"]["runState"] = json!("failed");
    });
    assert!(!f.checkpoint().status.success()); // Legacy metadata needs native ownership reconciliation.
    let id = f.request(None);
    assert_eq!(f.recover(&id)["status"], "applied");
    assert!(f.checkpoint().status.success());
    assert_eq!(f.check("final")["passed"], false);
    assert!(f.checkpoint().status.success()); // Failure is not worker death.
    let failed = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(failed["scheduler"]["runState"], "running");
    assert_eq!(
        failed["localValidation"]["observations"][1]["outcome"],
        "failed"
    );
    f.repair();
    assert_eq!(f.check("final")["passed"], true);
    assert_eq!(f.check("smoke")["passed"], true);
    assert!(f.checkpoint().status.success());
    assert!(f.channel.attempts.is_empty());
    assert!(!f.task.join("content/recovery-contract.json").exists());
}

#[test]
fn ordinary_check_uses_selected_python_and_managed_git_without_reordering_node() {
    let _env = crate::test_support::env_guard();
    let mut f = Fixture::with_contract(false);
    let real_git = crate::exec_env::resolved_path("git").unwrap_or_else(|| "/usr/bin/git".into());
    let selected_python = crate::exec_env::resolved_path("python3").expect("python3 for fixture");
    let tools = f.workspace().join("tooling");
    let old = tools.join("old");
    let managed = tools.join("managed");
    executable(&old.join("python3"), "echo old-python");
    executable(&old.join("node"), "echo original-node");
    executable(
        &old.join("git"),
        &format!(
            "if [ \"$1\" = --version ]; then echo 'git version 2.24.0'; exit 0; fi\nexec '{}' \"$@\"",
            real_git
        ),
    );
    let backing = tools.join("brew/git");
    executable(
        &backing,
        &format!(
            "if [ \"$1\" = --version ]; then echo 'git version 2.55.0'; exit 0; fi\nif [ \"$1\" = pivan-tool-selection ]; then echo managed-git; exit 0; fi\nexec '{}' \"$@\"",
            real_git
        ),
    );
    executable(
        &managed.join("bin/git"),
        &format!(
            "# Pivan Git/gh adapter\n# Pivan Git/gh source: {}\nexit 99",
            serde_json::json!({"source": backing, "version": "2.55.0"})
        ),
    );
    let _python = crate::test_support::EnvVarGuard::set("PIVAN_HARNESS_PYTHON", &selected_python);
    let _managed = crate::test_support::EnvVarGuard::set("PIVAN_MANAGED_GIT_TOOLS_ROOT", &managed);
    let _path =
        crate::test_support::EnvVarGuard::set("PATH", format!("{}:/usr/bin:/bin", old.display()));
    fs::write(
        f.repo.join("validate.sh"),
        "set -eu\npython_result=$(python3 -c 'print(\"selected-python\")')\ngit_result=$(git pivan-tool-selection)\nnode_result=$(node --version)\n[ \"$python_result\" = selected-python ]\n[ \"$git_result\" = managed-git ]\n[ \"$node_result\" = original-node ]\n",
    )
    .unwrap();
    git(&f.repo, &["add", "validate.sh"]);
    git(&f.repo, &["commit", "-qm", "tool selection contract"]);

    assert_eq!(f.check("final")["passed"], true);
}

#[test]
fn ordinary_final_pass_supersedes_legacy_failure_without_launch_contract() {
    let mut f = Fixture::with_contract(false);
    f.change(|v| {
        v["currentLane"] = json!("Review/PR");
        v["substate"] = json!("Validation failed");
        v["scheduler"]["runState"] = json!("failed");
    });
    f.repair();
    assert!(Command::new("/bin/sh")
        .arg("validate.sh")
        .current_dir(&f.repo)
        .status()
        .unwrap()
        .success());
    assert!(!f.checkpoint().status.success());
    let id = f.request(None);
    assert_eq!(f.recover(&id)["status"], "applied");
    let observation = f.check("final");
    assert_eq!(observation["passed"], true);
    assert!(observation["receipt"]["supersedesLegacy"].is_string());
    let metadata = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(metadata["scheduler"]["runState"], "running");
    assert_eq!(
        metadata["localValidation"]["requirements"]
            .as_array()
            .unwrap()
            .len(),
        1
    ); // Smoke still pending.
    assert!(f.checkpoint().status.success());
    assert!(f.channel.attempts.is_empty());
    assert!(!f.task.join("content/recovery-contract.json").exists());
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
    let rejection = f.recover(&id);
    assert_eq!(rejection["status"], "rejected");
    let message = rejection["message"].as_str().unwrap();
    assert!(message.contains("Current task state: status=🟡 In progress, lane=Review/PR, substate=Validation failed, runState=failed"), "{message}");
    assert!(message.contains("task-check/task-recover"), "{message}");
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
fn fresh_ordinary_failure_does_not_terminalize_worker_and_report_is_not_native_execution() {
    let mut f = Fixture::with_contract(false);
    assert_eq!(f.check("final")["passed"], false);
    assert!(f.checkpoint().status.success());
    f.repair();
    let output = Command::new("/bin/sh")
        .arg("validate.sh")
        .current_dir(&f.repo)
        .output()
        .unwrap();
    assert!(output.status.success());
    let log = f.workspace().join("tmp/E9999/T0999/ordinary-shell.log");
    fs::write(&log, output.stdout).unwrap();
    let id = f.request(Some("final"));
    let path = f.channel.directory.join(format!("check-{id}.json"));
    let mut request = read(&path).unwrap();
    request["report"] =
        json!({"revision":execution::revision(&f.repo).unwrap(),"logPath":log,"outcome":"passed"});
    write(&path, &request).unwrap();
    let job = f.channel.begin_check(&f.workspace(), &id).unwrap();
    let result = job.execute();
    let evidence = f.channel.finish_check(job, result).unwrap();
    assert_eq!(evidence["passed"], true);
    assert_eq!(evidence["receipt"]["provenance"], "worker-report");
    assert_eq!(
        f.check("smoke")["receipt"]["provenance"],
        "native-execution"
    );
    let metadata = read(&f.task.join("kanban.json")).unwrap();
    assert_eq!(metadata["scheduler"]["runState"], "running");
    assert!(metadata["localValidation"]["observations"]
        .as_array()
        .unwrap()
        .iter()
        .any(|o| o["outcome"] == "failed"));
    assert!(f.channel.attempts.is_empty());
}

#[test]
fn disconnected_v2_exact_history_rebind_requires_native_owner_absence_and_new_linkage() {
    let mut f = Fixture::with_contract(false);
    assert_eq!(f.check("final")["passed"], false);
    let old_journal = read(&f.task.join("kanban.json")).unwrap()["localValidation"].clone();
    let session = f.channel.context.session_path.clone().unwrap();
    let root = f.workspace().join("channels");
    let runtime = f.workspace().join("runtime");
    let denied = Channel::provision_with_resume(
        &root,
        &f.workspace(),
        "rpc-2",
        f.task.to_str(),
        Some(&session),
        &runtime,
        false,
    )
    .unwrap()
    .unwrap();
    assert!(denied.context.task_recover.is_none());
    f.channel.invalidate_disconnected();
    f.channel = Channel::provision_with_resume(
        &root,
        &f.workspace(),
        "rpc-2",
        f.task.to_str(),
        Some(&session),
        &runtime,
        true,
    )
    .unwrap()
    .unwrap();
    assert_eq!(f.channel.context.task_recover, Some(2));
    let stale = f.request(Some("final"));
    assert!(f.channel.begin_check(&f.workspace(), &stale).is_err());
    assert_eq!(
        read(&f.task.join("kanban.json")).unwrap()["localValidation"],
        old_journal
    );
    // Existing acknowledged Resume writer, not a check request, owns this linkage.
    f.change(|v| v["scheduler"]["piSession"] = json!("rpc-2 cockpit:7"));
    f.repair();
    assert_eq!(f.check("final")["passed"], true);
    assert!(f.checkpoint().status.success());
    assert!(f.channel.messages.is_empty());
    assert!(f.channel.attempts.is_empty());
}

#[test]
fn ordinary_repair_rejects_stale_and_independent_gates_without_mutation() {
    for case in [
        "stop",
        "pause",
        "run",
        "session",
        "guard",
        "hosted",
        "cancelled",
        "done",
        "directory",
        "journal",
        "stale",
        "definition",
    ] {
        let mut f = Fixture::with_contract(false);
        assert_eq!(f.check("final")["passed"], false);
        let id = f.request(Some("final"));
        match case {
            "stop" => f.change(|v| v["scheduler"]["stopRequested"] = json!(true)),
            "pause" => f.change(|v| v["scheduler"]["pauseRequested"] = json!(true)),
            "run" => f.change(|v| v["scheduler"]["runId"] = json!("foreign")),
            "session" => f.change(|v| v["scheduler"]["piSessionPath"] = json!("foreign")),
            "guard" => {
                f.change(|v| v["guardrails"] = json!([{"label":"security","status":"failed"}]))
            }
            "hosted" => {
                f.change(|v| v["remoteCi"] = json!({"activeRequests":[{"state":"failed"}]}))
            }
            "cancelled" => f.change(|v| v["scheduler"]["runState"] = json!("cancelled")),
            "done" => {
                let path = f.task.join("checklist.md");
                fs::write(
                    &path,
                    text(&path).unwrap().replace("🟡 In progress", "✅ Done"),
                )
                .unwrap();
            }
            "directory" => {
                fs::rename(&f.task, f.task.with_extension("old")).unwrap();
                fs::create_dir(&f.task).unwrap();
            }
            "journal" => f.change(|v| v["localValidation"]["observations"] = json!([])),
            "stale" => f.change(|v| v["handoffEvidence"] = json!("New fact")),
            "definition" => {
                let path = f.channel.directory.join(format!("check-{id}.json"));
                let mut value = read(&path).unwrap();
                value["check"]["argv"] = json!(["true"]);
                write(&path, &value).unwrap();
            }
            _ => unreachable!(),
        }
        let before = fs::read(f.task.join("kanban.json")).ok();
        let result = f.channel.begin_check(&f.workspace(), &id);
        assert!(result.is_err(), "{case}");
        let error = result.err().unwrap();
        if case == "definition" {
            assert!(error.contains("requirement 'final'"), "{error}");
            assert!(error.contains("requirement IDs are immutable"), "{error}");
            assert!(error.contains("new --requirement"), "{error}");
            assert!(
                error.contains("Focused diagnostics cannot replace final-validation or smoke"),
                "{error}"
            );
        }
        assert_eq!(fs::read(f.task.join("kanban.json")).ok(), before, "{case}");
        assert!(f.channel.attempts.is_empty());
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
