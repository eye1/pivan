#[cfg(test)]
mod contract {
    use super::super::*;
    use crate::test_support::task_world::{kanban, write_kanban, write_status, TaskWorld};
    use pivan_domain::task::metadata::{KanbanHitlGates, KanbanScheduler};
    use std::os::unix::fs::PermissionsExt;

    impl Channel {
        fn operation_with_subscription(
            &mut self,
            workspace: &Path,
            operation: &str,
            id: Option<&str>,
            outcome: Option<&str>,
            subscribe: impl FnOnce(&[&str]) -> Result<(), String>,
        ) -> Result<Value, String> {
            self.operation_with_watch(workspace, operation, id, outcome, None, subscribe)
        }
    }

    fn unexpected_history_resolver(_: Option<&str>) -> Result<Option<String>, String> {
        Err("Fresh Start must not resolve history".into())
    }

    #[test]
    fn metadata_and_protocol_encoded_bounds_include_actual_read_sentinel() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("record.json");
        for limit in [RECORD_LIMIT, TASK_METADATA_LIMIT] {
            let mut payload = "{\"text\":\"é\"}".as_bytes().to_vec();
            payload.resize(usize::try_from(limit).unwrap(), b' ');
            fs::write(&path, &payload).unwrap();
            assert_eq!(read_limited(&path, limit).unwrap(), json!({"text":"é"}));
            payload.push(b' ');
            fs::write(&path, &payload).unwrap();
            assert!(read_limited(&path, limit)
                .unwrap_err()
                .contains(&limit.to_string()));
            payload.extend_from_slice(b"more unread bytes");
            let mut reader = std::io::Cursor::new(payload);
            assert!(bounded_bytes(&mut reader, limit)
                .unwrap_err()
                .contains(&limit.to_string()));
            assert_eq!(reader.position(), limit + 1);
        }
        let mut payload = b"{}".to_vec();
        payload.resize(usize::try_from(TASK_METADATA_LIMIT).unwrap(), b' ');
        fs::write(&path, &payload).unwrap();
        assert!(read_metadata(&path).is_ok());
        assert!(read(&path).is_err());
        let alias = root.path().join("alias.json");
        std::os::unix::fs::symlink(&path, &alias).unwrap();
        assert!(read_metadata(&alias).is_err());
        assert!(read_metadata(root.path()).is_err());
        fs::write(&path, b"{broken}").unwrap();
        assert!(read_metadata(&path).is_err());
    }

    #[test]
    fn large_metadata_keeps_fresh_completion_and_current_controls() {
        let f = Fixture::new();
        f.declare(&f.a, &f.b);
        let snapshot =
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).unwrap();
        crate::task_successor::approve_chain(&f.workspace(), &snapshot).unwrap();
        let path = f.a.join("kanban.json");
        let mut metadata = read(&path).unwrap();
        metadata["transitions"] = json!((0..2000)
            .map(|index| json!({"at":"2026-10-09T12:00:00Z", "fromLane":"Coding", "toLane":"QA", "reason":format!("Synthetic retained observation {index}: original failures remain independent of completion authority.")}))
            .collect::<Vec<_>>());
        write(&path, &metadata).unwrap();
        assert!(fs::metadata(&path).unwrap().len() > 262144);
        let mut channel = Channel::provision(
            &f.workspace().join("large-channels"),
            &f.workspace(),
            "rpc-1",
            f.a.to_str(),
            Some("/session/a.jsonl"),
            &f.workspace().join("runtime"),
        )
        .unwrap()
        .unwrap();
        assert!(channel.flags.completion_enabled);
        assert_eq!(channel.context.task_path.as_deref(), f.a.to_str());
        assert_eq!(channel.context.run_id.as_deref(), Some("run-1"));
        check_worker_controls(f.a.to_str().unwrap()).unwrap();
        for control in ["stopRequested", "pauseRequested"] {
            metadata["scheduler"][control] = json!(true);
            write(&path, &metadata).unwrap();
            let before = fs::read(&path).unwrap();
            assert!(check_worker_controls(f.a.to_str().unwrap())
                .unwrap_err()
                .contains("Stop/Pause"));
            assert_eq!(fs::read(&path).unwrap(), before);
            metadata["scheduler"][control] = Value::Null;
        }
        assert!(channel.attempts.is_empty());
        metadata["currentLane"] = json!("Done");
        metadata["substate"] = json!("Complete");
        metadata["scheduler"]["runState"] = json!("failed");
        write(&path, &metadata).unwrap();
        write(
            &channel.directory.join("start-completion.json"),
            &channel.context,
        )
        .unwrap();
        let before = fs::read(&path).unwrap();
        assert_eq!(
            crate::task_successor::operation(&f.workspace(), "pending", None, None).unwrap(),
            json!([])
        );
        channel.settle(false).unwrap();
        assert!(!channel.flags.completion_enabled);
        assert_eq!(
            crate::task_successor::operation(&f.workspace(), "pending", None, None).unwrap()[0]
                ["taskPath"],
            f.b.to_str().unwrap()
        );
        channel.settle(false).unwrap();
        assert_eq!(fs::read(&path).unwrap(), before);
    }

    #[test]
    fn authority_retention_and_invalidation_do_not_block_ordinary_chat() {
        let mut fixture = Fixture::new();
        for _ in 0..65 {
            fixture
                .channel
                .operator_input("Continue ordinary work")
                .unwrap();
        }
        assert_eq!(fixture.channel.messages.len(), 64);
        let previous = fixture.channel.messages.clone();
        fixture.channel.invalidate();
        fixture
            .channel
            .operator_input("Continue after switching session")
            .unwrap();
        assert_eq!(fixture.channel.messages, previous);
        assert!(fixture.channel.flags.invalidated);
    }

    #[test]
    fn pending_ignores_stale_handoffs_without_writing_outcomes() {
        let mut fixture = Fixture::new();
        let workspace = fixture.workspace();
        let channel = &mut fixture.channel;
        let id = "a".repeat(64);
        let request = channel.directory.join(format!("handoff-request-{id}.json"));
        let outcome = channel.directory.join(format!("handoff-outcome-{id}.json"));
        fs::write(&request, b"{\"stale\":true}").unwrap();
        assert_eq!(
            channel
                .operation(&workspace, "pending", None, None)
                .unwrap(),
            json!([])
        );
        assert!(!outcome.exists());
        assert!(!channel
            .directory
            .join(format!("outcome-{id}.json"))
            .exists());

        fs::write(&outcome, b"{\"status\":\"unknown\"}").unwrap();
        assert_eq!(
            channel
                .operation(&workspace, "pending", None, None)
                .unwrap(),
            json!([])
        );
        assert_eq!(fs::read(&request).unwrap(), b"{\"stale\":true}");
        assert_eq!(fs::read(&outcome).unwrap(), b"{\"status\":\"unknown\"}");
    }

    #[test]
    fn revocation_marker_write_failure_does_not_restore_native_authority() {
        let mut fixture = Fixture::new();
        let workspace = fixture.workspace();
        fixture.channel.models_enabled = true;
        fs::create_dir(fixture.channel.directory.join("create-revoked.json")).unwrap();
        assert!(creation::revoke(&fixture.channel.directory, None).is_err());

        fixture.channel.invalidate();

        assert!(fixture.channel.is_invalidated());
        assert_eq!(
            fixture
                .channel
                .operation(&workspace, "pending", None, None)
                .unwrap(),
            json!([])
        );
        assert!(fixture
            .channel
            .operation(&workspace, "claim", Some("request"), None)
            .unwrap_err()
            .contains("no automatic replay"));
    }

    struct Fixture {
        root: tempfile::TempDir,
        a: PathBuf,
        b: PathBuf,
        c: PathBuf,
        channel: Channel,
    }
    #[test]
    fn auto_continue_requires_current_live_ungated_worker_in_an_eligible_lane() {
        let mut fixture = Fixture::new();
        let task = fixture.a.to_str().unwrap();
        let history = "/session/a.jsonl";
        let path = fixture.a.join("kanban.json");
        let mut active = kanban("Coding", "Running");
        active.hitl_gates = Some(KanbanHitlGates::default());
        let mut scheduler = worker("running", "rpc-1 cockpit:12", history);
        scheduler.task_path = Some(task.into());
        active.scheduler = Some(scheduler);
        let active = serde_json::to_value(active).unwrap();
        write_status(&fixture.a, "🟡 In progress");
        write(&path, &active).unwrap();
        assert!(fixture
            .channel
            .check_auto_continue(task, "rpc-1", history)
            .is_err());
        fixture.channel.worker_started();
        for (lane, substate) in [
            ("Coding", "Running"),
            ("QA", "Running"),
            ("Review/PR", "Delivering"),
            ("Review/PR", "PR open"),
        ] {
            let mut card = active.clone();
            card["currentLane"] = json!(lane);
            card["substate"] = json!(substate);
            write(&path, &card).unwrap();
            assert!(
                fixture
                    .channel
                    .check_auto_continue(task, "rpc-1", history)
                    .is_ok(),
                "{lane}/{substate}"
            );
        }
        for (pointer, value) in [
            ("/currentLane", json!("Done")),
            ("/currentLane", json!("Cancelled")),
            ("/currentLane", json!("Intake")),
            ("/substate", json!("Runner merge pending")),
            ("/scheduler/runState", json!("needs-operator")),
            ("/scheduler/runState", json!("blocked")),
            ("/scheduler/runState", json!("failed")),
            ("/scheduler/runState", json!("succeeded")),
            ("/scheduler/runState", json!("timeout")),
            ("/scheduler/runId", json!("new run")),
            ("/scheduler/taskPath", json!("/other")),
            ("/scheduler/piSession", json!("rpc-10 cockpit:12")),
            ("/scheduler/piSessionPath", json!("/other/session")),
            ("/scheduler/pauseRequested", json!(true)),
            ("/scheduler/stopRequested", json!(true)),
            ("/hitlGates/qaManualSmoke", json!(true)),
            ("/hitlGates/reviewPr", json!(true)),
            ("/hitlGates/deployRelease", json!(true)),
            ("/hitlGates", Value::Null),
        ] {
            let mut card = active.clone();
            *card.pointer_mut(pointer).unwrap() = value;
            write(&path, &card).unwrap();
            assert!(
                fixture
                    .channel
                    .check_auto_continue(task, "rpc-1", history)
                    .is_err(),
                "{pointer}"
            );
        }
        write(&path, &active).unwrap();
        assert!(fixture
            .channel
            .check_auto_continue(task, "another-rpc", history)
            .is_err());
        assert!(fixture
            .channel
            .check_auto_continue(task, "rpc-1", "/another-history")
            .is_err());
        write_status(&fixture.a, "🔴 Blocked");
        assert!(fixture
            .channel
            .check_auto_continue(task, "rpc-1", history)
            .is_err());
        write_status(&fixture.a, "🟡 In progress");
        fixture.channel.invalidate();
        assert!(fixture
            .channel
            .check_auto_continue(task, "rpc-1", history)
            .is_err());
    }

    fn worker(state: &str, session: &str, history: &str) -> KanbanScheduler {
        KanbanScheduler {
            run_id: Some("run-1".into()),
            run_state: Some(state.into()),
            pi_session: Some(session.into()),
            pi_session_path: Some(history.into()),
            ..Default::default()
        }
    }

    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let workspace = root.path().canonicalize().unwrap();
            let world = TaskWorld::new(&workspace);
            let a = world.task("E0005-test", "T0001-first", "🟡 Not started");
            let b = world.task("E0005-test", "T0002-second", "🟡 Not started");
            let c = world.task("E0006-other", "T0003-third", "🟡 Not started");
            let idle = kanban("Intake", "Ready");
            for task in [&b, &c] {
                write_kanban(task, &idle);
            }
            fs::create_dir(workspace.join("runtime")).unwrap();
            write(
                &workspace.join("runtime/task-start-protocol.json"),
                &json!({"taskStart":1}),
            )
            .unwrap();
            fs::create_dir(workspace.join(".test-bin")).unwrap();
            let verifier = workspace.join(".test-bin/pivan-harness");
            fs::write(&verifier, "#!/usr/bin/env python3\nimport json,sys,pathlib\nr=json.load(sys.stdin)\nif pathlib.Path(r['workspace'],'blocked').exists(): sys.exit(1)\nprint(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result={'digest':'a'*64},effects=[],error=None)))\n").unwrap();
            fs::set_permissions(verifier, fs::Permissions::from_mode(0o755)).unwrap();
            let mut active = kanban("Intake", "Ready");
            active.scheduler = Some(worker("preflight", "rpc-1", "/session/a.jsonl"));
            write_kanban(&a, &active);
            let channel = Channel::provision(
                &workspace.join("channels"),
                &workspace,
                "rpc-1",
                a.to_str(),
                Some("/session/a.jsonl"),
                &workspace.join("runtime"),
            )
            .unwrap()
            .unwrap();
            Self {
                root,
                a,
                b,
                c,
                channel,
            }
        }
        fn workspace(&self) -> PathBuf {
            self.root.path().canonicalize().unwrap()
        }
        fn request(&mut self, action: &str) -> String {
            self.channel.operator_input("Please start the second task while continuing here; this is ordinary natural language.").unwrap();
            let id = "a".repeat(64);
            let target = if action == "start" { &self.b } else { &self.a };
            let request = Request {
                task_start: 1,
                id: id.clone(),
                operator_message_id: self.channel.messages.last().unwrap().clone(),
                coordinator_grant_id: None,
                target: target.to_string_lossy().into_owned(),
                target_identity: crate::task_successor::directory_identity(target).unwrap(),
                action: action.into(),
                selection: None,
                no_subscribe: false,
                snapshot: if action == "approve-chain" {
                    crate::task_successor::chain_snapshot(
                        &self.workspace(),
                        target.to_str().unwrap(),
                    )
                    .unwrap()
                } else {
                    vec![]
                },
            };
            write(
                &self.channel.directory.join(format!("request-{id}.json")),
                &request,
            )
            .unwrap();
            id
        }
        fn declare(&self, predecessor: &Path, successor: &Path) {
            let mut value = read(&predecessor.join("kanban.json")).unwrap();
            value["successor"] = json!(successor
                .strip_prefix(self.workspace())
                .unwrap()
                .to_string_lossy());
            write(&predecessor.join("kanban.json"), &value).unwrap();
        }
        fn done(&self) {
            let mut value = read(&self.a.join("kanban.json")).unwrap();
            value["currentLane"] = json!("Done");
            value["substate"] = json!("Complete");
            value["scheduler"]["runState"] = json!("succeeded");
            write(&self.a.join("kanban.json"), &value).unwrap();
            write(
                &self.channel.directory.join("start-completion.json"),
                &self.channel.context,
            )
            .unwrap();
        }
        fn op(&mut self, operation: &str, id: &str) -> Value {
            self.channel
                .operation(&self.workspace(), operation, Some(id), None)
                .unwrap()
        }
    }

    #[test]
    fn selections_are_live_bound_tamper_checked_and_cannot_duplicate_a_message() {
        let mut f = Fixture::new();
        let id = f.request("start");
        let path = f.channel.directory.join(format!("request-{id}.json"));
        let mut raw = read(&path).unwrap();
        raw["selection"] =
            json!({"model":{"provider":"fixture","id":"family/model"},"thinkingLevel":"high"});
        write(&path, &raw).unwrap();
        assert_eq!(f.op("claim", &id)["selection"], raw["selection"]);
        assert_eq!(f.op("verify", &id)["selection"], raw["selection"]);
        let other = "c".repeat(64);
        raw["id"] = json!(other);
        raw["selection"]["thinkingLevel"] = json!("low");
        write(
            &f.channel.directory.join(format!("request-{other}.json")),
            &raw,
        )
        .unwrap();
        assert_eq!(f.op("claim", &other)["status"], "rejected");
        raw["id"] = json!(id);
        write(&path, &raw).unwrap();
        assert!(f
            .channel
            .operation(&f.workspace(), "verify", Some(&id), None)
            .is_err());
    }

    #[test]
    fn independent_live_attempts_keep_their_own_selections() {
        let mut f = Fixture::new();
        let first = f.request("start");
        let path = f.channel.directory.join(format!("request-{first}.json"));
        let mut first_request = read(&path).unwrap();
        first_request["selection"] = json!({"thinkingLevel":"high"});
        write(&path, &first_request).unwrap();
        assert_eq!(f.op("claim", &first)["status"], "claimed");
        f.channel
            .operator_input("Start the third task with a model")
            .unwrap();
        let second = "d".repeat(64);
        let mut second_request = first_request;
        second_request["id"] = json!(second);
        second_request["operatorMessageId"] = json!(f.channel.messages.last().unwrap());
        second_request["target"] = json!(f.c);
        second_request["targetIdentity"] =
            json!(crate::task_successor::directory_identity(&f.c).unwrap());
        second_request["selection"] = json!({"model":{"provider":"fixture","id":"other"}});
        write(
            &f.channel.directory.join(format!("request-{second}.json")),
            &second_request,
        )
        .unwrap();
        assert_eq!(
            f.op("claim", &second)["selection"],
            second_request["selection"]
        );
        assert_eq!(
            f.op("verify", &first)["selection"],
            json!({"thinkingLevel":"high"})
        );
        assert_eq!(
            f.op("verify", &second)["selection"],
            second_request["selection"]
        );
    }

    #[test]
    fn natural_language_origin_and_immutable_attempt_do_not_need_creator_receipts() {
        let mut f = Fixture::new();
        let id = f.request("start");
        let merge_request = f.channel.directory.join(format!("merge-request-{id}.json"));
        let merge_outcome = f.channel.directory.join(format!("merge-outcome-{id}.json"));
        let stray = br#"{"mergeControl":1,"action":"revoke"}"#;
        fs::write(&merge_request, stray).unwrap();
        assert_eq!(f.op("pending", &id).as_array().unwrap().len(), 1);
        assert_eq!(f.op("claim", &id)["status"], "claimed");
        assert_eq!(f.op("claim", &id)["status"], "already-consumed");
        assert_eq!(f.op("verify", &id)["status"], "claimed");
        write(&f.b.join("kanban.json"), &json!({"scheduler":{"runState":"preflight","piSession":"next","piSessionPath":"/session/b.jsonl"}})).unwrap();
        let outcome_path = f.channel.directory.join(format!("outcome-{id}.json"));
        f.channel
            .launch(
                &id,
                f.b.to_str().unwrap(),
                "next",
                "/session/b.jsonl",
                unexpected_history_resolver,
                |_| {
                    assert_eq!(read(&outcome_path).unwrap()["status"], "launching");
                    Ok(())
                },
            )
            .unwrap();
        assert!(f
            .channel
            .launch(
                &id,
                f.b.to_str().unwrap(),
                "next",
                "/session/b.jsonl",
                unexpected_history_resolver,
                |_| -> Result<(), String> { panic!("replay") }
            )
            .is_err());
        write(&f.b.join("kanban.json"), &json!({"scheduler":{"runState":"running","piSession":"next cockpit:2","piSessionPath":"/session/b.jsonl"}})).unwrap();
        let mut watched = Vec::new();
        let result = f
            .channel
            .operation_with_subscription(
                &f.workspace(),
                "finish",
                Some(&id),
                Some("started"),
                |tasks| {
                    watched.extend(tasks.iter().map(|task| (*task).to_owned()));
                    Ok(())
                },
            )
            .unwrap();
        assert_eq!(result["status"], "started");
        assert_eq!(watched, [f.b.to_str().unwrap()]);
        assert_eq!(fs::read(&merge_request).unwrap(), stray);
        assert!(!merge_outcome.exists());
    }
    #[test]
    fn incomplete_failed_task_traverses_real_ready_helper_and_native_launch_without_clearing_facts()
    {
        let mut f = Fixture::new();
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let output = std::process::Command::new("python3")
            .args(["-S", "-c", "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from task_ready_fixture import finalize; p=finalize(Path(sys.argv[2])); c=p/'checklist.md'; c.write_text(c.read_text().replace('🟡 Not started','🔴 Blocked')); i=p.parent/'INDEX.md'; i.write_text(i.read_text().replace('🟡 Not started','🔴 Blocked'))"])
            .arg(repo.join("tools/pivan-harness/tests/fixtures"))
            .arg(&f.b).output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        for name in ["AGENTS.md", "README.md"] {
            fs::write(f.workspace().join(name), "# Fixture\n").unwrap();
        }
        let executable = f.workspace().join(".test-bin/pivan-harness");
        fs::remove_file(&executable).unwrap();
        std::os::unix::fs::symlink(repo.join("tools/pivan-harness/cli.py"), &executable).unwrap();
        for name in ["plan.md", "trace.md", "tech-spec.md"] {
            fs::remove_file(f.b.join(name)).ok();
        }
        fs::write(
            f.b.join("checklist.md"),
            "## Status: 🔴 Blocked\nTechnical specification: required\n[repair](missing.md)\n",
        )
        .unwrap();
        fs::write(
            f.b.parent().unwrap().join("INDEX.md"),
            "stale generated summary",
        )
        .unwrap();
        write(&f.b.join("kanban.json"), &json!({"schemaVersion":2})).unwrap();
        let incompatible = fs::read(f.b.join("kanban.json")).unwrap();
        assert!(verify_target(&f.workspace(), f.b.to_str().unwrap())
            .unwrap_err()
            .contains("unsupported"));
        assert_eq!(fs::read(f.b.join("kanban.json")).unwrap(), incompatible);
        let adverse = json!({"schemaVersion":1,"scheduler":{"runState":"failed","attempt":9,"runId":"old","lastOutcome":"tests failed"},"guardrails":[{"status":"failed"}],"hitlGates":{"reviewPr":true},"repositories":[{"pullRequests":[{"state":"OPEN","ci":"failed"}]}]});
        write(&f.b.join("kanban.json"), &adverse).unwrap();
        let checklist = fs::read(f.b.join("checklist.md")).unwrap();
        let before = fs::read(f.b.join("kanban.json")).unwrap();
        let id = f.request("start");
        assert_eq!(f.op("claim", &id)["status"], "claimed");
        assert_eq!(f.op("verify", &id)["status"], "claimed");
        assert_eq!(fs::read(f.b.join("kanban.json")).unwrap(), before);
        let mut linked = adverse.clone();
        linked["scheduler"]["runState"] = json!("preflight");
        linked["scheduler"]["piSession"] = json!("repair");
        linked["scheduler"]["piSessionPath"] = json!("/session/repair.jsonl");
        write(&f.b.join("kanban.json"), &linked).unwrap();
        let mut child = f
            .channel
            .launch(
                &id,
                f.b.to_str().unwrap(),
                "repair",
                "/session/repair.jsonl",
                unexpected_history_resolver,
                |_| {
                    std::process::Command::new("/bin/echo")
                        .arg("authorized worker reached")
                        .stdout(std::process::Stdio::piped())
                        .spawn()
                        .map_err(|e| e.to_string())
                },
            )
            .unwrap();
        assert!(child.wait().unwrap().success());
        assert_eq!(read(&f.b.join("kanban.json")).unwrap(), linked);
        assert_eq!(fs::read(f.b.join("checklist.md")).unwrap(), checklist);
        assert_eq!(f.op("claim", &id)["status"], "already-consumed");
    }

    #[test]
    fn explicit_start_preserves_stop_pause_and_active_ownership_refusals() {
        for control in ["stopRequested", "pauseRequested"] {
            let mut f = Fixture::new();
            write(
                &f.b.join("kanban.json"),
                &json!({"scheduler":{"runState":"failed",control:true}}),
            )
            .unwrap();
            let before = fs::read(f.b.join("kanban.json")).unwrap();
            let id = f.request("start");
            assert_eq!(f.op("claim", &id)["status"], "rejected");
            assert_eq!(fs::read(f.b.join("kanban.json")).unwrap(), before);
        }
        let f = Fixture::new();
        for state in ["preflight", "running", "stopping", "handoff-writing"] {
            write(
                &f.b.join("kanban.json"),
                &json!({"scheduler":{"runState":state}}),
            )
            .unwrap();
            assert!(verify_target(&f.workspace(), f.b.to_str().unwrap())
                .unwrap_err()
                .contains("ownership"));
        }
    }

    #[test]
    fn stop_after_claim_prevents_launch_without_consuming_or_rewriting_observations() {
        let mut f = Fixture::new();
        let id = f.request("start");
        assert_eq!(f.op("claim", &id)["status"], "claimed");
        write(&f.b.join("kanban.json"), &json!({"scheduler":{"runState":"preflight","piSession":"next","piSessionPath":"/session/b.jsonl","pauseRequested":true}})).unwrap();
        let before = fs::read(f.b.join("kanban.json")).unwrap();
        assert!(f
            .channel
            .launch(
                &id,
                f.b.to_str().unwrap(),
                "next",
                "/session/b.jsonl",
                unexpected_history_resolver,
                |_| -> Result<(), String> { panic!("paused worker must not spawn") }
            )
            .unwrap_err()
            .contains("Stop/Pause"));
        assert_eq!(fs::read(f.b.join("kanban.json")).unwrap(), before);
    }

    #[test]
    fn generated_or_forged_input_and_replaced_targets_do_not_grant_authority() {
        for case in [
            "forged",
            "generated",
            "changed",
            "replaced",
            "blocked",
            "invalidated",
            "cancelled",
        ] {
            let mut f = Fixture::new();
            let id = f.request("start");
            let request_path = f.channel.directory.join(format!("request-{id}.json"));
            match case {
                "forged" => {
                    let mut value = read(&request_path).unwrap();
                    value["operatorMessageId"] = json!("f".repeat(64));
                    write(&request_path, &value).unwrap();
                }
                "generated" => f.channel.messages.clear(),
                "changed" => {
                    let mut value = read(&request_path).unwrap();
                    value["approved"] = json!(true);
                    write(&request_path, &value).unwrap();
                }
                "replaced" => {
                    fs::rename(&f.b, f.b.with_extension("old")).unwrap();
                    fs::create_dir(&f.b).unwrap();
                }
                "blocked" => fs::write(f.workspace().join("blocked"), "").unwrap(),
                "invalidated" => f.channel.invalidate(),
                "cancelled" => f.channel.settle(true).unwrap(),
                _ => unreachable!(),
            }
            let result = f
                .channel
                .operation(&f.workspace(), "claim", Some(&id), None);
            assert!(
                result.is_err() || result.unwrap()["status"] == "rejected",
                "{case}"
            );
        }
    }
    #[test]
    fn chain_approval_subscribes_once_unless_disabled() {
        for no_subscribe in [false, true] {
            let mut f = Fixture::new();
            f.declare(&f.a, &f.b);
            let id = f.request("approve-chain");
            let path = f.channel.directory.join(format!("request-{id}.json"));
            let mut request = read(&path).unwrap();
            request["noSubscribe"] = json!(no_subscribe);
            write(&path, &request).unwrap();
            let workspace = f.workspace();
            let mut watched = Vec::new();
            let result = f
                .channel
                .operation_with_subscription(&workspace, "claim", Some(&id), None, |tasks| {
                    watched.extend(tasks.iter().map(|task| (*task).to_owned()));
                    Ok(())
                })
                .unwrap();
            assert_eq!(result["status"], "applied");
            if no_subscribe {
                assert!(watched.is_empty());
            } else {
                assert_eq!(watched, [f.a.to_str().unwrap()]);
            }
            let result = f
                .channel
                .operation_with_subscription(&workspace, "claim", Some(&id), None, |_| {
                    panic!("duplicate subscription")
                })
                .unwrap();
            assert_eq!(result["status"], "already-consumed");
        }
    }

    #[test]
    fn snapshot_approval_registration_completion_settlement_and_revocation() {
        let mut f = Fixture::new();
        f.declare(&f.a, &f.b);
        f.declare(&f.b, &f.c);
        fs::write(
            f.b.join("checklist.md"),
            "## Status: 🟡 Not started\nBlocked by: E0005/T0001 — predecessor\n",
        )
        .unwrap();
        let id = f.request("approve-chain");
        assert_eq!(f.op("claim", &id)["status"], "applied");
        let ledger_path = f.workspace().join(".pivan/task-successors/ledger.json");
        let before = read(&ledger_path).unwrap();
        let snapshot =
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).unwrap();
        crate::task_successor::approve_chain(&f.workspace(), &snapshot).unwrap();
        assert_eq!(read(&ledger_path).unwrap(), before);
        f.channel.settle(false).unwrap();
        assert!(read(&ledger_path).unwrap()["runs"]
            .as_array()
            .unwrap()
            .is_empty());
        f.done();
        assert!(read(&ledger_path).unwrap()["runs"]
            .as_array()
            .unwrap()
            .is_empty());
        f.channel.settle(false).unwrap();
        let ledger = read(&ledger_path).unwrap();
        assert_eq!(ledger["runs"].as_array().unwrap().len(), 1);
        assert_eq!(
            ledger["runs"][0]["binding"]["successor"],
            f.b.to_str().unwrap()
        );
        f.channel.settle(false).unwrap();
        assert_eq!(read(&ledger_path).unwrap(), ledger);
        crate::task_successor::revoke(&f.workspace(), f.a.to_str().unwrap()).unwrap();
        assert_eq!(
            crate::task_successor::operation(&f.workspace(), "pending", None, None).unwrap(),
            json!([])
        );
        assert_eq!(read(&ledger_path).unwrap()["runs"][0]["status"], "rejected");
    }
    #[test]
    fn running_link_changes_need_new_snapshot_and_do_not_restart_worker() {
        let f = Fixture::new();
        f.declare(&f.a, &f.b);
        let original =
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).unwrap();
        crate::task_successor::approve_chain(&f.workspace(), &original).unwrap();
        write_status(&f.a, "🟡 In progress");
        let mut metadata = read(&f.a.join("kanban.json")).unwrap();
        metadata["scheduler"]["runState"] = json!("running");
        write(&f.a.join("kanban.json"), &metadata).unwrap();
        f.declare(&f.a, &f.c);
        assert!(crate::task_successor::approve_chain(&f.workspace(), &original).is_err());
        let replacement =
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).unwrap();
        crate::task_successor::approve_chain(&f.workspace(), &replacement).unwrap();
        assert_eq!(
            read(&f.a.join("kanban.json")).unwrap()["scheduler"],
            metadata["scheduler"]
        );
        f.done();
        crate::task_successor::complete_session(
            &f.workspace(),
            f.a.to_str().unwrap(),
            "run-1",
            "rpc-1",
            "/session/a.jsonl",
        )
        .unwrap();
        assert_eq!(
            read(&f.workspace().join(".pivan/task-successors/ledger.json")).unwrap()["runs"][0]
                ["binding"]["successor"],
            f.c.to_str().unwrap()
        );
    }
    #[test]
    fn cycles_missing_foreign_and_removed_declarations_never_launch() {
        let mut f = Fixture::new();
        f.declare(&f.a, &f.b);
        f.declare(&f.b, &f.a);
        assert!(
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).is_err()
        );
        write(&f.b.join("kanban.json"), &json!({})).unwrap();
        let snapshot =
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).unwrap();
        crate::task_successor::approve_chain(&f.workspace(), &snapshot).unwrap();
        let mut metadata = read(&f.a.join("kanban.json")).unwrap();
        metadata.as_object_mut().unwrap().remove("successor");
        write(&f.a.join("kanban.json"), &metadata).unwrap();
        f.done();
        assert!(f.channel.settle(false).is_err());
        assert!(canonical_target(&f.workspace(), "/foreign/epics/E0001-x/T0001-x").is_err());
        f.declare(&f.a, &f.b);
        fs::remove_dir_all(&f.b).unwrap();
        assert!(
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).is_err()
        );
    }
}
