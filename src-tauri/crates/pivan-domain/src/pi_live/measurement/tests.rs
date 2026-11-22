use super::*;

#[test]
fn changed_output_meaning_does_not_mix_delivery_populations_or_reset_first_calls() {
    let mut m = Measurements::default();
    m.start(0);
    m.set_output_rate_basis(OutputRateBasis::NativeDelivery);
    m.model_start(1, OutputSubtype::Text, 0);
    m.model_delta(10, OutputSubtype::Text, 0, "abc", str::len);
    m.model_delta(20, OutputSubtype::Text, 0, "def", str::len);
    m.model_end(30, OutputSubtype::Text, 0);
    m.first_output(10);
    m.finish_outcome(40, Some(9999.0), Outcome::Completed);
    m.start(50);
    m.set_output_rate_basis(OutputRateBasis::GenerationUnavailable);
    assert!(m.current_snapshot(50).model_output.decode.is_none());
    m.model_start(51, OutputSubtype::Arguments, 0);
    m.model_delta(60, OutputSubtype::Arguments, 0, "123", str::len);
    m.model_delta(61, OutputSubtype::Arguments, 0, "456789", str::len);
    m.model_end(70, OutputSubtype::Arguments, 0);
    m.first_output(60);
    m.finish_outcome(80, None, Outcome::Cancelled);
    m.late_usage(Some(9999.0));
    let s = m.current_snapshot(80);
    let d = s.model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (6, 1));
    assert_eq!(d.coverage.as_deref(), Some("partial"));
    assert_eq!(
        s.model_output.rate_basis,
        OutputRateBasis::GenerationUnavailable
    );
    assert_eq!(s.call_statistics.summary.calls, 2);
    assert_eq!(
        m.current_snapshot(80).model_output.decode.unwrap().tokens,
        6
    );
    m.start(90);
    m.set_output_rate_basis(OutputRateBasis::NativeDelivery);
    assert!(m.current_snapshot(90).model_output.decode.is_none());
    m.model_start(91, OutputSubtype::Text, 0);
    m.model_delta(100, OutputSubtype::Text, 0, "one", str::len);
    m.model_delta(200, OutputSubtype::Text, 0, "two", str::len);
    let d = m.current_snapshot(200).model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (3, 100));
    m.reset();
    assert_eq!(
        m.current_snapshot(200).model_output.rate_basis,
        OutputRateBasis::Unknown
    );
}

#[test]
fn upstream_pairs_use_source_receipts_not_pipe_spacing_and_exclude_thinking() {
    let mut m = Measurements::default();
    m.start(0);
    m.set_output_rate_basis(OutputRateBasis::UpstreamStream);
    m.first_output(1);
    for (kind, index, first, last, initial, delta) in [
        (OutputSubtype::Text, 0, 1000, 4000, "abc", "123456"),
        (OutputSubtype::Arguments, 1, 8000, 9000, "{", "1234"),
    ] {
        m.model_start(1, kind, index);
        m.model_delta_at(1, first, kind, index, initial, str::len);
        m.model_delta_at(1, last, kind, index, delta, str::len);
        m.model_end(1, kind, index);
        m.model_thinking(1, true);
    }
    let s = m.current_snapshot(1);
    let d = s.model_output.decode.unwrap();
    assert_eq!(d.basis, "upstreamChunks");
    assert_eq!((d.tokens, d.elapsed_ms), (10, 4000));
    assert_eq!(s.first_ms, Some(1));
    assert_eq!(s.elapsed_ms, 1); // A buffered native receipt must not compress the source interval.
}

#[test]
fn same_source_chunk_never_gains_time_from_native_processing_and_rollback_fails_closed() {
    let mut m = Measurements::default();
    m.start(0);
    m.set_output_rate_basis(OutputRateBasis::UpstreamStream);
    m.first_output(1);
    m.model_start(1, OutputSubtype::Text, 0);
    m.model_delta_at(10, 1000, OutputSubtype::Text, 0, "abc", str::len);
    m.model_delta_at(5000, 1000, OutputSubtype::Text, 0, "def", str::len);
    assert!(m.current_snapshot(5000).model_output.decode.is_none());
    m.model_delta_at(6000, 2000, OutputSubtype::Text, 0, "ghi", str::len);
    let d = m.current_snapshot(6000).model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (3, 1000)); // All first-chunk tokens were excluded.
    m.model_delta_at(7000, 1999, OutputSubtype::Text, 0, "bad", str::len);
    let s = m.current_snapshot(7000);
    assert!(s.model_output.decode.is_none());
    assert!(!s.model_output.complete);
    assert_eq!(s.call_statistics.summary.calls, 1);
}

