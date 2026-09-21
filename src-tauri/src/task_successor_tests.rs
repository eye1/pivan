#[cfg(test)]
mod contract {
    use super::super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    struct Fixture {
        _root: tempfile::TempDir,
        workspace: PathBuf,
        a: String,
        b: String,
        channel: PathBuf,
        binding: Binding,
    }
    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let workspace = root.path().canonicalize().unwrap();
            let a = workspace.join("epics/E0005-test/T0001-first");
            let b = workspace.join("epics/E0005-test/T0002-second");
            for task in [&a, &b] {
                fs::create_dir_all(task).unwrap();
                fs::write(task.join("checklist.md"), "## Status: 🟡 Not started\n").unwrap();
            }
            configure(&workspace, a.to_str().unwrap(), Some(b.to_str().unwrap())).unwrap();
            let runtime = workspace.join("runtime");
            fs::create_dir(&runtime).unwrap();
            write(
                &runtime.join("task-successor-protocol.json"),
                &json!({"taskSuccessor":1}),
            )
            .unwrap();
            write(&a.join("kanban.json"), &json!({"scheduler":{"runId":"run-1","piSession":"rpc-1","piSessionPath":"/session/first.jsonl","runState":"preflight"}})).unwrap();
            let channel = provision(
                &workspace,
                a.to_str().unwrap(),
                "rpc-1",
                "/session/first.jsonl",
                &runtime,
            )
            .unwrap()
            .unwrap();
            let binding: Binding = read(&channel.join("context.json")).unwrap();
            fs::create_dir(workspace.join(".test-bin")).unwrap();
            let verifier = workspace.join(".test-bin/pivan-harness");
            fs::write(&verifier, "#!/usr/bin/env python3\nimport json,sys,pathlib\nr=json.load(sys.stdin)\nif pathlib.Path(r['workspace'],'blocked').exists(): sys.exit(1)\nprint(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result={'digest':'a'*64},effects=[],error=None)))\n").unwrap();
            fs::set_permissions(verifier, fs::Permissions::from_mode(0o755)).unwrap();
            Self {
                _root: root,
                workspace,
                a: a.to_string_lossy().into_owned(),
                b: b.to_string_lossy().into_owned(),
                channel,
                binding,
            }
        }
        fn complete(&self) {
            write(&self.channel.join("request.json"), &self.binding).unwrap();
            write(&self.channel.join("completion.json"), &self.binding).unwrap();
            write(&Path::new(&self.a).join("kanban.json"), &json!({"currentLane":"Done","substate":"Complete","scheduler":{"runId":"run-1","piSession":"rpc-1 cockpit:1","piSessionPath":"/session/first.jsonl","runState":"succeeded"}})).unwrap();
        }
        fn release(&self) {
            self.complete();
            settle(&self.channel, Some("rpc-1"), false).unwrap();
        }
        fn op(&self, op: &str) -> Value {
            operation(&self.workspace, op, Some(&self.binding.request_id), None).unwrap()
        }
    }
    #[test]
    fn display_readiness_is_canonical_read_only_and_preserves_errors() {
        let f = Fixture::new();
        let verifier = f.workspace.join(".test-bin/pivan-harness");
        fs::write(&verifier, "#!/usr/bin/env python3\nimport json,sys\nr=json.load(sys.stdin)\nassert r['operation']=='task.ready-inspect'\nprint(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result={'ready':True},effects=[],error=None)))\n").unwrap();
        let ledger = f.workspace.join(".pivan/task-successors/ledger.json");
        let before = fs::read(&ledger).unwrap();
        assert_eq!(
            operation(&f.workspace, "readiness", Some(&f.b), None).unwrap(),
            json!({"ready":true})
        );
        assert_eq!(before, fs::read(&ledger).unwrap());
        assert!(operation(
            &f.workspace,
            "readiness",
            Some("/foreign/epics/E0001-x/T0001-x"),
            None
        )
        .is_err());
        let alias = f.workspace.join("alias");
        symlink(&f.b, &alias).unwrap();
        assert!(operation(&f.workspace, "readiness", alias.to_str(), None).is_err());
        write(
            &Path::new(&f.b).join("kanban.json"),
            &json!({"scheduler":{"attempt":1}}),
        )
        .unwrap();
        assert!(operation(&f.workspace, "readiness", Some(&f.b), None).is_err());
        fs::remove_file(Path::new(&f.b).join("kanban.json")).unwrap();
        fs::write(&verifier, "#!/bin/sh\nexit 1\n").unwrap();
        assert!(operation(&f.workspace, "readiness", Some(&f.b), None).is_err());
        assert_eq!(before, fs::read(&ledger).unwrap());
        fs::remove_dir_all(f.workspace.join(".pivan")).unwrap();
        assert!(operation(&f.workspace, "readiness", Some(&f.b), None).is_err());
        assert!(!f.workspace.join(".pivan").exists());
    }

    #[test]
    fn shared_wire_contract_is_strict() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/task-successor-v1.json"
        ))
        .unwrap();
        let binding: Binding = serde_json::from_value(fixture["binding"].clone()).unwrap();
        assert_eq!(binding.schema_version, 1);
        assert_eq!(binding.request_id, fixture["request"]["id"]);
        let mut unknown = fixture["binding"].clone();
        unknown["extra"] = json!(true);
        assert!(serde_json::from_value::<Binding>(unknown).is_err());
    }
    #[test]
    fn registration_and_done_alone_never_release() {
        let f = Fixture::new();
        f.complete();
        assert_eq!(f.op("pending"), json!([]));
        fs::remove_file(f.channel.join("completion.json")).unwrap();
        settle(&f.channel, Some("rpc-1"), false).unwrap();
        assert_eq!(f.op("pending"), json!([]));
    }
    #[test]
    fn finalization_and_settlement_enable_once_with_durable_uncertainty() {
        let f = Fixture::new();
        f.release();
        assert_eq!(f.op("pending")[0]["taskPath"], f.b);
        assert_eq!(f.op("claim")["status"], "claimed");
        assert_eq!(f.op("claim")["status"], "already-consumed");
        assert_eq!(f.op("pending"), json!([]));
        // Re-read disk exactly as restart does: no memory-only consent or replay flags.
        assert_eq!(f.op("verify")["status"], "claimed");
        assert_eq!(f.op("begin")["status"], "claimed");
        operation(
            &f.workspace,
            "finish",
            Some(&f.binding.request_id),
            Some("uncertain"),
        )
        .unwrap();
        assert_eq!(f.op("pending"), json!([]));
        assert_eq!(f.op("claim")["status"], "already-consumed");
    }
    #[test]
    fn revoke_and_stop_fail_closed_even_after_claim() {
        let f = Fixture::new();
        f.release();
        f.op("pending");
        f.op("claim");
        configure(&f.workspace, &f.a, None).unwrap();
        assert_eq!(f.op("begin")["status"], "rejected");
        let f = Fixture::new();
        f.release();
        settle(&f.channel, None, true).unwrap();
        assert_eq!(f.op("pending"), json!([]));
    }
    #[test]
    fn partial_tail_wrong_run_and_replaced_task_are_not_completion() {
        for case in ["lock", "run", "replacement", "pause"] {
            let f = Fixture::new();
            f.complete();
            match case {
                "lock" => fs::write(Path::new(&f.a).join(".lock"), "owned").unwrap(),
                "replacement" => {
                    fs::rename(&f.b, format!("{}-old", f.b)).unwrap();
                    fs::create_dir(&f.b).unwrap();
                }
                _ => {
                    let path = Path::new(&f.a).join("kanban.json");
                    let mut metadata: Value = read(&path).unwrap();
                    metadata["scheduler"][if case == "run" {
                        "runId"
                    } else {
                        "pauseRequested"
                    }] = json!("changed");
                    write(&path, &metadata).unwrap();
                }
            }
            assert!(settle(&f.channel, Some("rpc-1"), false).is_err());
            assert_eq!(f.op("pending"), json!([]));
        }
    }
    #[test]
    fn consent_rejects_cycles_foreign_self_and_active_predecessors() {
        let f = Fixture::new();
        assert!(configure(&f.workspace, &f.b, Some(&f.a)).is_err());
        assert!(configure(&f.workspace, &f.a, Some(&f.a)).is_err());
        assert!(configure(&f.workspace, &f.a, Some("/foreign")).is_err());
        fs::write(Path::new(&f.a).join(".lock"), "owned").unwrap();
        assert!(configure(&f.workspace, &f.a, Some(&f.b)).is_err());
        assert!(configure(&f.workspace, &f.a, None).is_ok());
    }
    #[test]
    fn changed_readiness_rejects_before_dispatch_and_manual_start_shares_exclusion() {
        let f = Fixture::new();
        f.release();
        f.op("pending");
        fs::write(f.workspace.join("blocked"), "second blocker").unwrap();
        assert_eq!(f.op("claim")["status"], "rejected");
        let f = Fixture::new();
        f.release();
        f.op("pending");
        f.op("claim");
        let manual = crate::kanban_start::claim(&f.workspace, &f.b, None).unwrap();
        assert!(crate::kanban_start::claim(&f.workspace, &f.b, None).is_err());
        crate::kanban_start::claim(&f.workspace, &f.b, Some(&manual)).unwrap();
    }
    #[test]
    fn unsafe_records_and_foreign_rpc_cannot_release() {
        for case in ["symlink", "oversized", "foreign", "version"] {
            let f = Fixture::new();
            f.complete();
            match case {
                "symlink" => {
                    fs::remove_file(f.channel.join("completion.json")).unwrap();
                    symlink(
                        f.channel.join("context.json"),
                        f.channel.join("completion.json"),
                    )
                    .unwrap();
                }
                "oversized" => fs::write(
                    f.channel.join("completion.json"),
                    vec![b' '; 1024 * 1024 + 1],
                )
                .unwrap(),
                "version" => {
                    let mut binding = f.binding.clone();
                    binding.schema_version = 2;
                    write(&f.channel.join("completion.json"), &binding).unwrap();
                }
                _ => {}
            }
            assert!(settle(
                &f.channel,
                Some(if case == "foreign" { "other" } else { "rpc-1" }),
                false
            )
            .is_err());
        }
    }
    #[test]
    fn symlink_root_is_rejected_without_writing_outside_workspace() {
        let f = Fixture::new();
        fs::remove_dir_all(f.workspace.join(".pivan")).unwrap();
        let outside = tempfile::tempdir().unwrap();
        symlink(outside.path(), f.workspace.join(".pivan")).unwrap();
        assert!(configure(&f.workspace, &f.a, Some(&f.b)).is_err());
        assert!(!outside.path().join("task-successors").exists());
    }

    #[test]
    fn native_launch_commit_precedes_spawn_and_replay_never_spawns() {
        let f = Fixture::new();
        f.release();
        f.op("pending");
        f.op("claim");
        let path = Path::new(&f.b).join("kanban.json");
        write(&path, &json!({"scheduler":{"piSession":"next-rpc","piSessionPath":"/next.jsonl","runState":"preflight"}})).unwrap();
        let mut spawned = 0;
        launch(
            &f.workspace,
            &f.binding.request_id,
            &f.b,
            "next-rpc",
            "/next.jsonl",
            || {
                let ledger: Ledger =
                    read(&f.workspace.join(".pivan/task-successors/ledger.json")).unwrap();
                assert_eq!(ledger.runs[0].status, "launching");
                assert_eq!(
                    ledger.runs[0].attempt_session.as_deref(),
                    Some("/next.jsonl")
                );
                spawned += 1;
                Ok(())
            },
        )
        .unwrap();
        assert!(launch(
            &f.workspace,
            &f.binding.request_id,
            &f.b,
            "next-rpc",
            "/next.jsonl",
            || {
                spawned += 1;
                Ok(())
            }
        )
        .is_err());
        assert_eq!(spawned, 1);
        assert!(operation(
            &f.workspace,
            "finish",
            Some(&f.binding.request_id),
            Some("started")
        )
        .is_err());
        write(&path, &json!({"scheduler":{"piSession":"next-rpc cockpit:2","piSessionPath":"/next.jsonl","runState":"running"}})).unwrap();
        assert_eq!(
            operation(
                &f.workspace,
                "finish",
                Some(&f.binding.request_id),
                Some("started")
            )
            .unwrap()["status"],
            "started"
        );
    }

    #[test]
    fn last_boundary_revocation_readiness_and_identity_failure_do_not_spawn() {
        for failure in ["revoked", "blocked", "identity", "foreign-target", "spawn"] {
            let f = Fixture::new();
            f.release();
            f.op("pending");
            f.op("claim");
            write(&Path::new(&f.b).join("kanban.json"), &json!({"scheduler":{"piSession":"next-rpc","piSessionPath":"/next.jsonl","runState":"preflight"}})).unwrap();
            if failure == "revoked" {
                configure(&f.workspace, &f.a, None).unwrap();
            }
            if failure == "blocked" {
                fs::write(
                    f.workspace.join("blocked"),
                    "new blocker after frontend verify",
                )
                .unwrap();
            }
            let mut spawned = false;
            let result = launch(
                &f.workspace,
                &f.binding.request_id,
                if failure == "foreign-target" {
                    &f.a
                } else {
                    &f.b
                },
                if failure == "identity" {
                    "other"
                } else {
                    "next-rpc"
                },
                "/next.jsonl",
                || {
                    spawned = true;
                    Err::<(), _>("spawn failed".into())
                },
            );
            assert!(result.is_err());
            assert_eq!(spawned, failure == "spawn");
            if failure == "spawn" {
                assert_eq!(f.op("pending"), json!([]));
                assert_eq!(f.op("claim")["status"], "already-consumed");
            }
        }
    }

    #[test]
    fn failed_stopped_paused_or_historical_successors_are_not_automatic_starts() {
        for state in [
            "failed",
            "stopped",
            "paused",
            "cancelled",
            "running",
            "succeeded",
        ] {
            let f = Fixture::new();
            f.release();
            f.op("pending");
            write(
                &Path::new(&f.b).join("kanban.json"),
                &json!({"scheduler":{"runState":state,"attempt":1,"runId":"old-run"}}),
            )
            .unwrap();
            assert_eq!(f.op("claim")["status"], "rejected");
        }
        let f = Fixture::new();
        f.release();
        f.op("pending");
        write(
            &Path::new(&f.b).join("kanban.json"),
            &json!({"historicalExecutionEvidence":[{}]}),
        )
        .unwrap();
        assert_eq!(f.op("claim")["status"], "rejected");
    }

    #[test]
    fn resume_never_rearms_and_missing_capability_does_not_block_manual_resume() {
        let f = Fixture::new();
        assert!(provision(
            &f.workspace,
            &f.a,
            "rpc-1",
            "/session/first.jsonl",
            &f.workspace.join("missing-runtime")
        )
        .unwrap()
        .is_none());
        let path = Path::new(&f.a).join("kanban.json");
        write(&path, &json!({"scheduler":{"runId":"run-1","piSession":"rpc-1","piSessionPath":"/session/first.jsonl","runState":"stopped"}})).unwrap();
        assert!(provision(
            &f.workspace,
            &f.a,
            "resume-rpc",
            "/session/first.jsonl",
            &f.workspace.join("missing-runtime")
        )
        .unwrap()
        .is_none());
    }
}
