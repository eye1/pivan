use super::*;
#[test]
fn grouping_uses_current_correlated_identity_and_rejects_switch_close_and_no_task_erasure() {
    let _env = crate::test_support::env_guard();
    let temp = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(temp.path());
    let workspace = temp.path().canonicalize().unwrap();
    std::fs::create_dir_all(workspace.join("epics/E0007-seven")).unwrap();
    std::fs::create_dir_all(workspace.join("epics/E0005-five")).unwrap();
    let path = workspace.join("saved.jsonl");
    std::fs::write(
        &path,
        format!(
            "{}\n",
            json!({"type":"session", "id":"saved", "cwd":workspace})
        ),
    )
    .unwrap();
    let context = |epic: &str| {
        Some(PiRpcShellContextInput {
            epic_id: Some(epic.into()),
            ..Default::default()
        })
    };
    let mut live = LiveRecovery::new(workspace.to_str().unwrap().into(), 7, context("E0007"));
    live.capture_display_type(Some(
        pivan_domain::pi_history::PiSessionDisplayType::Creator,
    ));
    let reply = |id: &str| json!({"type":"response", "command":"get_state", "id":id, "success":true, "data":{"sessionFile":path}});
    live.command(&json!({"type":"get_state", "id":"before"}));
    live.command(&json!({"type":"fork"}));
    live.update_grouping_context(context("E0005"));
    observe(&mut live, reply("before"));
    assert!(crate::pi_session_grouping::read(&path, &workspace)
        .unwrap()
        .is_none());
    live.capture_display_type(Some(pivan_domain::pi_history::PiSessionDisplayType::Epic));
    live.command(&json!({"type":"get_state", "id":"current"}));
    observe(&mut live, reply("current"));
    assert_eq!(
        crate::pi_session_grouping::read(&path, &workspace)
            .unwrap()
            .unwrap()["epicId"],
        "E0005"
    );
    let mut resumed = LiveRecovery::new(workspace.to_str().unwrap().into(), 8, None);
    resumed.update_grouping_context(None);
    resumed.command(&json!({"type":"get_state", "id":"resume"}));
    observe(&mut resumed, reply("resume"));
    assert_eq!(
        crate::pi_session_grouping::read(&path, &workspace)
            .unwrap()
            .unwrap()["epicId"],
        "E0005"
    );
    assert_eq!(
        crate::pi_session_grouping::read(&path, &workspace)
            .unwrap()
            .unwrap()["displayType"],
        "epic"
    );
    resumed.update_grouping_context(context("E0007"));
    assert_eq!(
        crate::pi_session_grouping::read(&path, &workspace)
            .unwrap()
            .unwrap()["displayType"],
        "epic"
    );
    let switched = workspace.join("unannounced.jsonl");
    std::fs::copy(&path, &switched).unwrap();
    live.command(&json!({"type":"get_state", "id":"unannounced"}));
    observe(
        &mut live,
        json!({"type":"response", "command":"get_state", "id":"unannounced", "success":true, "data":{"sessionFile":switched}}),
    );
    assert!(crate::pi_session_grouping::read(&switched, &workspace)
        .unwrap()
        .is_none());
    live.close_timing();
    live.update_grouping_context(context("E0005"));
    live.command(&json!({"type":"get_state", "id":"closed"}));
    observe(&mut live, reply("closed"));
    assert_eq!(
        crate::pi_session_grouping::read(&path, &workspace)
            .unwrap()
            .unwrap()["epicId"],
        "E0007"
    );
}

#[test]
fn auto_continue_preserves_health_checks_before_settlement_clears_live_state() {
    for event in [
        json!({"type":"tool_execution_start", "toolName":"test", "toolCallId":"unfinished"}),
        json!({"type":"extension_ui_request", "method":"input", "id":"question", "title":"Wait"}),
        json!({"type":"compaction_start"}),
    ] {
        let mut live = LiveRecovery::default();
        observe(&mut live, json!({"type":"agent_start"}));
        observe(&mut live, event.clone());
        observe(&mut live, json!({"type":"agent_settled"}));
        assert!(!live.auto_continue.turn.take_ready(), "{event}");
    }
}

fn observe(live: &mut LiveRecovery, value: Value) {
    let bytes = value.to_string().len();
    live.observe(value, bytes);
}
fn snapshot(command: &str, data: Value) -> Value {
    json!({"type":"response", "command":command, "success":true, "data":data})
}

#[test]
fn original_entry_cut_carries_the_sampled_native_summary_without_replaying_it() {
    let mut live = LiveRecovery::new("/fixture".into(), 24, None);
    live.sequence = 20;
    let mut measurements = pivan_domain::pi_live::measurement::Measurements::default();
    measurements.start(10);
    measurements.finish(20, Some(12.0), true);
    let numeric = measurements.snapshot(20);
    let (sender, receiver) = mpsc::sync_channel(1);
    live.waiter = Some(("pivan-recovery-numeric".into(), sender));
    let reply = json!({"type":"response", "id":"pivan-recovery-numeric", "command":"get_entries", "success":true, "data":{"entries":[]}});
    assert!(live.observe_with_measurement(reply, 200, Some(numeric.clone())));
    let cut = receiver.recv().unwrap().unwrap();
    assert_eq!(cut.sequence, 20);
    let sampled = cut.measurement.unwrap();
    assert_eq!(sampled.sequence, numeric.sequence);
    assert_eq!(sampled.call_statistics.summary.calls, 1);
    assert_eq!(sampled.call_statistics.summary.output_tokens_sum, 12.0);
    assert_eq!(live.sequence, 20);
}

