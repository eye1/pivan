use super::*;

fn failed() -> Recovery {
    let mut recovery = Recovery::default();
    recovery.input();
    recovery.failure(true);
    recovery.settle(false, 0);
    recovery
}

#[test]
fn needs_a_current_settled_failure_and_a_signal_and_coalesces_writes() {
    let mut recovery = Recovery::default();
    recovery.signal(false);
    assert_eq!(recovery.reserve_read(0, true), None);
    recovery.input();
    recovery.failure(true);
    recovery.signal(false);
    assert_eq!(recovery.reserve_read(0, true), None);
    recovery.settle(false, 1);
    assert_eq!(recovery.reserve_read(1, true), None);
    recovery.signal(false);
    recovery.signal(false);
    assert_eq!(recovery.reserve_read(1, false), None);
    let generation = recovery.reserve_read(1, true).unwrap();
    recovery.signal(false);
    assert_eq!(recovery.reserve_read(1, true), None);
    assert!(!recovery.consume(generation, false));
    assert!(recovery.consume(generation, true));
    assert!(!recovery.consume(generation, true));
    recovery.signal(false);
    assert_eq!(recovery.reserve_read(1, true), None);
}

#[test]
fn indefinite_waiting_and_reentry_after_transient_continuation_failures() {
    let mut recovery = failed();
    let mut stamp = 360_000;
    assert_eq!(recovery.phase(), Phase::Waiting);
    assert_eq!(recovery.reserve_read(stamp, true), None);
    for delay in [15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000] {
        recovery.signal(false);
        let generation = recovery.reserve_read(stamp, true).unwrap();
        assert!(recovery.consume(generation, true));
        recovery.activity();
        recovery.failure(true);
        recovery.settle(false, stamp);
        assert_eq!(recovery.phase(), Phase::Waiting);
        recovery.signal(false);
        assert_eq!(recovery.reserve_read(stamp + delay - 1, true), None);
        stamp += delay;
    }
    let generation = recovery.reserve_read(stamp, true).unwrap();
    assert!(recovery.consume(generation, true));
    recovery.progress();
    recovery.failure(true);
    recovery.settle(false, stamp);
    recovery.signal(false);
    assert_ne!(recovery.reserve_read(stamp, true), None);
}

#[test]
fn lookup_success_during_backoff_does_not_authorize_a_later_attempt() {
    let mut recovery = failed();
    assert!(recovery.lookup_succeeded(0));
    let generation = recovery.reserve_read(0, true).unwrap();
    assert!(recovery.consume(generation, true));
    recovery.failure(true);
    recovery.settle(false, 20);
    assert!(!recovery.lookup_succeeded(INITIAL_DELAY_MS));
    assert_eq!(recovery.reserve_read(MAX_DELAY_MS, true), None);
    assert!(recovery.lookup_succeeded(MAX_DELAY_MS));
    assert!(recovery.reserve_read(MAX_DELAY_MS, true).is_some());
}

#[test]
fn a_real_offline_transition_can_reset_backoff_but_supersedes_a_read() {
    let mut recovery = failed();
    recovery.signal(false);
    let generation = recovery.reserve_read(0, true).unwrap();
    recovery.offline();
    assert!(!recovery.consume(generation, true));
    assert_eq!(recovery.reserve_read(INITIAL_DELAY_MS, true), None);
    recovery.signal(true);
    let generation = recovery.reserve_read(INITIAL_DELAY_MS, true).unwrap();
    assert!(recovery.consume(generation, true));
    recovery.failure(true);
    recovery.settle(false, INITIAL_DELAY_MS);
    recovery.signal(true);
    assert!(recovery.reserve_read(INITIAL_DELAY_MS, true).is_some());
}

#[test]
fn input_stop_progress_retry_nonconnection_and_abort_invalidate_an_effect() {
    for mutation in [
        Recovery::input,
        Recovery::invalidate,
        Recovery::activity,
        Recovery::progress,
        |recovery: &mut Recovery| recovery.failure(false),
        |recovery: &mut Recovery| recovery.settle(true, 1),
    ] {
        let mut recovery = failed();
        recovery.signal(false);
        let generation = recovery.reserve_read(0, true).unwrap();
        mutation(&mut recovery);
        assert!(!recovery.consume(generation, true));
        recovery.signal(false);
        assert_eq!(recovery.reserve_read(1, true), None);
    }
}

#[test]
fn the_last_failure_before_settlement_decides() {
    for (series, waits) in [
        (&[false, true][..], true),
        (&[true, false], false),
        (&[true, false, true], true),
    ] {
        let mut recovery = Recovery::default();
        recovery.input();
        for transient in series {
            recovery.failure(*transient);
        }
        recovery.settle(false, 0);
        recovery.signal(false);
        assert_eq!(
            recovery.reserve_read(0, true).is_some(),
            waits,
            "{series:?}"
        );
        if !waits {
            recovery.failure(true);
            recovery.settle(false, 0);
            assert_eq!(recovery.phase(), Phase::Active, "{series:?}");
        }
    }
}

#[test]
fn another_failure_in_a_continuation_still_backs_off_and_supersedes_a_check() {
    let mut recovery = failed();
    recovery.signal(false);
    let generation = recovery.reserve_read(0, true).unwrap();
    assert!(recovery.consume(generation, true));
    recovery.failure(false);
    recovery.failure(true);
    recovery.settle(false, 0);
    recovery.signal(false);
    assert_eq!(recovery.reserve_read(INITIAL_DELAY_MS - 1, true), None);
    let generation = recovery.reserve_read(INITIAL_DELAY_MS, true).unwrap();
    recovery.failure(false);
    assert!(!recovery.consume(generation, true));
}

#[test]
fn only_narrow_provider_connection_errors_qualify() {
    for error in [
        "terminated: read ECONNRESET",
        "Codex SSE response headers timed out after 300000ms",
        "fetch failed",
        "socket hang up",
        "stream ended before message_stop (relay failure: read ECONNRESET, capture incomplete, native retries denied 2)",
        "connection lost before a response (getaddrinfo ENOTFOUND api.anthropic.com)",
        "OpenAI request failed: fetch failed (getaddrinfo EAI_AGAIN api.openai.com)",
        "connection closed (write EPIPE)",
        "WebSocket error",
        "WebSocket idle timeout after 300000ms",
        "terminated: other side closed (UND_ERR_SOCKET)",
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
        "fetch failed: HTTP/1.1 503 {\"error\":\"service unavailable\"}",
        "503 {\"error\":\"upstream connection closed\"}",
        "fetch failed: statusCode: 404",
        "Command timed out: read ETIMEDOUT",
        "Tool execution error: connection lost",
        "Policy denied: stream ended before message_stop (native retries denied 2)",
        "WebSocket closed 1012",
        "WebSocket closed 1000",
        "terminated",
        "This operation was aborted",
        "WebSocket error: usage limit reached",
    ] {
        assert!(!transient_connection_error(error), "{error}");
    }
}
