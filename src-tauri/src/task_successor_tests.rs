#[cfg(test)]
mod contract {
    use super::super::*;
    use crate::test_support::task_world::{kanban, write_kanban, TaskWorld};
    use pivan_domain::task::metadata::KanbanScheduler;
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
            let world = TaskWorld::new(&workspace);
            let a = world.task("E0005-test", "T0001-first", "🟡 Not started");
            let b = world.task("E0005-test", "T0002-second", "🟡 Not started");
            transaction(&workspace, |root, ledger| {
                ledger.edges.push(Edge {
                    predecessor: a.to_string_lossy().into_owned(),
                    successor: b.to_string_lossy().into_owned(),
                    revision: identity(root)?,
                    predecessor_identity: directory_identity(&a)?,
                    successor_identity: directory_identity(&b)?,
                    enabled: true,
                    declared: false,
                });
                Ok(())
            })
            .unwrap();
            let runtime = workspace.join("runtime");
            fs::create_dir(&runtime).unwrap();
            write(
                &runtime.join("task-successor-protocol.json"),
                &json!({"taskSuccessor":1}),
            )
            .unwrap();
            let mut card = kanban("Intake", "Ready");
            card.scheduler = Some(predecessor_worker("preflight", "rpc-1"));
            write_kanban(&a, &card);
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
            let mut card = kanban("Done", "Complete");
            card.scheduler = Some(predecessor_worker("succeeded", "rpc-1 cockpit:1"));
            write_kanban(Path::new(&self.a), &card);
        }
        fn release(&self) {
            self.complete();
            settle(&self.channel, Some("rpc-1"), false).unwrap();
        }
        fn op(&self, op: &str) -> Value {
            operation(&self.workspace, op, Some(&self.binding.request_id), None).unwrap()
        }
    }
    fn predecessor_worker(state: &str, session: &str) -> KanbanScheduler {
        KanbanScheduler {
            run_id: Some("run-1".into()),
            run_state: Some(state.into()),
            pi_session: Some(session.into()),
            pi_session_path: Some("/session/first.jsonl".into()),
            ..Default::default()
        }
    }

    #[test]
    fn metadata_and_binding_actual_read_bounds_are_distinct() {
        let f = Fixture::new();
        let path = f.workspace.join("record.json");
        for limit in [BINDING_LIMIT, TASK_METADATA_LIMIT] {
            let mut payload = "{\"text\":\"é\"}".as_bytes().to_vec();
            payload.resize(usize::try_from(limit).unwrap(), b' ');
            fs::write(&path, &payload).unwrap();
            assert_eq!(bytes_limited(&path, limit).unwrap(), payload);
            payload.push(b' ');
            fs::write(&path, &payload).unwrap();
            assert!(bytes_limited(&path, limit)
                .unwrap_err()
                .contains(&limit.to_string()));
            payload.extend_from_slice(b"more unread bytes");
            let mut reader = std::io::Cursor::new(payload);
            assert!(bounded_bytes(&mut reader, limit)
                .unwrap_err()
                .contains(&limit.to_string()));
            assert_eq!(reader.position(), limit + 1);
        }
        let mut binding = serde_json::to_vec(&f.binding).unwrap();
        binding.resize(usize::try_from(BINDING_LIMIT).unwrap(), b' ');
        fs::write(&path, &binding).unwrap();
        assert!(read_binding(&path).unwrap() == f.binding);
        binding.push(b' ');
        fs::write(&path, &binding).unwrap();
        assert!(read_binding(&path).is_err());
        assert!(bytes(&path).is_ok());
        let alias = f.workspace.join("alias.json");
        symlink(&path, &alias).unwrap();
        assert!(bytes(&alias).is_err());
        assert!(bytes(&f.workspace).is_err());
        fs::write(&path, b"{broken}").unwrap();
        assert!(read::<Value>(&path).is_err());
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
    fn attributed_completion_preserves_worker_facts_and_waits_for_real_settlement() {
        for worker in ["running", "failed", "succeeded"] {
            for cancelled in [false, true] {
                let f = Fixture::new();
                f.complete();
                let path = Path::new(&f.a).join("kanban.json");
                let mut metadata: Value = read(&path).unwrap();
                metadata["scheduler"]["runState"] = json!(worker);
                metadata["transitions"] = json!((0..150)
                    .map(|index| json!({"at":"2026-10-09T12:00:00Z", "fromLane":"Coding", "toLane":"QA", "reason":format!("Synthetic retained observation {index}: failure facts survive, acknowledgment alone cannot settle workers.")}))
                    .collect::<Vec<_>>());
                write(&path, &metadata).unwrap();
                assert!(fs::metadata(&path).unwrap().len() > 16384);
                let before = fs::read(&path).unwrap();
                assert_eq!(f.op("pending"), json!([]));
                settle(&f.channel, Some("rpc-1"), cancelled).unwrap();
                if cancelled {
                    assert_eq!(f.op("pending"), json!([]));
                } else {
                    assert_eq!(f.op("pending")[0]["taskPath"], f.b);
                }
                assert_eq!(fs::read(&path).unwrap(), before);
            }
        }
    }

    #[test]
    fn completion_does_not_restore_revoked_follow_on_authority() {
        let f = Fixture::new();
        f.complete();
        revoke(&f.workspace, &f.a).unwrap();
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
        revoke(&f.workspace, &f.a).unwrap();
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
    fn revocation_preserves_history_and_other_edges_even_for_owned_predecessors() {
        let f = Fixture::new();
        let ledger_path = f.workspace.join(".pivan/task-successors/ledger.json");
        transaction(&f.workspace, |_, ledger| {
            let mut other = ledger.edges[0].clone();
            other.predecessor = f.b.clone();
            ledger.edges.push(other);
            Ok(())
        })
        .unwrap();
        let before: Value = read(&ledger_path).unwrap();
        fs::write(Path::new(&f.a).join(".lock"), "owned").unwrap();
        assert!(revoke(&f.workspace, "/foreign").is_err());
        assert_eq!(revoke(&f.workspace, &f.a).unwrap()["status"], "revoked");
        let after: Value = read(&ledger_path).unwrap();
        let mut expected = before;
        expected["edges"][0]["enabled"] = json!(false);
        assert_eq!(after, expected);
        assert_eq!(revoke(&f.workspace, &f.a).unwrap()["status"], "revoked");
        assert_eq!(read::<Value>(&ledger_path).unwrap(), after);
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
        assert!(revoke(&f.workspace, &f.a).is_err());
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
                revoke(&f.workspace, &f.a).unwrap();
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

    fn hold_ledger(workspace: &Path) -> fs::File {
        let lock = fs::OpenOptions::new()
            .write(true)
            .open(workspace.join(".pivan/task-successors/owner.lock"))
            .unwrap();
        assert!(matches!(
            exclusive(&lock, Resource::SuccessorLedger, Duration::ZERO).unwrap(),
            Admission::Held(())
        ));
        lock
    }

    #[test]
    fn background_reconciliation_skips_a_busy_ledger_without_consuming_requests() {
        let f = Fixture::new();
        f.release();
        let holder = hold_ledger(&f.workspace);
        let started = std::time::Instant::now();
        assert_eq!(f.op("pending"), json!([]));
        assert_eq!(f.op("claim")["status"], "busy");
        assert!(started.elapsed() < Duration::from_secs(1));
        drop(holder);
        assert_eq!(f.op("pending").as_array().unwrap().len(), 1);
        assert_eq!(f.op("claim")["status"], "claimed");
    }

    #[test]
    fn operator_revoke_refuses_after_the_command_budget_without_effect() {
        let f = Fixture::new();
        let holder = hold_ledger(&f.workspace);
        let started = std::time::Instant::now();
        let refusal = revoke(&f.workspace, &f.a).unwrap_err();
        assert!(refusal.contains("no change was made"), "{refusal}");
        assert!(started.elapsed() >= COMMAND_WAIT);
        assert!(started.elapsed() < COMMAND_WAIT + Duration::from_secs(2));
        drop(holder);
        let ledger: Ledger = read(&f.workspace.join(".pivan/task-successors/ledger.json")).unwrap();
        assert!(ledger.edges.iter().all(|edge| edge.enabled));
    }

    #[test]
    fn settlement_waits_for_a_brief_holder_instead_of_dropping_cancellation() {
        let f = Fixture::new();
        f.release();
        let holder = hold_ledger(&f.workspace);
        std::thread::scope(|scope| {
            let release = scope.spawn(move || {
                std::thread::sleep(Duration::from_millis(150));
                drop(holder);
            });
            settle(&f.channel, None, true).unwrap();
            release.join().unwrap();
        });
        let ledger: Ledger = read(&f.workspace.join(".pivan/task-successors/ledger.json")).unwrap();
        assert_eq!(ledger.runs[0].status, "rejected");
    }

    #[test]
    fn revoke_and_launch_serialize_in_either_order() {
        for revoke_first in [true, false] {
            let f = Fixture::new();
            f.release();
            f.op("pending");
            f.op("claim");
            write(&Path::new(&f.b).join("kanban.json"), &json!({"scheduler":{"piSession":"next-rpc","piSessionPath":"/next.jsonl","runState":"preflight"}})).unwrap();
            let spawned = std::sync::atomic::AtomicBool::new(false);
            let in_spawn = std::sync::Barrier::new(2);
            std::thread::scope(|scope| {
                if revoke_first {
                    revoke(&f.workspace, &f.a).unwrap();
                    let result = launch(
                        &f.workspace,
                        &f.binding.request_id,
                        &f.b,
                        "next-rpc",
                        "/next.jsonl",
                        || {
                            spawned.store(true, std::sync::atomic::Ordering::SeqCst);
                            Ok(())
                        },
                    );
                    assert!(result.is_err());
                } else {
                    let launcher = scope.spawn(|| {
                        launch(
                            &f.workspace,
                            &f.binding.request_id,
                            &f.b,
                            "next-rpc",
                            "/next.jsonl",
                            || {
                                in_spawn.wait();
                                std::thread::sleep(Duration::from_millis(100));
                                spawned.store(true, std::sync::atomic::Ordering::SeqCst);
                                Ok(())
                            },
                        )
                    });
                    in_spawn.wait();
                    revoke(&f.workspace, &f.a).unwrap();
                    assert!(spawned.load(std::sync::atomic::Ordering::SeqCst));
                    launcher.join().unwrap().unwrap();
                }
            });
            assert_eq!(spawned.into_inner(), !revoke_first);
            let ledger: Ledger =
                read(&f.workspace.join(".pivan/task-successors/ledger.json")).unwrap();
            assert!(ledger.edges.iter().all(|edge| !edge.enabled));
            assert_eq!(
                ledger.runs[0].status,
                if revoke_first { "claimed" } else { "launching" }
            );
        }
    }

    #[test]
    fn task_function_rejects_non_ascii_and_malformed_paths_without_panic() {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let bad = workspace.join("epics/E123é-x/T0001-task");
        fs::create_dir_all(&bad).unwrap();
        assert!(
            task(&workspace, bad.to_str().unwrap()).is_err(),
            "non-ASCII epic ID must reject"
        );
        let no_id = workspace.join("epics/epic-name/T0001-task");
        fs::create_dir_all(&no_id).unwrap();
        assert!(
            task(&workspace, no_id.to_str().unwrap()).is_err(),
            "epic without numeric ID must reject"
        );
        let valid = workspace.join("epics/E0001-valid/T0001-task");
        fs::create_dir_all(&valid).unwrap();
        let result = task(&workspace, valid.to_str().unwrap());
        assert!(result.is_ok(), "valid path must be accepted: {result:?}");
    }

    #[test]
    fn concurrent_provisioning_records_one_run_per_predecessor_run() {
        let f = Fixture::new();
        let runtime = f.workspace.join("runtime");
        let barrier = std::sync::Barrier::new(6);
        let results: Vec<_> = std::thread::scope(|scope| {
            (0..6)
                .map(|_| {
                    scope.spawn(|| {
                        barrier.wait();
                        provision(
                            &f.workspace,
                            &f.a,
                            "rpc-1",
                            "/session/first.jsonl",
                            &runtime,
                        )
                    })
                })
                .collect::<Vec<_>>()
                .into_iter()
                .map(|handle| handle.join().unwrap())
                .collect()
        });
        assert!(results.iter().all(|result| matches!(result, Ok(None))));
        let ledger: Ledger = read(&f.workspace.join(".pivan/task-successors/ledger.json")).unwrap();
        assert_eq!(ledger.runs.len(), 1);
    }
}