#[test]
fn current_question_and_settlement_are_not_replayed_from_earlier_runtime_state() {
    let mut live = LiveRecovery::new("/fixture".into(), 24, None);
    live.command(&json!({"type":"prompt"}));
    observe(
        &mut live,
        json!({"type":"extension_ui_request", "id":"question-one", "method":"confirm", "message":"Choose"}),
    );
    let state = live.cut(snapshot("get_state", json!({"sessionFile":"/fixture/history", "isStreaming":true, "isCompacting":false, "pendingMessageCount":0}))).unwrap();
    assert!(state.running);
    assert_eq!(state.question.unwrap()["message"], "Choose");
    observe(&mut live, json!({"type":"agent_end"}));
    assert!(live.running);
    observe(&mut live, json!({"type":"agent_settled"}));
    let history = live
        .cut(snapshot("get_entries", json!({"entries":[]})))
        .unwrap();
    assert!(!history.running);
    assert!(history.question.is_none());
}

#[test]
fn first_unflushed_original_message_does_not_require_a_history_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("not-yet-flushed.jsonl");
    let history = crate::pi_history::load_recovery_activity(&path, vec![json!({"type":"message", "id":"user-one", "message":{"role":"user", "content":"pending user", "timestamp":1}})]).unwrap();
    assert!(history.to_string().contains("pending user"));
    assert!(!path.exists());
}

#[test]
fn branch_identity_attempts_fence_in_flight_reads_but_leave_failed_switch_facts() {
    let mut live = LiveRecovery::new("/fixture".into(), 24, None);
    observe(
        &mut live,
        json!({"type":"extension_ui_request", "id":"one", "method":"confirm", "message":"Choose"}),
    );
    live.command(&json!({"type":"fork", "entryId":"other"}));
    assert_eq!(live.identity_epoch, 1);
    observe(
        &mut live,
        json!({"type":"response", "command":"fork", "success":false}),
    );
    assert!(live.question.is_some());
    observe(
        &mut live,
        json!({"type":"response", "command":"fork", "success":true, "data":{"cancelled":false}}),
    );
    assert!(live.question.is_none());
    assert!(live
        .cut(snapshot("get_entries", json!({"entries":[]})))
        .is_ok());
}

#[test]
fn inventory_keeps_exact_current_workspace_identities_and_rejects_unknown_scope() {
    let live = LiveRecovery::new(
        "/A".into(),
        24,
        Some(PiRpcShellContextInput {
            task_path: Some("/A/epics/E0001/T0001-test".into()),
            ..Default::default()
        }),
    );
    let item = live.inventory_item("existing-rpc", "/A").unwrap();
    assert_eq!(
        (item.session_id.as_str(), item.cockpit_session_id),
        ("existing-rpc", 24)
    );
    assert_eq!(
        item.context.unwrap().task_path.as_deref(),
        Some("/A/epics/E0001/T0001-test")
    );
    assert!(live.inventory_item("existing-rpc", "/B").is_none());
    assert!(LiveRecovery::default()
        .inventory_item("unknown", "/A")
        .is_none());
    let state = RpcGlobalState(Arc::new(Mutex::new(HashMap::new())));
    assert!(inventory(&state, "/A").unwrap().is_empty());
    assert!(attach(&state, "closed-rpc", "/A", || Ok(())).is_err());
}

#[test]
fn private_snapshot_size_limit_fails_without_retaining_or_broadcasting_history() {
    let mut live = LiveRecovery::default();
    let (sender, receiver) = mpsc::sync_channel(1);
    live.waiter = Some(("pivan-recovery-size".into(), sender));
    assert!(live.observe(json!({"type":"response", "id":"pivan-recovery-size", "command":"get_entries", "success":true, "data":{"entries":[]}}), 32 * 1_048_576 + 1));
    assert!(receiver.recv().unwrap().is_err());
    assert!(live.waiter.is_none());
}

#[test]
fn malformed_original_entries_do_not_become_successful_empty_history() {
    let mut live = LiveRecovery::default();
    assert!(live
        .cut(snapshot("get_entries", json!({"entries":[42]})))
        .is_err());
    assert!(live
        .cut(snapshot(
            "get_entries",
            json!({"entries":[{"type":"message", "id":"missing-message"}]})
        ))
        .is_err());
}

#[test]
fn manual_compaction_end_and_settlement_release_only_current_retention() {
    let mut live = LiveRecovery::default();
    live.command(&json!({"type":"compact"}));
    observe(
        &mut live,
        json!({"type":"compaction_start", "reason":"manual"}),
    );
    assert!(live.running && live.compacting);
    observe(
        &mut live,
        json!({"type":"compaction_end", "reason":"manual", "willRetry":false}),
    );
    assert!(!live.running && !live.compacting);
    live.observe(json!({"type":"message_update", "message":{}}), 1_048_577);
    assert!(live
        .cut(snapshot("get_entries", json!({"entries":[]})))
        .is_err());
    observe(&mut live, json!({"type":"agent_settled"}));
    assert!(live
        .cut(snapshot("get_entries", json!({"entries":[]})))
        .is_ok());
}

#[test]
fn private_history_replies_are_consumed_even_after_document_disposal() {
    let mut live = LiveRecovery::default();
    assert!(live.observe(json!({"type":"response", "id":"pivan-recovery-old", "command":"get_entries", "success":true, "data":{"entries":[]}}), 100));
    assert!(!live.observe(json!({"type":"response", "id":"operator-query", "command":"get_entries", "success":true, "data":{"entries":[]}}), 100));
}
