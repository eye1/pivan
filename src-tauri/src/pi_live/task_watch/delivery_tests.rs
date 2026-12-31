use super::*;
use crate::pi_rpc_ops::{live_process::register_session_handle, RpcGlobalState};
use std::process::{Command, Stdio};
use tauri::test::{mock_builder, mock_context, noop_assets};

fn capture_prompts(run: impl FnOnce(&mut PiRpcSessionHandle)) -> Vec<Value> {
    let state = RpcGlobalState::new();
    let mut child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    register_session_handle(
        "target",
        &state.0,
        child.stdin.take().unwrap(),
        child.id(),
        None,
    )
    .unwrap();
    {
        let mut handles = state.0.lock().unwrap();
        let handle = handles.get_mut("target").unwrap();
        handle.task_watch.binding = Some(super::super::Binding {
            workspace: "/fixture".into(),
            transcript: "/fixture/worker.jsonl".into(),
            store: "/unused".into(),
        });
        run(handle);
        handles.remove("target");
    }
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

/// Delivers one item through the real writer on a bound conversation.
pub(in super::super::super) fn deliver_for_test(
    handle: &mut PiRpcSessionHandle,
    item: Queued,
) -> Result<(), String> {
    handle.task_watch.binding = Some(super::super::Binding {
        workspace: "/fixture".into(),
        transcript: "/fixture/history.jsonl".into(),
        store: "/unused".into(),
    });
    assert!(handle.task_watch.enqueue(item));
    flush(handle)
}

fn coordinator_message() -> Queued {
    Queued::Message {
        sender: "caller-42".into(),
        text: "Direction to worker".into(),
        duty: false,
        yields: false,
    }
}

fn watch_event() -> Queued {
    Queued::Event(Box::new(super::super::tests::event(
        "epics/E0001-demo/T0003-watched",
        super::super::Role::Implementation,
        "Watched reply",
    )))
}

fn connection_drop(handle: &mut PiRpcSessionHandle) -> bool {
    let after_input = u64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis(),
    )
    .unwrap()
        + 1;
    let mut live = handle.recovery.lock().unwrap();
    for event in [
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"WebSocket error","timestamp":after_input}}),
        json!({"type":"agent_settled"}),
    ] {
        live.observe_with_measurement(event, 100, None);
    }
    live.connection.interrupted()
}

#[test]
fn every_delivery_that_starts_a_turn_is_covered_by_connection_recovery() {
    let notice = Queued::Notice("Worker ended".into());
    for item in [watch_event(), coordinator_message(), notice] {
        capture_prompts(|handle| {
            assert!(handle.task_watch.enqueue(item));
            flush(handle).unwrap();
            assert!(connection_drop(handle));
        });
    }
}

#[test]
fn a_refused_delivery_leaves_no_active_turn_behind() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "target".into(), 1);
    capture_prompts(|handle| {
        assert!(handle.task_watch.enqueue(coordinator_message()));
        flush(handle).unwrap();
        let id = handle.task_watch.delivery.as_ref().unwrap().id.clone();
        let mut refused = json!({"type":"response","command":"prompt","id":id,"success":false});
        handle.observe_task_watch(&emitter, &mut refused);
        let live = handle.recovery.lock().unwrap();
        assert_eq!(live.selection_obstruction(), None);
    });
}

#[test]
fn a_delivery_into_a_running_turn_keeps_the_failure_already_seen() {
    let after_input = |handle: &mut PiRpcSessionHandle, item: Queued| {
        handle.send_prompt("operator work", &[]).unwrap();
        std::thread::sleep(Duration::from_millis(2));
        let at = u64::try_from(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis(),
        )
        .unwrap();
        handle.recovery.lock().unwrap().observe_with_measurement(
            json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"WebSocket error","timestamp":at}}),
            100,
            None,
        );
        assert!(handle.task_watch.enqueue(item));
        flush(handle).unwrap();
        let mut live = handle.recovery.lock().unwrap();
        live.observe_with_measurement(json!({"type":"agent_settled"}), 100, None);
        assert!(live.connection.interrupted());
    };
    for item in [watch_event(), coordinator_message()] {
        capture_prompts(|handle| after_input(handle, item));
    }
}

#[test]
fn launch_model_hold_blocks_direct_input_and_queued_delivery() {
    let commands = capture_prompts(|handle| {
        handle.task_watch.launch_model_pending = true;
        assert!(handle.send_prompt("must not reach Pi", &[]).is_err());
        assert!(handle.task_watch.enqueue(coordinator_message()));
        assert!(blocked(handle));
        handle.task_watch.launch_model_pending = false;
        assert!(!blocked(handle));
        flush(handle).unwrap();
    });
    assert_eq!(commands.len(), 1);
    assert!(commands[0]["message"]
        .as_str()
        .unwrap()
        .contains("Direction to worker"));
}

