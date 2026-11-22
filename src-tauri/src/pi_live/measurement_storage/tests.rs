use super::*;

#[test]
fn generations_increase_and_remain_unique_across_threads() {
    let before = generation();
    let handles: Vec<_> = (0..8)
        .map(|_| {
            std::thread::spawn(|| {
                let values: Vec<_> = (0..1000).map(|_| generation()).collect();
                assert!(values.windows(2).all(|pair| pair[0] < pair[1]));
                values
            })
        })
        .collect();
    let mut values: Vec<_> = handles
        .into_iter()
        .flat_map(|handle| handle.join().unwrap())
        .collect();
    let after = generation();
    assert!(values.iter().all(|value| before < *value && *value < after));
    values.sort_unstable();
    values.dedup();
    assert_eq!(values.len(), 8000);
}

fn session(root: &Path, name: &str) -> (PathBuf, Identity) {
    let path = root.join(format!("{name}.jsonl"));
    fs::write(
        &path,
        format!(
            "{}\n",
            serde_json::json!({"type":"session", "id":name, "cwd":root})
        ),
    )
    .unwrap();
    let identity = Identity::read(&path, root).unwrap();
    (path, identity)
}
#[test]
fn atomic_versioned_bounded_numeric_snapshot_and_identity_isolation() {
    let temp = tempfile::tempdir().unwrap();
    let (path, identity) = session(temp.path(), "a");
    let (_, other) = session(temp.path(), "b");
    let bytes = fs::read(&path).unwrap();
    let root = temp.path().join("metadata");
    let mut statistics = pivan_domain::pi_live::call_statistics::Statistics::default();
    statistics.start();
    save(&root, &identity, 1, statistics.saved()).unwrap();
    assert_eq!(load(&root, &identity).unwrap().unwrap().summary.calls, 1);
    assert!(load(&root, &other).unwrap().is_none());
    assert_eq!(fs::read(&path).unwrap(), bytes);
    let file = root.join(identity.text_filename());
    let mut envelope: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    envelope["schemaVersion"] = serde_json::json!(99);
    fs::write(&file, serde_json::to_vec(&envelope).unwrap()).unwrap();
    assert!(load(&root, &identity).is_err());
    fs::write(&file, vec![b' '; MAX_BYTES as usize + 1]).unwrap();
    assert!(load(&root, &identity).is_err());
    fs::remove_file(&path).unwrap();
    assert!(save(&root, &identity, 2, statistics.saved()).is_err());
}
fn wait_for(
    receiver: &std::sync::mpsc::Receiver<Snapshot>,
    predicate: impl Fn(&Snapshot) -> bool,
) -> Snapshot {
    let deadline = Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let snapshot = receiver
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .expect("worker evidence within deadline");
        if predicate(&snapshot) {
            return snapshot;
        }
    }
}