#[test]
fn decode_pairs_exclude_initial_population_gaps_and_end_tail_without_tokenizer_work() {
    use std::cell::Cell;
    let calls = Cell::new(0);
    let tokenize = |s: &str| {
        calls.set(calls.get() + 1);
        s.len()
    };
    let mut m = Measurements::default();
    m.start(0);
    m.model_start(100, OutputSubtype::Text, 0);
    m.model_delta(1000, OutputSubtype::Text, 0, "12345", tokenize);
    assert!(m.current_snapshot(1000).model_output.decode.is_none());
    m.model_delta(1500, OutputSubtype::Text, 0, "6789", tokenize);
    m.model_delta(2000, OutputSubtype::Text, 0, "abcdef", tokenize);
    let d = m.current_snapshot(8000).model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (10, 1000));
    m.model_end(9000, OutputSubtype::Text, 0);
    m.model_end(9000, OutputSubtype::Text, 0);
    m.model_thinking(10000, true);
    m.model_start(11000, OutputSubtype::Arguments, 2);
    m.model_delta(12000, OutputSubtype::Arguments, 2, "first", tokenize);
    m.model_delta(
        15000,
        OutputSubtype::Arguments,
        2,
        &"a".repeat(30),
        tokenize,
    );
    m.finish_outcome(20000, None, Outcome::Cancelled);
    m.finish_outcome(21000, None, Outcome::Cancelled);
    m.late_usage(Some(99999.0));
    let s = m.current_snapshot(30000);
    let d = s.model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (40, 4000));
    assert!(s.model_output.complete);
    assert_eq!(s.model_output.active_tokens, 0);
    assert_eq!(calls.get(), 5);
}

#[test]
fn decode_bursts_do_not_poison_later_measurable_spans_and_reset_clears_pairs() {
    let mut m = Measurements::default();
    m.start(0);
    m.model_start(0, OutputSubtype::Arguments, 0);
    m.model_delta(1, OutputSubtype::Arguments, 0, &"a".repeat(50), str::len);
    m.model_delta(1, OutputSubtype::Arguments, 0, "more", str::len);
    m.model_end(5000, OutputSubtype::Arguments, 0);
    assert!(m.current_snapshot(5000).model_output.decode.is_none());
    m.model_start(6000, OutputSubtype::Text, 1);
    m.model_delta(6000, OutputSubtype::Text, 1, "first", str::len);
    m.model_delta(6000, OutputSubtype::Text, 1, "same", str::len);
    m.model_delta(6001, OutputSubtype::Text, 1, "x", str::len);
    let d = m.current_snapshot(10000).model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (1, 1)); // no cap or extrapolation
    m.finish_outcome(10000, None, Outcome::Failed);
    assert!(m.current_snapshot(10000).model_output.complete);
    m.reset();
    assert!(m.current_snapshot(11000).model_output.decode.is_none());
}

#[test]
fn decode_many_unicode_spans_keep_bounded_state_and_existing_estimator_call_count() {
    use std::cell::Cell;
    let actual = Cell::new(0);
    let reference = Cell::new(0);
    let mut m = Measurements::default();
    m.start(0);
    let unicode = "世界🙂".repeat(1000);
    for index in 0..205 {
        let mut block = String::new();
        let mut sealed = 0;
        m.model_start(index * 10, OutputSubtype::Arguments, index);
        for (offset, delta) in [(1, unicode.as_str()), (3, " more")] {
            append_tokens(&mut block, &mut sealed, delta, |s| {
                reference.set(reference.get() + 1);
                s.chars().count()
            });
            m.model_delta(
                index * 10 + offset,
                OutputSubtype::Arguments,
                index,
                delta,
                |s| {
                    actual.set(actual.get() + 1);
                    s.chars().count()
                },
            );
            assert!(m.model_block.len() <= BLOCK_BYTES);
        }
        m.model_end(index * 10 + 9, OutputSubtype::Arguments, index);
        assert!(m.decode_span.is_none());
    }
    let d = m.current_snapshot(3000).model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (205 * 5, 205 * 2));
    assert_eq!(actual.get(), reference.get());
}

