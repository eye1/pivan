use super::*;
use serde_json::json;

#[test]
fn receipt_reader_preserves_fragmented_unicode_crlf_tail_and_eof() {
    let first = b"one\r\ntwo\n\xe4\xb8".as_slice();
    let second = b"\x96\xe7\x95\x8c\ntail".as_slice();
    let mut ticks = [100, 101].into_iter();
    let mut reader = ReceiptReader::new(first.chain(second), || ticks.next().unwrap());
    for (text, at) in [
        ("one\r\n", 100),
        ("two\n", 100),
        ("世界\n", 101),
        ("tail", 101),
    ] {
        let mut line = String::new();
        assert_eq!(reader.read_line(&mut line).unwrap(), (text.len(), at));
        assert_eq!(line, text);
    }
    assert_eq!(reader.read_line(&mut String::new()).unwrap(), (0, 101));
    assert_eq!(ticks.next(), None);
}

#[test]
fn receipt_reader_preserves_errors_and_distinct_close_receipts() {
    let mut ticks = [1000, 1001].into_iter();
    let mut reader = ReceiptReader::new(b"one\n".as_slice().chain(b"two\n".as_slice()), || {
        ticks.next().unwrap()
    });
    assert_eq!(reader.read_line(&mut String::new()).unwrap(), (4, 1000));
    assert_eq!(reader.read_line(&mut String::new()).unwrap(), (4, 1001));
    struct Broken;
    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::Error::other("fixture"))
        }
    }
    let mut error_reader = ReceiptReader::new(Broken, || {
        panic!("failed reads must not produce receipt times")
    });
    assert_eq!(
        error_reader
            .read_line(&mut String::new())
            .unwrap_err()
            .kind(),
        io::ErrorKind::Other
    );
}

#[test]
fn identity_reset_clears_old_final_and_call_fences() {
    let mut m = ReceiptMeasurements::new(50);
    let event = |kind: &str| json!({"type":"message_update","message":{"id":"reused"},"assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":"word word"}});
    let final_event = json!({"type":"message_end","message":{"role":"assistant","id":"reused","stopReason":"stop"}});
    for epoch in 0..2 {
        m.observe(&json!({"type":"turn_start"}), epoch * 100);
        m.observe(&event("text_start"), epoch * 100 + 1);
        m.observe(&event("text_delta"), epoch * 100 + 2);
        m.observe(&event("text_end"), epoch * 100 + 3);
        m.observe(&final_event, epoch * 100 + 4);
        let snapshot = m.measurements.snapshot(epoch * 100 + 5);
        assert_eq!(snapshot.call_statistics.summary.completed, 1);
        assert_eq!(snapshot.call_statistics.summary.calls, 1);
        assert_eq!(snapshot.model_output.subtype, None);
        if epoch == 0 {
            m.reset_identity();
        }
    }
    assert_eq!(m.measurements.generation, 51);
}

#[test]
fn incremental_outcomes_retries_and_chunks_do_not_recompute_aggregates() {
    let mut m = ReceiptMeasurements::new(10);
    m.observe(&json!({"type":"turn_start"}), 0);
    m.observe(&json!({"type":"turn_start"}), 1);
    m.observe(
        &json!({"type":"message_start","message":{"role":"assistant","id":"failed"}}),
        1,
    );
    let revision = m.measurements.statistics.revision;
    for now in 2..1000 {
        m.observe(&json!({"type":"message_update","message":{"id":"failed"},"assistantMessageEvent":{"type":"text_delta","delta":"a"}}), now);
    }
    assert_eq!(m.measurements.statistics.revision, revision);
    let final_event = json!({"type":"message_end","message":{"role":"assistant","id":"failed","stopReason":"error","usage":{"output":99}}});
    m.observe(&final_event, 1000);
    m.observe(&final_event, 2000);
    let retry = json!({"type":"auto_retry_start","attempt":2,"delayMs":1000});
    m.observe(&retry, 2100);
    m.observe(&retry, 2200);
    let s = &m.measurements.statistics.summary;
    assert_eq!(s.calls, 1);
    assert_eq!(s.failures, 1);
    assert_eq!(s.retries, 1);
    assert_eq!(s.first_ms_sum, 2.0);
    assert_eq!(s.duration_ms_sum, 1000.0);
    m.observe(&json!({"type":"turn_start"}), 3000);
    m.observe(&retry, 3100);
    assert_eq!(m.measurements.statistics.summary.retries, 1);
    m.observe(&json!({"type":"turn_start"}), 3200);
    m.observe(
        &json!({"type":"extension_ui_request","method":"input"}),
        4000,
    );
    assert_eq!(m.measurements.statistics.summary.interrupted, 1);
    assert_eq!(m.measurements.statistics.summary.duration_ms_sum, 2000.0);
    m.observe(
        &json!({"type":"response","command":"switch_session","success":true}),
        5000,
    );
    assert_eq!(m.measurements.statistics.summary.calls, 0);
    assert!(m.observe(&final_event, 6000).is_none());
}