#[test]
fn existing_state_refresh_republishes_restored_answer_facts_without_recount_or_io() {
    use pivan_domain::pi_live::call_statistics::{Answer, Key, Outcome, Record, Statistics};
    let temp = tempfile::tempdir().unwrap();
    let (path, identity) = session(temp.path(), "answer");
    let root = temp.path().join("metadata");
    let mut old = Statistics::default();
    old.start();
    old.finish(Record {
        key: Key {
            generation: 1,
            attempt: 1,
        },
        outcome: Outcome::Completed,
        duration_ms: Some(9000),
        first_ms: Some(6000),
        output_tokens: Some(999.0),
        answer: Some(Answer {
            first_ms: Some(6000),
            output_ms: 3000,
            output_tokens: Some(60.0),
        }),
        text: Some(pivan_domain::pi_live::call_statistics::TextOutput {
            output_ms: 4000,
            output_tokens: Some(20.0),
        }),
    });
    save(&root, &identity, 1, old.saved()).unwrap();
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut runtime = StoredMeasurements::new(
        Some(root.clone()),
        Some(temp.path().to_owned()),
        Instant::now(),
        move |s| {
            let _ = sender.send(s);
        },
    );
    let state = serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}});
    runtime.observe(&state);
    let early = wait_for(&receiver, |s| s.call_statistics.restored);
    let bytes = fs::read(root.join(identity.text_filename())).unwrap();
    runtime.observe(&state);
    let current = wait_for(&receiver, |s| s.sequence > early.sequence);
    assert_eq!(
        current.call_statistics.summary,
        early.call_statistics.summary
    );
    assert_eq!(current.call_statistics.summary.answer.first_ms_sum, 6000.0);
    assert_eq!(
        current.call_statistics.summary.answer.output_tokens_sum,
        60.0
    );
    assert_eq!(current.call_statistics.summary.answer.output_ms_sum, 3000.0);
    assert_eq!(current.call_statistics.summary.text.output_tokens_sum, 20.0);
    assert_eq!(current.call_statistics.summary.text.output_ms_sum, 4000.0);
    // Restored text-v3 facts never become new-basis runtime output.
    assert_eq!(current.model_output.finalized_tokens, 0);
    assert_eq!(current.model_output.active_tokens, 0);
    assert_eq!(current.model_output.finalized_attempts, 0);
    assert_eq!(
        fs::read(root.join(identity.text_filename())).unwrap(),
        bytes
    );
}

#[test]
fn asynchronous_restore_reconciles_new_calls_and_switches_without_inheritance() {
    let temp = tempfile::tempdir().unwrap();
    let (a, identity) = session(temp.path(), "a");
    let (b, _) = session(temp.path(), "b");
    let root = temp.path().join("metadata");
    let mut old = pivan_domain::pi_live::call_statistics::Statistics::default();
    old.start();
    save(&root, &identity, 1, old.saved()).unwrap();
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut runtime = StoredMeasurements::new(
        Some(root.clone()),
        Some(temp.path().to_owned()),
        Instant::now(),
        move |s| {
            let _ = sender.send(s);
        },
    );
    let state = |path: &Path| serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}});
    runtime.observe(&state(&a));
    runtime.observe(&serde_json::json!({"type":"turn_start"}));
    let snapshot = wait_for(&receiver, |s| {
        s.call_statistics.summary.calls == 2 && s.call_statistics.persistence == Persistence::Saved
    });
    assert_eq!(snapshot.call_statistics.summary.incomplete, 1);
    assert_eq!(snapshot.call_statistics.summary.pending, 1);
    assert!(snapshot.call_statistics.restored);
    runtime.observe(&serde_json::json!({"type":"agent_settled"}));
    runtime
        .observe(&serde_json::json!({"type":"response","command":"switch_session","success":true}));
    runtime.observe(&state(&b));
    let snapshot = wait_for(&receiver, |s| {
        s.call_statistics.summary.calls == 0 && s.call_statistics.persistence == Persistence::Saved
    });
    assert!(!snapshot.call_statistics.restored);
    // Departing dirty A was serialized before B restore; reopen A must retain its terminal facts.
    runtime
        .observe(&serde_json::json!({"type":"response","command":"resume_session","success":true}));
    runtime.observe(&state(&a));
    let snapshot = wait_for(&receiver, |s| {
        s.call_statistics.summary.calls == 2 && s.call_statistics.persistence == Persistence::Saved
    });
    assert_eq!(snapshot.call_statistics.summary.pending, 0);
    assert_eq!(snapshot.call_statistics.summary.incomplete, 2);
    assert!(snapshot.call_statistics.summary.valid());
    drop(runtime);
    wait_for(&receiver, |s| {
        s.call_statistics.persistence == Persistence::Saved
    });
}