#[test]
fn decode_recovers_on_later_block_after_decreasing_estimate() {
    let mut m = Measurements::default();
    m.start(0);
    m.model_start(10, OutputSubtype::Text, 0);
    m.model_delta(100, OutputSubtype::Text, 0, "a", |_| 5);
    m.model_delta(200, OutputSubtype::Text, 0, "b", |_| 4);
    assert!(m.current_snapshot(200).model_output.decode.is_none());
    m.model_end(300, OutputSubtype::Text, 0);
    m.model_start(400, OutputSubtype::Arguments, 1);
    m.model_delta(500, OutputSubtype::Arguments, 1, "first", str::len);
    m.model_delta(700, OutputSubtype::Arguments, 1, " more", str::len);
    let output = m.current_snapshot(700).model_output;
    assert!(
        !output.complete,
        "whole-population coverage stays incomplete"
    );
    let decode = output.decode.expect("later independent pair must recover");
    assert_eq!((decode.tokens, decode.elapsed_ms), (5, 200));
}

#[test]
fn recovery_discards_prior_pairs_and_never_reuses_contaminated_block() {
    let mut m = Measurements::default();
    m.start(0);
    m.model_start(10, OutputSubtype::Text, 0);
    m.model_delta(20, OutputSubtype::Text, 0, "a", str::len);
    m.model_delta(30, OutputSubtype::Text, 0, "bc", str::len);
    m.model_end(40, OutputSubtype::Text, 0);
    assert_eq!(
        m.current_snapshot(40).model_output.decode.unwrap().tokens,
        2
    );
    m.model_start(50, OutputSubtype::Text, 1);
    m.model_delta(60, OutputSubtype::Text, 1, "a", |_| 5);
    m.model_delta(70, OutputSubtype::Text, 1, "b", |_| 4);
    m.model_delta(80, OutputSubtype::Text, 1, "c", |_| 9);
    assert!(m.current_snapshot(80).model_output.decode.is_none());
    m.model_end(90, OutputSubtype::Text, 1);
    m.model_start(100, OutputSubtype::Arguments, 2);
    m.model_delta(110, OutputSubtype::Arguments, 2, "x", str::len);
    m.model_delta(130, OutputSubtype::Arguments, 2, "yz", str::len);
    let d = m.current_snapshot(130).model_output.decode.unwrap();
    assert_eq!(
        (d.tokens, d.elapsed_ms, d.coverage.as_deref()),
        (2, 20, Some("partial"))
    );
    m.finish_outcome(140, None, Outcome::Cancelled);
    m.finish_outcome(150, None, Outcome::Cancelled);
    let d = m.current_snapshot(150).model_output.decode.unwrap();
    assert_eq!((d.tokens, d.elapsed_ms), (2, 20));
}

#[test]
fn repeated_declines_discard_measurable_intervals_and_allow_known_zero_afterward() {
    let mut m = Measurements::default();
    m.start(0);
    for index in 0..2 {
        let t = index * 100;
        m.model_start(t + 1, OutputSubtype::Text, index);
        m.model_delta(t + 2, OutputSubtype::Text, index, "a", |_| 5);
        m.model_delta(t + 12, OutputSubtype::Text, index, "b", |_| 8);
        let d = m.current_snapshot(t + 12).model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (3, 10));
        m.model_delta(t + 22, OutputSubtype::Text, index, "c", |_| 4);
        assert!(m.current_snapshot(t + 22).model_output.decode.is_none());
        m.model_end(t + 23, OutputSubtype::Text, index);
    }
    m.model_start(201, OutputSubtype::Arguments, 2);
    m.model_delta(202, OutputSubtype::Arguments, 2, "a", |_| 1);
    m.model_delta(212, OutputSubtype::Arguments, 2, "b", |_| 1);
    let d = m.current_snapshot(212).model_output.decode.unwrap();
    assert_eq!(
        (d.tokens, d.elapsed_ms, d.coverage.as_deref()),
        (0, 10, Some("partial"))
    );
}

#[test]
fn recovery_can_begin_in_a_later_attempt_without_recounting() {
    let mut m = Measurements::default();
    m.start(0);
    m.model_start(1, OutputSubtype::Text, 0);
    m.model_delta(2, OutputSubtype::Text, 0, "x", |_| 4);
    m.model_delta(3, OutputSubtype::Text, 0, "y", |_| 3);
    m.finish_outcome(4, None, Outcome::Failed);
    assert!(m.current_snapshot(4).model_output.decode.is_none());
    m.start(10);
    m.model_start(11, OutputSubtype::Text, 0);
    m.model_delta(12, OutputSubtype::Text, 0, "hello", str::len);
    m.model_delta(22, OutputSubtype::Text, 0, " world", str::len);
    m.model_end(23, OutputSubtype::Text, 0);
    m.finish_outcome(24, None, Outcome::Completed);
    let output = m.current_snapshot(24).model_output;
    assert!(!output.complete);
    assert_eq!(output.finalized_attempts, 2);
    let decode = output.decode.unwrap();
    assert_eq!((decode.tokens, decode.elapsed_ms), (6, 10));
    assert_eq!(decode.coverage.as_deref(), Some("partial"));
}

