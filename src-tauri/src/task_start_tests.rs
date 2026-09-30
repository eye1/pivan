#[cfg(test)]
mod contract {
    use super::super::*;
    use std::os::unix::fs::PermissionsExt;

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
        assert!(fixture.channel.invalidated);
    }

    struct Fixture {
        root: tempfile::TempDir,
        a: PathBuf,
        b: PathBuf,
        c: PathBuf,
        channel: Channel,
    }
    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let workspace = root.path().canonicalize().unwrap();
            let a = workspace.join("epics/E0005-test/T0001-first");
            let b = workspace.join("epics/E0005-test/T0002-second");
            let c = workspace.join("epics/E0006-other/T0003-third");
            for path in [&a, &b, &c] {
                fs::create_dir_all(path).unwrap();
                fs::write(path.join("checklist.md"), "## Status: 🟡 Not started\n").unwrap();
                write(&path.join("kanban.json"), &json!({"scheduler":null})).unwrap();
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
            write(&a.join("kanban.json"), &json!({"schemaVersion":1,"scheduler":{"runId":"run-1","piSession":"rpc-1","piSessionPath":"/session/a.jsonl","runState":"preflight"}})).unwrap();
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
                target: target.to_string_lossy().into_owned(),
                target_identity: crate::task_successor::directory_identity(target).unwrap(),
                action: action.into(),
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
            self.done_with_schema(json!(1));
        }
        fn done_with_schema(&self, schema_version: Value) {
            let mut value = read(&self.a.join("kanban.json")).unwrap();
            value["schemaVersion"] = schema_version;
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
    fn natural_language_origin_and_immutable_attempt_do_not_need_creator_receipts() {
        let mut f = Fixture::new();
        let id = f.request("start");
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
                || {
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
                || -> Result<(), String> { panic!("replay") }
            )
            .is_err());
        write(&f.b.join("kanban.json"), &json!({"scheduler":{"runState":"running","piSession":"next cockpit:2","piSessionPath":"/session/b.jsonl"}})).unwrap();
        assert_eq!(
            f.channel
                .operation(&f.workspace(), "finish", Some(&id), Some("started"))
                .unwrap()["status"],
            "started"
        );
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
    fn snapshot_approval_registration_completion_settlement_and_revocation() {
        let mut f = Fixture::new();
        f.declare(&f.a, &f.b);
        f.declare(&f.b, &f.c);
        // Blocked downstream declarations can be approved, never bypass readiness at launch.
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
        fs::write(f.a.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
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
    fn completion_without_edge_accepts_schema_v2() {
        let mut f = Fixture::new();
        f.done_with_schema(json!(2));
        f.channel.settle(false).unwrap();
        assert!(!f.channel.completion_enabled);
    }

    #[test]
    fn completion_without_edge_checks_identity_schema_stop_and_release() {
        for case in [
            "unsupported-schema",
            "run",
            "session",
            "stop",
            "pause",
            "lock",
            "directory",
            "binding",
        ] {
            let mut f = Fixture::new();
            f.done();
            let path = f.a.join("kanban.json");
            let mut metadata = read_metadata(&path).unwrap();
            match case {
                "unsupported-schema" => metadata["schemaVersion"] = json!(3),
                "run" => metadata["scheduler"]["runId"] = json!("foreign"),
                "session" => metadata["scheduler"]["piSessionPath"] = json!("foreign"),
                "stop" => metadata["scheduler"]["stopRequested"] = json!(true),
                "pause" => metadata["scheduler"]["pauseRequested"] = json!(true),
                "lock" => fs::write(f.a.join(".lock"), "owned").unwrap(),
                "directory" => {
                    fs::rename(&f.a, f.a.with_extension("old")).unwrap();
                    fs::create_dir(&f.a).unwrap();
                }
                "binding" => write(
                    &f.channel.directory.join("start-completion.json"),
                    &json!({}),
                )
                .unwrap(),
                _ => unreachable!(),
            }
            write(&path, &metadata).unwrap();
            let before = fs::read(&path).unwrap();
            assert!(f.channel.settle(false).is_err(), "{case}");
            assert_eq!(fs::read(&path).unwrap(), before);
            assert!(f.channel.completion_enabled);
            assert!(!f
                .workspace()
                .join(".pivan/task-successors/ledger.json")
                .exists());
        }
    }

    #[test]
    fn large_completion_metadata_and_replay_preserve_single_consumption() {
        let mut f = Fixture::new();
        f.declare(&f.a, &f.b);
        let snapshot =
            crate::task_successor::chain_snapshot(&f.workspace(), f.a.to_str().unwrap()).unwrap();
        crate::task_successor::approve_chain(&f.workspace(), &snapshot).unwrap();
        f.done();
        let path = f.a.join("kanban.json");
        let mut metadata = read_metadata(&path).unwrap();
        metadata["transitions"] = json!((0..1000).map(|i| json!({"at":"2026-09-29T12:00:00Z", "fromLane":"Coding", "toLane":"QA", "reason":format!("Retained checkpoint {i}: résumé/工程"), "evidence":"Local native checks passed; remote CI registered", "nextAction":"Inspect acknowledgment"})).collect::<Vec<_>>());
        crate::task_successor::write_record(
            &path,
            &metadata,
            crate::task_successor::METADATA_LIMIT,
            "task metadata",
        )
        .unwrap();
        assert!(fs::metadata(&path).unwrap().len() > 16384);
        f.channel.settle(false).unwrap();
        assert!(!f.channel.completion_enabled);
        let ledger_path = f.workspace().join(".pivan/task-successors/ledger.json");
        let before = fs::read(&ledger_path).unwrap();
        assert_eq!(
            read_metadata(&ledger_path).unwrap()["runs"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        f.channel.settle(false).unwrap();
        assert_eq!(fs::read(&ledger_path).unwrap(), before);
    }

    #[test]
    fn completion_invalidation_is_retained_but_never_restores_authority() {
        for cancelled in [true, false] {
            let mut f = Fixture::new();
            f.done();
            if cancelled {
                f.channel.settle(true).unwrap();
            } else {
                f.channel.invalidate();
            }
            assert!(f
                .channel
                .directory
                .join("completion-invalidated.json")
                .exists());
            f.channel.settle(false).unwrap();
            assert!(!f
                .workspace()
                .join(".pivan/task-successors/ledger.json")
                .exists());
        }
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