#[test]
fn stale_restore_result_cannot_mutate_new_session_and_fresh_calls_merge_once() {
    let temp = tempfile::tempdir().unwrap();
    let (_, identity) = session(temp.path(), "a");
    let mut old = pivan_domain::pi_live::call_statistics::Statistics::default();
    old.start();
    let mut state = State {
        receipt: ReceiptMeasurements::new(50),
        epoch: 2,
        association: None,
        identity: None,
        restore_pending: false,
        dirty: false,
        stopping: false,
        departing: None,
    };
    state
        .receipt
        .observe(&serde_json::json!({"type":"turn_start"}), 0);
    assert!(!apply_restore(
        &mut state,
        1,
        Ok((identity.clone(), Some(old.saved())))
    ));
    assert_eq!(state.receipt.measurements.statistics.summary.calls, 1);
    assert!(state.identity.is_none());
    state.receipt.observe(&serde_json::json!({"type":"message_update","message":{"id":"fresh"},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":0}}), 1);
    state.receipt.observe(&serde_json::json!({"type":"message_update","message":{"id":"fresh"},"assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"{\"command\":\"fixture\"}"}}), 2);
    let tokens = state
        .receipt
        .measurements
        .current_snapshot(2)
        .model_output
        .active_tokens;
    assert!(tokens > 0);
    assert!(apply_restore(
        &mut state,
        2,
        Ok((identity, Some(old.saved())))
    ));
    assert_eq!(state.receipt.measurements.statistics.summary.calls, 2);
    assert_eq!(state.receipt.measurements.statistics.summary.pending, 1);
    assert_eq!(state.receipt.measurements.statistics.summary.incomplete, 1);
    assert_eq!(
        state
            .receipt
            .measurements
            .current_snapshot(3)
            .model_output
            .active_tokens,
        tokens
    );
    assert_eq!(
        state
            .receipt
            .measurements
            .current_snapshot(3)
            .model_output
            .finalized_tokens,
        0
    );
    assert!(state.receipt.measurements.restored);
}

#[test]
fn streamed_chunks_do_not_queue_numeric_io_or_update_scalar_revision() {
    let temp = tempfile::tempdir().unwrap();
    let (path, _) = session(temp.path(), "a");
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut runtime = StoredMeasurements::new(
        Some(temp.path().join("metadata")),
        Some(temp.path().to_owned()),
        Instant::now(),
        move |s| {
            let _ = sender.send(s);
        },
    );
    runtime.observe(&serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}}));
    wait_for(&receiver, |s| {
        s.call_statistics.persistence == Persistence::Saved
    });
    runtime.observe(&serde_json::json!({"type":"turn_start"}));
    wait_for(&receiver, |s| {
        s.call_statistics.summary.pending == 1
            && s.call_statistics.persistence == Persistence::Saved
    });
    let revision = runtime
        .shared
        .state
        .lock()
        .unwrap()
        .receipt
        .measurements
        .statistics
        .revision;
    for _ in 0..1000 {
        runtime.observe(&serde_json::json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"x"}}));
    }
    let state = runtime.shared.state.lock().unwrap();
    assert!(!state.dirty);
    assert!(state.departing.is_none());
    assert!(!state.restore_pending);
    assert_eq!(state.receipt.measurements.statistics.revision, revision);
    drop(state);
    drop(runtime);
}

