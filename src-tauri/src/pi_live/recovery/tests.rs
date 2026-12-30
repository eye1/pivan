use super::*;

#[test]
fn copies_saved_grouping_only_after_a_current_success_and_new_path() {
    use crate::pi_session_grouping::read;

    let _env = crate::test_support::env_guard();
    let temp = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(temp.path());
    let workspace = temp.path().canonicalize().unwrap();
    let epic = workspace.join("epics/E0005-five");
    let brief = epic.join("briefs/draft.md");
    std::fs::create_dir_all(brief.parent().unwrap()).unwrap();
    std::fs::write(&brief, "# Fixture brief").unwrap();
    let history = |id: &str| {
        let path = workspace.join(format!("{id}.jsonl"));
        std::fs::write(
            &path,
            format!("{}\n", json!({"type":"session", "id":id, "cwd":workspace})),
        )
        .unwrap();
        path
    };
    let source = history("source");
    let copy_reply = |command: &str, id: &str, success: bool, cancelled: bool| json!({"type":"response", "command":command, "id":id, "success":success, "data":{"cancelled":cancelled}});
    let snapshot = |live: &mut LiveRecovery, path: &std::path::Path| {
        live.command(&json!({"type":"get_state", "id":"snapshot"}));
        let reply = json!({"type":"response", "command":"get_state", "id":"snapshot", "success":true, "data":{"sessionFile":path}});
        let mut event = super::super::wire::map_response_event(&reply).unwrap();
        observe(live, reply);
        live.project_grouping(&mut event);
        let pivan_domain::pi_live::PiRpcEvent::Response { data, .. } = event else {
            unreachable!()
        };
        data
    };
    let start = || LiveRecovery::new(workspace.to_str().unwrap().into(), 7, None);
    let mut original = start();
    original.capture_launch_display(Some(PiSessionDisplayType::Epic), None);
    original.update_grouping_context(Some(PiRpcShellContextInput {
        epic_id: Some("E0005".into()),
        ..Default::default()
    }));
    snapshot(&mut original, &source);
    assert_eq!(
        crate::pi_session_grouping::link_brief(&source, &workspace, &brief, Some(3)).unwrap(),
        Some(brief.clone())
    );
    let groups = crate::pi_history::pi_agent_dir().join("pivan-session-groups");
    let original_sidecar = std::fs::read_dir(&groups)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let original_bytes = std::fs::read(&original_sidecar).unwrap();
    let original_generation = serde_json::from_slice::<Value>(&original_bytes).unwrap()
        ["generation"]
        .as_u64()
        .unwrap();

    for (command, wire) in [
        ("fork", "fork"),
        ("session_branch", "fork"),
        ("clone", "clone"),
    ] {
        check_one_copy_command(
            command,
            wire,
            &source,
            &workspace,
            &original_sidecar,
            &original_bytes,
            &start,
            &snapshot,
            &copy_reply,
            &history,
            &read,
        );
    }

    for sidecar in std::fs::read_dir(&groups)
        .unwrap()
        .map(|entry| entry.unwrap().path())
    {
        if sidecar == original_sidecar {
            continue;
        }
        let saved: Value = serde_json::from_slice(&std::fs::read(sidecar).unwrap()).unwrap();
        assert!(saved["generation"].as_u64().unwrap() > original_generation);
    }

    std::fs::remove_dir_all(&epic).unwrap();
    for (source, id) in [
        (&source, "removed-epic"),
        (&history("no-grouping"), "ungrouped-copy"),
    ] {
        let mut resumed = start();
        snapshot(&mut resumed, source);
        let target = history(id);
        resumed.command(&json!({"type":"clone", "id":"clone"}));
        observe(&mut resumed, copy_reply("clone", "clone", true, false));
        snapshot(&mut resumed, &target);
        assert!(read(&target, &workspace).unwrap().unwrap()["epicId"].is_null());
    }
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_one_copy_command(
    command: &str,
    wire: &str,
    source: &std::path::Path,
    workspace: &std::path::Path,
    original_sidecar: &std::path::Path,
    original_bytes: &[u8],
    start: &impl Fn() -> LiveRecovery,
    snapshot: &impl Fn(&mut LiveRecovery, &std::path::Path) -> serde_json::Value,
    copy_reply: &impl Fn(&str, &str, bool, bool) -> serde_json::Value,
    history: &impl Fn(&str) -> std::path::PathBuf,
    read: &impl Fn(&std::path::Path, &std::path::Path) -> Result<Option<serde_json::Value>, String>,
) {
    let mut resumed = start();
    let brief = json!(workspace.join("epics/E0005-five/briefs/draft.md"));
    let data = snapshot(&mut resumed, source);
    assert_eq!(data["linkedBriefPath"], brief);
    assert_eq!(data["openQuestions"], 3);
    let target = history(command);
    for (success, cancelled) in [(true, true), (false, false)] {
        resumed.command(&json!({"type":command, "id":"cancelled"}));
        assert!(snapshot(&mut resumed, &target).get("sessionFile").is_none());
        observe(
            &mut resumed,
            copy_reply(wire, "cancelled", success, cancelled),
        );
        assert!(snapshot(&mut resumed, source)
            .get("forkedFromSessionFile")
            .is_none());
        assert!(read(&target, workspace).unwrap().is_none());
    }
    resumed.command(&json!({"type":command, "id":"current"}));
    observe(&mut resumed, copy_reply(wire, "stale", true, false));
    assert!(snapshot(&mut resumed, &target).get("sessionFile").is_none());
    observe(&mut resumed, copy_reply(wire, "current", true, false));
    assert!(snapshot(&mut resumed, source)
        .get("forkedFromSessionFile")
        .is_none());
    let data = snapshot(&mut resumed, &target);
    assert_eq!(data["forkedFromSessionFile"], json!(source));
    assert_eq!(data["linkedBriefPath"], brief);
    assert!(data.get("openQuestions").is_none());
    resumed.update_grouping_context(None);
    let saved = read(&target, workspace).unwrap().unwrap();
    assert_eq!(saved["epicId"], "E0005");
    assert_eq!(saved["displayType"], "epic");
    assert_eq!(std::fs::read(original_sidecar).unwrap(), original_bytes);
    for unrelated_command in [
        "new_session",
        "switch_session",
        "resume_session",
        "navigate_tree",
    ] {
        let unrelated = history(unrelated_command);
        resumed.command(&json!({"type":unrelated_command}));
        let data = snapshot(&mut resumed, &unrelated);
        assert!(data.get("forkedFromSessionFile").is_none());
        assert_eq!(data.get("linkedBriefPath"), Some(&Value::Null));
        assert!(read(&unrelated, workspace).unwrap().is_none());
    }
}

#[test]
fn duty_brief_restores_the_last_reported_count_including_zero() {
    use crate::pi_session_grouping::link_brief;

    let _env = crate::test_support::env_guard();
    let temp = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(temp.path());
    let workspace = temp.path().canonicalize().unwrap();
    let path = workspace.join("duty.jsonl");
    std::fs::write(
        &path,
        format!(
            "{}\n",
            json!({"type":"session", "id":"duty", "cwd":workspace})
        ),
    )
    .unwrap();
    let brief = workspace.join("epics/E0005-five/briefs/duty.md");
    std::fs::create_dir_all(brief.parent().unwrap()).unwrap();
    std::fs::write(&brief, "# Fixture brief").unwrap();
    let mut live = LiveRecovery::new(workspace.to_str().unwrap().into(), 7, None);
    live.capture_launch_display(Some(PiSessionDisplayType::Duty), None);
    live.update_grouping_context(Some(PiRpcShellContextInput {
        epic_id: Some("E0005".into()),
        ..Default::default()
    }));
    live.command(&json!({"type":"get_state", "id":"startup"}));
    observe(
        &mut live,
        json!({"type":"response", "command":"get_state", "id":"startup", "success":true, "data":{"sessionFile":path}}),
    );

    let link = |count| {
        assert_eq!(
            link_brief(&path, &workspace, &brief, count)
                .unwrap()
                .as_deref(),
            Some(brief.as_path())
        )
    };
    let restore = || {
        let mut data = serde_json::Map::new();
        grouping::project_brief(&mut data, workspace.to_str(), path.to_str().unwrap());
        assert_eq!(data["linkedBriefPath"], json!(brief));
        data.get("openQuestions").cloned()
    };
    link(None);
    assert_eq!(restore(), None);
    link(Some(2));
    link(None);
    assert_eq!(restore(), Some(json!(2)));
    link(Some(0));
    assert_eq!(restore(), Some(json!(0)));
}

#[test]
fn creator_launch_saves_display_grouping_without_task_or_shell_context() {
    use crate::pi_session_grouping::read;
    use PiSessionDisplayType::{Creator, Other};

    let _env = crate::test_support::env_guard();
    let temp = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(temp.path());
    let workspace = temp.path().canonicalize().unwrap();
    for epic in ["E0007-seven", "E0005-five"] {
        std::fs::create_dir_all(workspace.join("epics").join(epic)).unwrap();
    }

    for (id, display_type, launch_epic, saved_epic) in [
        ("existing-epic", Creator, Some("E0007"), Some("E0007")),
        ("new-epic", Creator, None, None),
        ("unknown-epic", Creator, Some("E9998"), None),
        ("ordinary", Other, Some("E0007"), None),
    ] {
        let path = workspace.join(format!("{id}.jsonl"));
        std::fs::write(
            &path,
            format!("{}\n", json!({"type":"session", "id":id, "cwd":workspace})),
        )
        .unwrap();
        let mut live = LiveRecovery::new(workspace.to_str().unwrap().into(), 7, None);
        live.capture_launch_display(Some(display_type), launch_epic.map(str::to_owned));
        live.command(&json!({"type":"get_state", "id":"startup"}));
        observe(
            &mut live,
            json!({"type":"response", "command":"get_state", "id":"startup", "success":true, "data":{"sessionFile":path}}),
        );
        assert!(live.context.is_none());
        let saved = read(&path, &workspace).unwrap().unwrap();
        assert_eq!(saved["epicId"], json!(saved_epic), "{id}");
        assert_eq!(saved["displayType"], json!(display_type), "{id}");

        if id == "existing-epic" {
            live.update_grouping_context(Some(PiRpcShellContextInput {
                epic_id: Some("E0005".into()),
                ..Default::default()
            }));
            let saved = read(&path, &workspace).unwrap().unwrap();
            assert_eq!(saved["epicId"], "E0005");
            assert_eq!(saved["displayType"], "creator");
        }
    }
}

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
    live.capture_launch_display(Some(PiSessionDisplayType::Creator), None);
    let reply = |id: &str| json!({"type":"response", "command":"get_state", "id":id, "success":true, "data":{"sessionFile":path}});
    live.command(&json!({"type":"get_state", "id":"before"}));
    live.command(&json!({"type":"switch_session"}));
    live.update_grouping_context(context("E0005"));
    observe(&mut live, reply("before"));
    assert!(crate::pi_session_grouping::read(&path, &workspace)
        .unwrap()
        .is_none());
    live.capture_launch_display(Some(PiSessionDisplayType::Epic), None);
    let epic_assistant = |live: &LiveRecovery| live.assistant_epic(workspace.to_str().unwrap());
    assert_eq!(epic_assistant(&live).as_deref(), Some("E0005"));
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
    assert_eq!(epic_assistant(&resumed).as_deref(), Some("E0005"));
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
    assert_eq!(epic_assistant(&resumed).as_deref(), Some("E0007"));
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
    assert_eq!(epic_assistant(&live), None);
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
    measurements.first_output(15);
    measurements.finish_outcome(
        20,
        pivan_domain::pi_live::call_statistics::Outcome::Completed,
    );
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
    assert_eq!(sampled.call_statistics.summary.answer.first_ms_sum, 5.0);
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
    assert!(live.running && live.flags.compacting);
    observe(
        &mut live,
        json!({"type":"compaction_end", "reason":"manual", "willRetry":false}),
    );
    assert!(!live.running && !live.flags.compacting);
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
fn manual_compaction_end_without_retry_flag_releases_retention() {
    let mut live = LiveRecovery::default();
    live.command(&json!({"type":"compact"}));
    observe(
        &mut live,
        json!({"type":"compaction_start", "reason":"manual"}),
    );
    assert!(live.running && live.flags.compacting);
    observe(
        &mut live,
        json!({"type":"compaction_end", "reason":"manual"}),
    );
    assert!(!live.running && !live.flags.compacting);
}

#[test]
fn private_history_replies_are_consumed_even_after_document_disposal() {
    let mut live = LiveRecovery::default();
    assert!(live.observe(json!({"type":"response", "id":"pivan-recovery-old", "command":"get_entries", "success":true, "data":{"entries":[]}}), 100));
    assert!(!live.observe(json!({"type":"response", "id":"operator-query", "command":"get_entries", "success":true, "data":{"entries":[]}}), 100));
}
