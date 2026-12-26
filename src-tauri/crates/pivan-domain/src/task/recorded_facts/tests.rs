use super::*;

fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

#[test]
fn reports_each_saved_pr_and_sums_runner_time_across_attempts() {
    let board = json(
        r#"{"schemaVersion": 1, "repositories": [
        {"pullRequests": [{
            "number": 12, "url": "https://github.com/o/r/pull/12", "state": "merged", "ci": "success",
            "changeSize": {
                "schemaVersion": 1, "categories": [
                    {"label": "Production", "files": 1, "linesAdded": 8, "linesRemoved": 1, "charsAdded": 119, "charsRemoved": 16},
                    {"label": "Tests", "files": 2, "linesAdded": 10, "linesRemoved": 0, "charsAdded": 200, "charsRemoved": 0}
                ],
                "fallback": {"used": true}, "truncated": true
            },
            "ciTime": {"runs": [{"runners": [{"seconds": 55}, {"seconds": 65}]}, {"runners": [{"seconds": 330}]}]}
        }]},
        {"pullRequests": [{"number": 3, "url": "https://github.com/o/else/pull/3", "state": "open"}]}
    ]}"#,
    );
    let friction = "### 2026-12-20 09:00 — Resolved\n- Processed: 2026-12-22 · parked\n\
                    ~~~md\n### 2026-12-20 10:00 — Example\n~~~\n\
                    ### 2026-12-20 11:00 — Pending\n```\n- Processed: example\n```";
    let facts = summarize(Some(&board), Some(friction));
    for saved in [
        "Friction: 2 total, 1 unprocessed",
        "PR #12 (https://github.com/o/r/pull/12) — merged",
        "Production: 1 file, +8/-1 lines, +119/-16 chars",
        "Tests: 2 files, +10/-0 lines, +200/-0 chars",
        "measurement truncated; default rules fallback",
        "CI: success · CI time: 2 runs, 7.5 min used",
        "PR #3 (https://github.com/o/else/pull/3) — open",
        "Size: not recorded\n  CI: not recorded · CI time: not recorded",
    ] {
        assert!(facts.contains(saved), "Missing {saved} in {facts}");
    }
}

#[test]
fn empty_missing_and_unreadable_measurements_are_distinct() {
    for (board, friction, expected) in [
        (None, None, "Friction: unavailable\nPR records: unavailable"),
        (
            Some("false"),
            Some(""),
            "Friction: 0 total, 0 unprocessed\nPR records: unavailable",
        ),
        (
            Some(r#"{"schemaVersion": 1, "repositories": []}"#),
            Some(""),
            "PRs: none recorded",
        ),
        (
            Some(r#"{"schemaVersion": 1, "repositories": [{}]}"#),
            None,
            "Some repository PR records are unavailable",
        ),
        (
            Some(
                r#"{"schemaVersion": 1, "repositories": [{"pullRequests": [
            {"changeSize": false, "ci": "success", "ciTime": {"runs": [{"runners": [{}]}]}}
        ]}]}"#,
            ),
            None,
            "Size: unavailable\n  CI: success · CI time: unavailable",
        ),
        (
            Some(
                r#"{"schemaVersion": 1, "repositories": [{"pullRequests": [
            {"ci": "success", "ciTime": {"runs": []}}
        ]}]}"#,
            ),
            None,
            "CI: success · CI time: 0 runs, 0.0 min used",
        ),
    ] {
        let facts = summarize(board.map(json).as_ref(), friction);
        assert!(facts.contains(expected), "{facts}");
    }
}

#[test]
fn bounds_large_summaries_and_names_omissions() {
    let mut category = json(
        r#"{"files": 1, "linesAdded": 1, "linesRemoved": 0, "charsAdded": 2, "charsRemoved": 0}"#,
    );
    category["label"] = "é".repeat(40).into();
    let mut pr = json(
        r#"{"changeSize": {"schemaVersion": 1, "fallback": {"used": false}, "truncated": false}}"#,
    );
    pr["changeSize"]["categories"] = Value::Array(vec![category; MAX_CATEGORIES + 1]);
    let mut board = json(r#"{"schemaVersion": 1, "repositories": [{}]}"#);
    board["repositories"][0]["pullRequests"] = Value::Array(vec![pr; 50]);
    let facts = summarize(Some(&board), Some(""));
    assert!(facts.len() <= MAX_BYTES);
    assert!(facts.contains("additional categories omitted"));
    assert!(facts.ends_with(OMITTED));
}
