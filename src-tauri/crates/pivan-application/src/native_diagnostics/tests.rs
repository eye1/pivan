use super::*;
use std::collections::VecDeque;

struct Fixture {
    observations: VecDeque<Result<Vec<Row>, String>>,
    signals: Vec<u32>,
    signal_ok: bool,
    waits: usize,
}
impl PiChildCleanup for Fixture {
    fn rows(&mut self) -> Result<Vec<Row>, String> {
        self.observations
            .pop_front()
            .expect("unexpected observation")
    }
    fn signal(&mut self, pid: u32) -> bool {
        self.signals.push(pid);
        self.signal_ok
    }
    fn wait(&mut self, duration: Duration) {
        assert_eq!(duration, Duration::from_millis(50));
        self.waits += 1;
    }
}
fn row(pid: u32, ppid: u32, command: &str) -> Row {
    Row {
        pid,
        ppid,
        command: command.into(),
        elapsed_seconds: None,
        stat: "S".into(),
    }
}
fn fixture(observations: Vec<Result<Vec<Row>, String>>) -> Fixture {
    Fixture {
        observations: observations.into(),
        signals: vec![],
        signal_ok: true,
        waits: 0,
    }
}

#[test]
fn fresh_rows_reject_stale_foreign_or_changed_command_and_preserve_exact_result() {
    let mut f = fixture(vec![
        Ok(vec![
            row(2, 99, "pi"),
            row(3, 10, "sleep"),
            row(4, 10, "pi"),
        ]),
        Ok(vec![]),
    ]);
    let result = cleanup_stale_pi_rpc_children(&mut f, 10, vec![3, 2, 2, 1]).unwrap();
    assert!(f.signals.is_empty());
    // Legacy no-op still waits and observes once; do not optimize it away.
    assert_eq!(f.waits, 1);
    assert_eq!(
        serde_json::to_value(result).unwrap(),
        serde_json::json!({
            "inspectedPids": [1,2,3], "candidatePids": [], "signaledPids": [], "remainingPids": [],
            "beforeCount": 0, "signaledCount": 0, "remainingCount": 0
        })
    );
}

#[test]
fn failed_initial_probe_never_signals_and_failed_later_probe_keeps_partial_effects() {
    let mut f = fixture(vec![Err("ps unavailable".into())]);
    assert_eq!(
        cleanup_stale_pi_rpc_children(&mut f, 10, vec![2])
            .err()
            .unwrap(),
        "ps unavailable"
    );
    assert!(f.signals.is_empty());
    assert_eq!(f.waits, 0);
    let mut f = fixture(vec![
        Ok(vec![row(2, 10, "pi")]),
        Err("second probe failed".into()),
    ]);
    assert_eq!(
        cleanup_stale_pi_rpc_children(&mut f, 10, vec![2])
            .err()
            .unwrap(),
        "second probe failed"
    );
    assert_eq!(f.signals, [2]);
    assert_eq!(f.waits, 1);
}

#[test]
fn signal_failure_and_surviving_child_are_truthful_and_waits_are_bounded() {
    let rows = vec![row(2, 10, "pi"), row(2, 10, "pi")];
    let mut f = fixture(vec![Ok(rows); 11]);
    f.signal_ok = false;
    let result = cleanup_stale_pi_rpc_children(&mut f, 10, vec![2, 2]).unwrap();
    assert_eq!(f.signals, [2]);
    assert_eq!(f.waits, 10);
    assert_eq!(result.candidate_pids, [2]);
    assert!(result.signaled_pids.is_empty());
    assert_eq!(result.remaining_pids, [2]);
    assert_eq!(
        (
            result.before_count,
            result.signaled_count,
            result.remaining_count
        ),
        (1, 0, 1)
    );
}

#[test]
fn replacement_foreign_child_is_not_counted_as_remaining() {
    let mut f = fixture(vec![
        Ok(vec![row(2, 10, "pi")]),
        Ok(vec![row(2, 99, "pi"), row(3, 10, "pi")]),
    ]);
    let result = cleanup_stale_pi_rpc_children(&mut f, 10, vec![2]).unwrap();
    assert_eq!(result.signaled_pids, [2]);
    assert!(result.remaining_pids.is_empty());
    assert_eq!(f.waits, 1);
}