#[test]
fn excludes_active_tools_and_compaction_and_ignores_uncorrelated_final() {
    let mut m = ReceiptMeasurements::default();
    m.observe(&json!({"type":"turn_start"}), 0);
    m.observe(
        &json!({"type":"message_start","message":{"role":"assistant","timestamp":1}}),
        1,
    );
    let end = json!({"type":"message_end","message":{"role":"assistant","timestamp":1,"stopReason":"stop"}});
    let completed = m.observe(&end, 5000).unwrap();
    assert_eq!(completed.call_statistics.summary.completed, 1);
    assert!(m.observe(&end, 9000).is_none());
    for id in ["a", "b"] {
        m.observe(
            &json!({"type":"tool_execution_start","toolCallId":id}),
            10000,
        );
    }
    m.observe(
        &json!({"type":"tool_execution_end","toolCallId":"a"}),
        11000,
    );
    assert!(m.observe(&json!({"type":"turn_start"}), 12000).is_none());
    m.observe(
        &json!({"type":"tool_execution_end","toolCallId":"b"}),
        13000,
    );
    m.observe(&json!({"type":"compaction_start"}), 14000);
    assert!(m.observe(&json!({"type":"turn_start"}), 15000).is_none());
    m.observe(&json!({"type":"compaction_end"}), 16000);
    assert_eq!(
        m.observe(&json!({"type":"turn_start"}), 17000)
            .unwrap()
            .phase,
        Phase::Waiting
    );
    let unmatched = m
        .observe(
            &json!({"type":"message_end","message":{"role":"assistant","stopReason":"stop"}}),
            18000,
        )
        .unwrap();
    assert_eq!(unmatched.phase, Phase::Waiting);
    assert_eq!(unmatched.call_statistics.summary.pending, 1);
    let idle = m.observe(&json!({"type":"agent_settled"}), 19000).unwrap();
    assert_eq!(idle.phase, Phase::Idle);
    assert_eq!(idle.call_statistics.summary.completed, 1);
    assert_eq!(idle.call_statistics.summary.incomplete, 1);
}

#[test]
fn native_first_output_and_typed_stream_observations_use_raw_receipts() {
    for (kind, subtype) in [
        ("text", OutputSubtype::Text),
        ("toolcall", OutputSubtype::Arguments),
    ] {
        let mut m = ReceiptMeasurements::new(20);
        m.observe(&json!({"type":"turn_start"}), 100);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","timestamp":42}}),
            200,
        );
        let update = |kind: &str, index, delta: &str| json!({"type":"message_update","assistantMessageEvent":{"type":kind,"contentIndex":index,"delta":delta}});
        let thinking = m
            .observe(&update("thinking_delta", 0, "visible thinking"), 500)
            .unwrap();
        assert_eq!(thinking.model_output.subtype, Some(OutputSubtype::Thinking));
        assert_eq!(thinking.first_ms, None);
        m.observe(&update("thinking_end", 0, ""), 1000);
        let start = m
            .observe(&update(&format!("{kind}_start"), 1, ""), 1500)
            .unwrap();
        assert_eq!(start.first_ms, None);
        assert_eq!(start.model_output.subtype, None);
        let first = m
            .observe(&update(&format!("{kind}_delta"), 1, "first"), 2500)
            .unwrap();
        assert_eq!(first.first_ms, Some(2400));
        assert_eq!(first.phase, Phase::Streaming);
        assert_eq!(first.model_output.subtype, Some(subtype));
        let end = m
            .observe(&update(&format!("{kind}_end"), 1, ""), 3000)
            .unwrap();
        assert_eq!(end.first_ms, Some(2400));
        assert_eq!(end.model_output.subtype, None);
        let final_event = json!({"type":"message_end","message":{"role":"assistant","timestamp":42,"stopReason":"stop"}});
        let done = m.observe(&final_event, 4000).unwrap();
        assert_eq!(done.call_statistics.summary.answer.first_ms_sum, 2400.0);
        assert_eq!(done.call_statistics.summary.duration_ms_sum, 3900.0);
        assert_eq!(done.call_statistics.summary.completed, 1);
        assert!(m.observe(&final_event, 5000).is_none());
        assert!(m.measurements.statistics.saved().valid());
    }
}

#[test]
fn finishing_before_a_stream_receipt_does_not_record_duration() {
    let update = |kind: &str| json!({"type":"message_update","message":null,"assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":"sample"}});
    let end = json!({"type":"message_end","message":{"role":"assistant","timestamp":42,"stopReason":"stop"}});
    for kind in [
        "text_start",
        "text_delta",
        "text_end",
        "thinking_start",
        "thinking_delta",
        "thinking_end",
        "toolcall_end",
    ] {
        for (finish, duration) in [(199, None), (200, Some(100))] {
            let mut m = ReceiptMeasurements::new(1);
            m.observe(&json!({"type":"turn_start"}), 100);
            m.observe(
                &json!({"type":"message_start","message":{"role":"assistant","timestamp":42}}),
                101,
            );
            if kind == "text_delta" || kind == "text_end" {
                m.observe(&update("text_start"), 150);
            }
            let snapshot = m.observe(&update(kind), 200).unwrap();
            if kind == "text_start" || kind == "thinking_delta" {
                assert_eq!(snapshot.phase, Phase::Streaming, "{kind}");
                assert_eq!(snapshot.first_ms, None, "{kind}");
            }
            m.observe(&end, finish);
            let saved = m.measurements.statistics.saved();
            assert_eq!(saved.summary.completed, 1, "{kind}");
            assert_eq!(saved.records[0].duration_ms, duration, "{kind}");
            assert!(saved.valid(), "{kind}");
        }
    }
}

#[test]
fn foreign_update_disarms_stream_attribution_without_moving_first_output() {
    let mut m = ReceiptMeasurements::new(62);
    m.observe(&json!({"type":"turn_start"}), 10);
    m.observe(
        &json!({"type":"message_start","message":{"role":"assistant","timestamp":42}}),
        11,
    );
    m.observe(&json!({"type":"message_update","assistantMessageEvent":{"type":"text_start","contentIndex":0,"delta":""}}), 12);
    m.observe(&json!({"type":"message_update","message":{"timestamp":99},"assistantMessageEvent":{"type":"text_delta","contentIndex":0,"delta":"foreign"}}), 13);
    let result = m.observe(&json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","contentIndex":0,"delta":"first observed"}}), 14).unwrap();
    assert_eq!(result.first_ms, Some(4));
    assert_eq!(result.model_output.subtype, None);
}