#[test]
fn decode_estimator_zero_is_known_but_decrease_and_bad_boundaries_fail_closed() {
    for case in 0..6 {
        let mut m = Measurements::default();
        m.start(0);
        m.model_start(10, OutputSubtype::Text, 0);
        m.model_delta(100, OutputSubtype::Text, 0, "a", |_| 5);
        match case {
            0 => m.model_delta(200, OutputSubtype::Text, 0, "b", |_| 5),
            1 => m.model_delta(200, OutputSubtype::Text, 0, "b", |_| 4),
            2 => m.model_delta(90, OutputSubtype::Text, 0, "b", |_| 6),
            3 => m.model_start(200, OutputSubtype::Arguments, 1),
            4 => m.model_thinking(200, true),
            _ => m.model_delta(200, OutputSubtype::Text, 1, "b", |_| 6),
        }
        let s = m.current_snapshot(300);
        assert_eq!(s.model_output.complete, case == 0, "case {case}");
        if case == 0 {
            let d = s.model_output.decode.unwrap();
            assert_eq!((d.tokens, d.elapsed_ms), (0, 100));
        }
    }
}

#[test]
fn model_output_is_bounded_chunk_independent_disjoint_and_survives_record_eviction() {
    let mut m = Measurements {
        generation: 5,
        ..Default::default()
    };
    let content = "世界🙂".repeat(1000);
    for attempt in 0..205 {
        m.start(attempt * 100);
        m.model_start(attempt * 100, OutputSubtype::Arguments, 0);
        let text = if attempt == 0 {
            content.as_str()
        } else {
            "repeat"
        };
        for chunk in text.chars() {
            m.model_delta(
                attempt * 100,
                OutputSubtype::Arguments,
                0,
                &chunk.to_string(),
                |s| s.chars().count(),
            );
            assert!(m.model_block.len() <= BLOCK_BYTES);
        }
        assert_eq!(m.model_output.active_tokens, text.chars().count());
        m.finish_outcome(attempt * 100 + 1, None, Outcome::Cancelled);
        assert_eq!(m.model_output.active_tokens, 0);
    }
    assert!(m.model_output.complete);
    assert_eq!(
        m.model_output.finalized_tokens,
        content.chars().count() + 204 * 6
    );
    assert_eq!(m.model_output.finalized_attempts, 205);
    assert_eq!(m.statistics.saved().records.len(), 200);
    let before = m.current_snapshot(21000).model_output;
    let after = m.current_snapshot(22000).model_output;
    assert_eq!(before.finalized_tokens, after.finalized_tokens);
    m.reset();
    assert_eq!(m.current_snapshot(23000).model_output.finalized_tokens, 0);
}

#[test]
fn attachment_projection_is_read_only_and_identity_bound() {
    let mut measurements = Measurements {
        generation: 1,
        ..Default::default()
    };
    measurements.start(10);
    measurements.text_start(15, 0);
    measurements.text_delta(20, 0, "observed", |_| 2);
    measurements.text_end(30, 0);
    measurements.finish(40, Some(8.0), true);
    let published = measurements.snapshot(40);
    let revision = measurements.statistics.revision;
    let first = measurements.current_snapshot(50);
    let second = measurements.current_snapshot(60);
    assert_eq!(first.sequence, published.sequence);
    assert_eq!(second.sequence, published.sequence);
    assert_eq!(second.call_statistics.summary.calls, 1);
    assert_eq!(second.call_statistics.summary.output_tokens_sum, 8.0);
    assert_eq!(measurements.statistics.revision, revision);
    measurements.reset();
    assert_ne!(
        measurements.current_snapshot(70).generation,
        first.generation
    );
    assert_eq!(
        measurements
            .current_snapshot(70)
            .call_statistics
            .summary
            .calls,
        0
    );
}

