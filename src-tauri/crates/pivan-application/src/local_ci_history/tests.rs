use super::*;
#[derive(Default)]
struct Storage {
    sequence: u64,
    fail: bool,
    lines: Vec<String>,
}
impl HistoryAppend for Storage {
    fn next_sequence(&mut self) -> u64 {
        self.sequence += 1;
        self.sequence
    }
    fn append(&mut self, _: &str, _: &str, line: &str) -> Result<(), String> {
        if self.fail {
            Err("storage unavailable".into())
        } else {
            self.lines.push(line.into());
            Ok(())
        }
    }
}
fn observation(state: &str) -> LocalCiHistoryObservation {
    LocalCiHistoryObservation {
        workspace_root: "/fixture".into(),
        timestamp: "2026-09-23T00:00:00Z".into(),
        monitor_stage: "runner-exit".into(),
        state: state.into(),
        summary: "fixture".into(),
        failing_checks: vec![],
        diagnostic: Some("é".repeat(5000)),
    }
}
#[test]
fn failed_append_neither_arms_nor_clears_recovery_but_consumes_sequence() {
    let mut latch = HashSet::new();
    let mut storage = Storage {
        fail: true,
        ..Storage::default()
    };
    assert!(record(
        &observation("failed"),
        "/fixture",
        "session",
        &mut latch,
        &mut storage
    )
    .is_err());
    assert!(latch.is_empty());
    storage.fail = false;
    assert_eq!(
        record(
            &observation("passed"),
            "/fixture",
            "session",
            &mut latch,
            &mut storage
        ),
        Ok(false)
    );
    assert_eq!(
        record(
            &observation("failed"),
            "/fixture",
            "session",
            &mut latch,
            &mut storage
        ),
        Ok(true)
    );
    storage.fail = true;
    assert!(record(
        &observation("passed"),
        "/fixture",
        "session",
        &mut latch,
        &mut storage
    )
    .is_err());
    assert!(latch.contains("/fixture"));
    storage.fail = false;
    assert_eq!(
        record(
            &observation("passed"),
            "/fixture",
            "session",
            &mut latch,
            &mut storage
        ),
        Ok(true)
    );
    assert!(latch.is_empty());
    assert_eq!(storage.sequence, 4);
    let lines: Vec<serde_json::Value> = storage
        .lines
        .iter()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(lines[0]["eventId"], "session-000002");
    assert_eq!(lines[1]["eventId"], "session-000004");
    assert_eq!(
        lines[1]["diagnostic"].as_str().unwrap().chars().count(),
        4000
    );
}
#[test]
fn workspaces_and_sessions_do_not_share_recovery_and_errors_are_occurrences() {
    let mut latch = HashSet::new();
    let mut storage = Storage::default();
    for _ in 0..2 {
        assert_eq!(
            record(
                &observation("unavailable"),
                "/a",
                "one",
                &mut latch,
                &mut storage
            ),
            Ok(true)
        );
    }
    assert_eq!(
        record(
            &observation("passed"),
            "/b",
            "one",
            &mut latch,
            &mut storage
        ),
        Ok(false)
    );
    assert_eq!(
        record(
            &observation("pending"),
            "/a",
            "one",
            &mut latch,
            &mut storage
        ),
        Ok(false)
    );
    assert_eq!(
        record(
            &observation("passed"),
            "/a",
            "two",
            &mut HashSet::new(),
            &mut storage
        ),
        Ok(false)
    );
    assert_eq!(storage.lines.len(), 2);
    assert_eq!(
        record(
            &observation("passed"),
            "/a",
            "one",
            &mut latch,
            &mut storage
        ),
        Ok(true)
    );
    assert_eq!(
        record(
            &observation("passed"),
            "/a",
            "one",
            &mut latch,
            &mut storage
        ),
        Ok(false)
    );
}