#[test]
fn one_delivery_at_a_time_steers_busy_messages_before_pending_events() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "target".into(), 1);
    for (busy, events, messages, expected) in [
        (true, false, true, &[Some("steer")][..]),
        (true, true, false, &[Some("followUp")][..]),
        (true, true, true, &[Some("steer"), Some("followUp")][..]),
        (false, true, true, &[None][..]),
    ] {
        let commands = capture_prompts(|handle| {
            handle.notification.busy = busy;
            if events {
                assert!(handle.task_watch.enqueue(watch_event()));
            }
            if messages {
                assert!(handle.task_watch.enqueue(coordinator_message()));
            }
            for _ in expected {
                assert!(!blocked(handle));
                flush(handle).unwrap();
                assert!(blocked(handle));
                let prompt = &handle.task_watch.delivery.as_ref().unwrap().prompt;
                let mut started =
                    json!({"type":"message_start","message":{"role":"user","content":prompt}});
                handle.observe_task_watch(&emitter, &mut started);
            }
            assert!(!blocked(handle));
            flush(handle).unwrap();
        });
        assert_eq!(commands.len(), expected.len());
        for (command, route) in commands.iter().zip(expected) {
            assert_eq!(command["type"], "prompt");
            assert_eq!(command["streamingBehavior"].as_str(), *route);
            let prompt = command["message"].as_str().unwrap();
            assert_eq!(
                prompt.contains("Watched reply"),
                events && *route != Some("steer")
            );
            assert_eq!(
                prompt.contains("Direction to worker"),
                messages && *route != Some("followUp")
            );
        }
    }
}

#[test]
fn queue_counts_settle_operator_input_before_the_internal_delivery_starts() {
    use crate::pi_rpc_ops::wire::map_queue_update_event;
    use pivan_domain::pi_live::PiRpcEvent;

    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "target".into(), 1);
    for (item, queue, other_queue) in [
        (watch_event(), "followUp", "steering"),
        (coordinator_message(), "steering", "followUp"),
    ] {
        capture_prompts(|handle| {
            handle.notification.busy = true;
            assert!(handle.task_watch.enqueue(item));
            flush(handle).unwrap();
            let prompt = handle.task_watch.delivery.as_ref().unwrap().prompt.clone();
            for operator_waiting in [true, false] {
                let mut update = json!({"type":"queue_update"});
                update[other_queue] = json!(["other operator input"]);
                update[queue] = if operator_waiting {
                    json!(["operator input", prompt])
                } else {
                    json!([prompt])
                };
                handle.observe_task_watch(&emitter, &mut update);
                let waiting = usize::from(operator_waiting);
                let (steering, follow_up) = if queue == "steering" {
                    (waiting, 1)
                } else {
                    (1, waiting)
                };
                assert!(matches!(
                    map_queue_update_event(&update),
                    PiRpcEvent::QueueUpdate { steering_count, follow_up_count }
                        if (steering_count, follow_up_count) == (steering, follow_up)
                ));
                assert!(handle.task_watch.delivery.is_some());
            }
            let mut started =
                json!({"type":"message_start","message":{"role":"user","content":prompt}});
            handle.observe_task_watch(&emitter, &mut started);
            assert!(handle.task_watch.delivery.is_none());
        });
    }
}

#[test]
fn clearing_steer_filters_both_queues_and_drops_once_without_losing_pending_events() {
    let commands = capture_prompts(|handle| {
        handle.notification.busy = true;
        assert!(handle.task_watch.enqueue(watch_event()));
        assert!(handle.task_watch.enqueue(coordinator_message()));
        flush(handle).unwrap();
        let prompt = &handle.task_watch.delivery.as_ref().unwrap().prompt;
        let mut clear = json!({"data":{"steering":["operator steer",prompt],"followUp":[prompt,"operator follow-up"]}});
        let diagnostic = handle.task_watch.clear_delivery(&mut clear).unwrap();
        assert!(diagnostic.contains("caller-42"));
        assert!(!diagnostic.contains("Direction to worker"));
        assert_eq!(
            clear["data"],
            json!({"steering":["operator steer"],"followUp":["operator follow-up"]})
        );
        assert!(handle.task_watch.clear_delivery(&mut clear).is_none());
        assert!(!blocked(handle));
        flush(handle).unwrap();
    });
    assert_eq!(commands.len(), 2);
    assert_eq!(commands[1]["streamingBehavior"], "followUp");
    assert!(!commands[1]["message"]
        .as_str()
        .unwrap()
        .contains("Direction to worker"));
}