#[test]
fn thinking_changes_first_but_not_matched_answer_speed() {
    for delay in [0, 10_000] {
        let mut m = Measurements::default();
        m.start(0);
        m.thinking(100);
        assert_eq!(m.current_snapshot(100).first_ms, None);
        assert!(m
            .current_snapshot(100)
            .samples
            .iter()
            .all(|s| s.tokens == 0));
        m.text_start(500 + delay, 0);
        m.text_delta(1000 + delay, 0, "answer", |_| 20);
        m.text_delta(2000 + delay, 0, " more", |_| 40);
        m.text_end(3000 + delay, 0);
        m.thinking(4000 + delay);
        m.text_start(7500 + delay, 2);
        m.text_delta(8000 + delay, 2, " end", |_| 20);
        m.text_end(9000 + delay, 2);
        m.finish(10_000 + delay, Some(900.0), true);
        let s = m.current_snapshot(10_000 + delay);
        let completed = s.completed.unwrap();
        assert_eq!(completed.answer.unwrap().first_ms, Some(1000 + delay));
        let text = completed.text.unwrap();
        assert_eq!(text.output_ms, 4000);
        assert_eq!(text.output_tokens, Some(60.0));
        assert_eq!(
            s.call_statistics.summary.answer.first_ms_sum,
            (1000 + delay) as f64
        );
        assert_eq!(s.call_statistics.summary.text.output_ms_sum, 4000.0);
        assert_eq!(s.call_statistics.summary.text.output_tokens_sum, 60.0);
        assert_eq!(s.call_statistics.summary.answer.output_tokens_sum, 0.0);
        assert!(m.statistics.saved().valid());
    }
}

#[test]
fn thinking_only_and_legacy_do_not_supply_answer_rates_or_first() {
    let mut m = Measurements::default();
    m.start(0);
    m.thinking(1000);
    m.finish(6000, Some(500.0), true);
    assert_eq!(m.statistics.summary.answer, Default::default());
    let mut legacy = m.statistics.saved();
    legacy.summary.first_ms_sum = 4000.0;
    legacy.summary.first_measured_count = 1;
    legacy.records[0].first_ms = Some(4000);
    legacy.records[0].answer = None;
    let mut fresh = Measurements {
        generation: 2,
        ..Default::default()
    };
    assert!(fresh.statistics.restore(legacy));
    fresh.start(10_000);
    fresh.text_start(11_000, 0);
    fresh.text_delta(12_000, 0, "text", |_| 10);
    fresh.text_end(12_500, 0);
    fresh.finish(13_000, Some(700.0), true);
    assert_eq!(fresh.statistics.summary.answer.first_ms_sum, 2000.0);
    assert_eq!(fresh.statistics.summary.answer.first_measured_count, 1);
    assert_eq!(fresh.statistics.summary.text.output_tokens_sum, 10.0);
}

#[test]
fn response_average_includes_wait_and_excludes_following_tools() {
    let mut m = Measurements::default();
    m.start(0);
    m.text_start(1000, 0);
    m.text_delta(2000, 0, "hello", |_| 1);
    m.start(3000); // duplicate does not reset
    m.text_delta(4000, 0, " world", |_| 2);
    m.text_end(4000, 0);
    let s = m.snapshot(4500);
    assert_eq!(s.first_ms, Some(2000));
    assert_eq!(s.elapsed_ms - s.last_ms.unwrap(), 500);
    m.finish(5000, Some(100.0), true);
    m.pause(Phase::Tools);
    let s = m.snapshot(15000);
    let last = s.completed.unwrap();
    assert_eq!(
        last.output_tokens.unwrap() / (last.duration_ms as f64 / 1000.0),
        20.0
    );
    assert!(s.samples.is_empty());
    assert_eq!(s.phase, Phase::Tools);
}

#[test]
fn retries_and_invalid_or_hidden_usage_never_join_attempts() {
    let mut m = Measurements::default();
    m.start(0);
    m.text_start(1000, 0);
    m.text_delta(2000, 0, "partial", |_| 2);
    m.retry(Some(1), Some(1000), true);
    m.finish(4000, Some(200.0), true);
    assert!(m.snapshot(4000).completed.is_none());
    m.start(5000);
    m.finish(10000, Some(100.0), true); // hidden reasoning, no visible output
    let s = m.snapshot(10000);
    assert_eq!(s.completed.unwrap().duration_ms, 5000);
    assert_eq!(s.first_ms, None);
    assert!(!s.rate_limited);
    m.start(11000);
    m.finish(11000, Some(f64::NAN), true);
    assert!(m.snapshot(11000).completed.unwrap().output_tokens.is_none());
    m.start(12000);
    m.finish(13000, Some(0.0), true);
    assert_eq!(
        m.snapshot(13000).completed.unwrap().output_tokens,
        Some(0.0)
    );
}