#[test]
fn legacy_bytes_and_evicted_scalars_survive_prospective_text_save() {
    use pivan_domain::pi_live::call_statistics::{
        Answer, Key, Outcome, Record, Statistics, TextOutput,
    };
    for version in [1, 2] {
        let temp = tempfile::tempdir().unwrap();
        let (_, identity) = session(temp.path(), "legacy");
        let root = temp.path().join("metadata");
        fs::create_dir(&root).unwrap();
        let mut old = Statistics::default();
        for attempt in 1..=250 {
            old.start();
            old.finish(Record {
                key: Key {
                    generation: 1,
                    attempt,
                },
                outcome: Outcome::Completed,
                duration_ms: Some(1000),
                first_ms: Some(200),
                output_tokens: Some(999.0),
                answer: (version == 2).then_some(Answer {
                    first_ms: Some(200),
                    output_ms: 800,
                    output_tokens: Some(99.0),
                }),
                text: None,
            });
        }
        let mut value = serde_json::to_value(Envelope {
            schema_version: version,
            identity: identity.clone(),
            revision: 1,
            statistics: old.saved(),
        })
        .unwrap();
        value["statistics"]["summary"]
            .as_object_mut()
            .unwrap()
            .remove("text");
        let bytes = serde_json::to_vec(&value).unwrap();
        fs::write(root.join(identity.filename()), &bytes).unwrap();
        let saved = load(&root, &identity).unwrap().unwrap();
        assert_eq!(saved.summary.calls, 250);
        assert_eq!(saved.summary.text.rate_measured_count, 0);
        assert_eq!(saved.summary.output_tokens_sum, 249750.0);
        let mut current = Statistics::default();
        assert!(current.restore(saved));
        current.start();
        current.finish(Record {
            key: Key {
                generation: 2,
                attempt: 1,
            },
            outcome: Outcome::Completed,
            duration_ms: Some(401),
            first_ms: Some(350),
            output_tokens: None,
            answer: Some(Answer {
                first_ms: Some(350),
                output_ms: 0,
                output_tokens: None,
            }),
            text: Some(TextOutput {
                output_ms: 300,
                output_tokens: Some(6.0),
            }),
        });
        save(&root, &identity, 2, current.saved()).unwrap();
        let restored = load(&root, &identity).unwrap().unwrap();
        assert_eq!(restored.summary.calls, 251);
        assert_eq!(restored.summary.text.output_tokens_sum, 6.0);
        assert_eq!(restored.summary.text.output_ms_sum, 300.0);
        assert_eq!(
            restored.summary.answer.output_tokens_sum,
            if version == 2 { 24750.0 } else { 0.0 }
        );
        assert_eq!(fs::read(root.join(identity.filename())).unwrap(), bytes);
        fs::write(root.join(identity.text_filename()), b"corrupt prospective").unwrap();
        assert!(load(&root, &identity).is_err()); // never hide corruption with legacy fallback
    }
}

#[test]
fn write_failure_preserves_previous_atomic_snapshot() {
    let temp = tempfile::tempdir().unwrap();
    let (_, identity) = session(temp.path(), "a");
    let root = temp.path().join("metadata");
    fs::write(&root, b"not a directory").unwrap();
    let s = pivan_domain::pi_live::call_statistics::Statistics::default();
    assert!(save(&root, &identity, 1, s.saved()).is_err());
    assert_eq!(fs::read(&root).unwrap(), b"not a directory");
}

#[test]
fn corrupt_storage_is_unavailable_and_never_overwritten_by_delivery() {
    let temp = tempfile::tempdir().unwrap();
    let (path, identity) = session(temp.path(), "a");
    let root = temp.path().join("metadata");
    fs::create_dir(&root).unwrap();
    let file = root.join(identity.filename());
    fs::write(&file, b"corrupt").unwrap();
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut runtime = StoredMeasurements::new(
        Some(root),
        Some(temp.path().to_owned()),
        Instant::now(),
        move |s| {
            let _ = sender.send(s);
        },
    );
    runtime.observe(&serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}}));
    wait_for(&receiver, |s| {
        s.call_statistics.persistence == Persistence::Unavailable
    });
    runtime.observe(&serde_json::json!({"type":"turn_start"}));
    runtime.observe(&serde_json::json!({"type":"agent_settled"}));
    assert_eq!(fs::read(file).unwrap(), b"corrupt");
    drop(runtime);
}

#[test]
fn foreign_or_missing_header_identity_fails_closed() {
    let temp = tempfile::tempdir().unwrap();
    let (path, _) = session(temp.path(), "a");
    let foreign = tempfile::tempdir().unwrap();
    assert!(Identity::read(&path, foreign.path()).is_err());
    fs::write(&path, "{\"type\":\"session\"}\n").unwrap();
    assert!(Identity::read(&path, temp.path()).is_err());
}