#[test]
fn clearing_follow_up_filters_it_from_draft_and_requeues_the_event() {
    let commands = capture_prompts(|handle| {
        handle.notification.busy = true;
        assert!(handle.task_watch.enqueue(watch_event()));
        flush(handle).unwrap();
        let prompt = &handle.task_watch.delivery.as_ref().unwrap().prompt;
        let mut clear = json!({"data":{"followUp":["operator follow-up",prompt]}});
        assert!(handle.task_watch.clear_delivery(&mut clear).is_none());
        assert_eq!(clear["data"]["followUp"], json!(["operator follow-up"]));
        assert!(!blocked(handle));
        flush(handle).unwrap();
    });
    assert_eq!(commands.len(), 2);
    assert_ne!(commands[0]["id"], commands[1]["id"]);
    assert_eq!(commands[0]["message"], commands[1]["message"]);
    assert_eq!(commands[1]["streamingBehavior"], "followUp");
}

#[test]
fn a_rejected_or_handled_steer_does_not_end_the_active_run_or_retry() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "target".into(), 1);
    for (success, data) in [
        (false, Value::Null),
        (true, json!({"disposition":"handled"})),
    ] {
        let commands = capture_prompts(|handle| {
            handle.notification.busy = true;
            assert!(handle.task_watch.enqueue(coordinator_message()));
            flush(handle).unwrap();
            let id = &handle.task_watch.delivery.as_ref().unwrap().id;
            let mut response =
                json!({"type":"response","command":"prompt","id":id,"success":success,"data":data});
            handle.observe_task_watch(&emitter, &mut response);
            assert!(handle.notification.busy);
            assert!(!blocked(handle));
            flush(handle).unwrap();
        });
        assert_eq!(commands.len(), 1);
    }
}

#[test]
fn the_live_type_follows_the_conversation() {
    use pivan_domain::pi_history::PiSessionDisplayType::{self, Epic, Reviewer};

    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _home = crate::test_support::HomeGuard::set(&workspace);
    let conversation = |id: &str, saved: Option<PiSessionDisplayType>| {
        let path = workspace.join(format!("{id}.jsonl"));
        let header = json!({"type":"session", "id":id, "cwd":workspace});
        std::fs::write(&path, format!("{header}\n")).unwrap();
        let path = path.to_str().unwrap().to_owned();
        if saved.is_some() {
            let mut grouping = crate::pi_session_grouping::LiveGrouping::default();
            grouping.display_type(saved);
            grouping
                .observe(workspace.to_str().unwrap(), &path)
                .unwrap();
        }
        path
    };
    let start = conversation("start", None);
    let untyped = conversation("untyped", None);
    let assistant = conversation("assistant", Some(Epic));
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "target".into(), 1);
    let switch = json!({"type":"switch_session", "sessionPath":untyped}).to_string();
    let new = r#"{"type":"new_session"}"#;
    let fork = r#"{"type":"fork","entryId":"e1"}"#;
    let clone = r#"{"type":"clone"}"#;

    capture_prompts(|handle| {
        for (case, before, commands, arrives, expected) in [
            (
                "cancelled",
                Epic,
                &[switch.as_str()][..],
                &start,
                Some(Epic),
            ),
            ("fork", Epic, &[fork], &untyped, Some(Epic)),
            ("clone", Epic, &[clone], &untyped, Some(Epic)),
            ("new", Epic, &[new], &untyped, None),
            ("switch", Epic, &[&switch], &untyped, None),
            (
                "switch to assistant",
                Reviewer,
                &[&switch],
                &assistant,
                Some(Epic),
            ),
            ("fork after switch", Epic, &[&switch, fork], &untyped, None),
            ("reviewer", Reviewer, &[new], &untyped, Some(Reviewer)),
        ] {
            handle.task_watch.binding = Some(super::super::Binding {
                workspace: workspace.to_str().unwrap().into(),
                transcript: start.clone(),
                store: "/unused".into(),
            });
            handle.task_watch.display_type = Some(before);
            for command in commands {
                handle.send_raw(command).unwrap();
            }
            assert!(handle.task_watch.binding().is_none(), "{case}");
            handle.probe_watch_identity().unwrap();
            let id = handle.task_watch.identity_probe.clone().unwrap();
            let mut reply = json!({"type":"response", "command":"get_state", "id":id,
                "success":true, "data":{"sessionFile":arrives}});
            handle.observe_task_watch(&emitter, &mut reply);
            assert_eq!(handle.task_watch.display_type, expected, "{case}");
        }
    });
}