#[test]
fn unavailable_tokenizer_preserves_timing_without_fake_zero_estimate() {
    let mut m = Measurements::default();
    m.start(0);
    m.output_without_estimate(2000);
    let s = m.snapshot(2500);
    assert_eq!(s.first_ms, Some(2000));
    assert!(s.samples.is_empty());
    m.finish(5000, Some(100.0), true);
    assert_eq!(
        m.snapshot(5000).completed.unwrap().output_tokens,
        Some(100.0)
    );
}

#[test]
fn matching_blocks_sum_time_and_counts_not_gaps_or_arguments() {
    let mut m = Measurements::default();
    m.start(0);
    m.first_output(50); // independent tool-argument First
    m.text_start(100, 0);
    m.text_start(200, 0); // duplicate cannot restart
    m.text_delta(350, 0, "one", str::len);
    m.text_end(400, 0);
    m.text_end(450, 0); // duplicate cannot add time
    m.thinking(500);
    m.first_output(900); // arguments do not contribute tokens/time
    m.text_start(1000, 2);
    m.text_delta(1100, 2, "two", str::len);
    m.text_end(1200, 2);
    m.finish(1300, Some(999.0), true);
    let text = &m.statistics.summary.text;
    assert_eq!(text.output_ms_sum, 500.0);
    assert_eq!(text.output_tokens_sum, 6.0);
    assert_eq!(text.rate_measured_count, 1);
    assert_eq!(m.statistics.summary.answer.first_ms_sum, 50.0);
    assert_eq!(m.statistics.summary.answer.output_ms_sum, 0.0);
    assert!(m.statistics.saved().valid());
}

#[test]
fn empty_block_is_measured_zero_but_missing_and_malformed_are_unavailable() {
    for case in 0..9 {
        let mut m = Measurements::default();
        m.start(0);
        if case != 1 {
            m.text_start(100, 0);
        }
        match case {
            0 => {} // measured empty block
            1 => m.text_delta(200, 0, "outside", str::len),
            2 => m.text_start(200, 1), // overlap
            3 => m.text_delta(90, 0, "backwards", str::len),
            4 => m.thinking(200), // missing end before exclusion
            5 => m.output_without_estimate(200),
            6 => m.text_delta(200, 1, "foreign", str::len),
            8 => {
                m.text_start(200, 0);
                m.text_delta(150, 0, "backwards after duplicate", str::len);
            }
            _ => m.text_delta(200, 0, "unfinished", str::len),
        }
        if case != 7 {
            m.text_end(400, 0);
        }
        m.finish(500, Some(99.0), true);
        assert_eq!(
            m.statistics.summary.text.rate_measured_count,
            u64::from(case == 0)
        );
        assert_eq!(m.statistics.summary.text.output_tokens_sum, 0.0);
        assert!(m.statistics.saved().valid(), "case {case}");
    }
}

#[test]
fn interrupt_reset_and_tool_only_cannot_publish_text_rate() {
    let mut m = Measurements::default();
    m.start(0);
    m.text_start(100, 0);
    m.text_delta(200, 0, "partial", str::len);
    m.pause_at(300, Phase::Tools, Outcome::Interrupted);
    assert!(m.completed.is_none());
    assert_eq!(m.statistics.summary.text.rate_measured_count, 0);
    m.start(400);
    m.first_output(450);
    m.finish(600, Some(500.0), true);
    assert_eq!(m.statistics.summary.answer.first_ms_sum, 250.0); // interrupted 200 + tool-only 50
    assert_eq!(m.statistics.summary.text.rate_measured_count, 0);
    m.reset();
    m.start(700);
    m.text_end(800, 0);
    m.finish(900, None, true);
    assert_eq!(m.statistics.summary.text.rate_measured_count, 0);
}

#[test]
fn bounded_samples_content_and_out_of_order_clock() {
    let mut m = Measurements::default();
    m.start(0);
    m.text_start(1, 0);
    m.text_delta(1, 0, "", str::len);
    assert_eq!(m.snapshot(1).first_ms, None);
    for now in 2..20000 {
        m.text_delta(now, 0, "世界🙂", str::len);
    }
    assert!(m.block.len() <= BLOCK_BYTES);
    assert!(m.samples.len() <= 53);
    let last = m.last;
    m.text_delta(100, 0, "old", str::len);
    assert_eq!(m.last, last);
    m.finish(20000, Some(9.0), false);
    assert!(m.snapshot(20000).completed.is_none());
}
