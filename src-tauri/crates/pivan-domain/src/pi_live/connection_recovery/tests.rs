use super::*;

fn failed() -> Recovery {
    let mut recovery = Recovery::default();
    recovery.input();
    recovery.failure(true);
    recovery.settle(false);
    recovery
}

#[test]
fn wake_requires_authorized_failure_settlement_and_one_write() {
    let mut recovery = Recovery::default();
    recovery.hint(0);
    assert_eq!(recovery.reserve_read(0), None);
    recovery.input();
    recovery.hint(0);
    assert_eq!(recovery.reserve_read(0), None); // Healthy running.
    recovery.failure(true);
    assert_eq!(recovery.reserve_read(0), None); // Pi retry/end is not settlement.
    recovery.settle(false);
    let generation = recovery.reserve_read(1).unwrap();
    assert!(recovery.consume(generation, 2));
    assert!(!recovery.consume(generation, 2));
    recovery.hint(3);
    assert_eq!(recovery.reserve_read(3), None);
}

#[test]
fn offline_restoration_and_late_failure_share_the_original_window() {
    let mut recovery = Recovery::default();
    recovery.input();
    recovery.hint(0);
    // No read while offline; late failure still belongs to the active run at wake.
    recovery.failure(true);
    recovery.settle(false);
    recovery.hint(60_000);
    assert!(recovery.reserve_read(60_000).is_some());
    recovery.hint(GRACE_MS);
    assert!(!recovery.eligible(GRACE_MS + 1));
    assert!(recovery.exhausted(GRACE_MS + 1));
}

#[test]
fn three_uncertain_reads_are_finite_even_across_duplicate_hints() {
    let mut recovery = failed();
    recovery.hint(0);
    for stamp in [0, 5_000, 15_000] {
        assert!(recovery.reserve_read(stamp).is_some());
        recovery.hint(stamp);
    }
    assert!(recovery.exhausted(30_000));
    assert_eq!(recovery.reserve_read(30_000), None);
}

#[test]
fn manual_input_stop_question_and_new_progress_invalidate_a_reserved_effect() {
    for mutation in [
        Recovery::input,
        Recovery::invalidate,
        Recovery::exclude,
        Recovery::progress,
    ] {
        let mut recovery = failed();
        recovery.hint(0);
        let generation = recovery.reserve_read(0).unwrap();
        mutation(&mut recovery);
        assert!(!recovery.consume(generation, 1));
    }
}

#[test]
fn pi_retry_precedes_recovery_and_success_or_abort_stays_idle() {
    let mut recovery = failed();
    recovery.hint(0);
    let stale = recovery.reserve_read(0).unwrap();
    recovery.progress(); // Pi owns its retry.
    assert!(!recovery.consume(stale, 1));
    assert_eq!(recovery.reserve_read(1), None);
    recovery.settle(false); // Successful completion.
    recovery.hint(2);
    assert_eq!(recovery.reserve_read(2), None);
    let mut aborted = failed();
    aborted.settle(true);
    aborted.hint(0);
    assert_eq!(aborted.reserve_read(0), None);
}

#[test]
fn new_operator_input_can_have_a_new_budget_but_old_hints_cannot() {
    let mut recovery = failed();
    recovery.hint(0);
    let generation = recovery.reserve_read(0).unwrap();
    assert!(recovery.consume(generation, 1));
    recovery.input();
    recovery.failure(true);
    recovery.settle(false);
    assert_eq!(recovery.reserve_read(2), None);
    recovery.hint(3);
    assert!(recovery.reserve_read(3).is_some());
}

#[test]
fn a_failed_automatic_attempt_becomes_dormant_with_manual_fallback() {
    let mut recovery = failed();
    recovery.hint(0);
    let generation = recovery.reserve_read(0).unwrap();
    assert!(recovery.consume(generation, 1));
    assert!(!recovery.exhausted(2)); // Acceptance is not a failed or completed run.
    recovery.progress();
    recovery.failure(true);
    recovery.settle(false);
    assert!(recovery.exhausted(3));
    assert!(recovery.reserve_read(3).is_none());
    assert!(!recovery.hint(4));
}

#[test]
fn only_narrow_provider_connection_errors_qualify() {
    for error in [
        "terminated: read ECONNRESET",
        "Codex SSE response headers timed out after 300000ms",
        "fetch failed",
        "socket hang up",
    ] {
        assert!(transient_connection_error(error), "{error}");
    }
    for error in [
        "Command timed out after 120 seconds",
        "authentication failed: ECONNRESET",
        "quota exceeded",
        "invalid API key",
        "Permission denied: network connection",
        "context length exceeded",
        "rate limit",
        "tool execution error",
        "generic timeout",
        "fetch failed: HTTP 401",
        "read ECONNRESET: token expired",
        "network connection: usage limit reached",
    ] {
        assert!(!transient_connection_error(error), "{error}");
    }
}
