use super::*;

#[test]
fn normalized_diff_keeps_provenance_unicode_ranges_and_byte_cap() {
    let payload = diff_payload_from_lines(
        "call",
        "edit",
        "/fixture",
        [
            ('-', Some(9), "old λ".into()),
            ('+', Some(9), "new λ".into()),
            (' ', None, "…".into()),
        ],
    )
    .unwrap();
    assert_eq!(payload.before, "old λ\n…");
    assert_eq!(payload.after, "new λ\n…");
    assert_eq!(payload.source, "pi-rpc-tool-result-diff");
    assert_eq!(payload.hunks[0].before_end_line, Some(9));
    assert_eq!(payload.hunks[0].match_status, "pi-tool-diff");
    assert_eq!(
        diff_payload_from_lines("call", "edit", "/fixture", []).unwrap_err(),
        "Pi tool diff did not contain parseable lines"
    );
    let exact = "é".repeat(MAX_RPC_DIFF_PAYLOAD_BYTES / 2);
    assert!(
        diff_payload_from_lines("call", "edit", "/fixture", [('+', Some(1), exact.clone())])
            .is_ok()
    );
    assert_eq!(
        diff_payload_from_lines(
            "call",
            "edit",
            "/fixture",
            [('+', Some(1), format!("{exact}x"))]
        )
        .unwrap_err(),
        "Pi RPC edit diff payload exceeds size cap"
    );
}

#[test]
fn test_compute_edit_hunks_single_multiline_replacement() {
    let replacements = vec![TextReplacement {
        old_text: "beta\ngamma".to_string(),
        new_text: "BETA\nGAMMA".to_string(),
    }];
    let (after, hunks) = compute_edit_hunks(
        "call_1",
        "edit",
        "/tmp/example.txt",
        "alpha\nbeta\ngamma\ndelta\n",
        &replacements,
    );

    assert_eq!(after, "alpha\nBETA\nGAMMA\ndelta\n");
    assert_eq!(hunks.len(), 1);
    assert_eq!(hunks[0].before_start_line, Some(2));
    assert_eq!(hunks[0].before_end_line, Some(3));
    assert_eq!(hunks[0].after_start_line, Some(2));
    assert_eq!(hunks[0].after_end_line, Some(3));
    assert_eq!(hunks[0].match_status, "exact");
}

#[test]
fn test_compute_edit_hunks_multiple_edits_keep_original_line_numbers() {
    let replacements = vec![
        TextReplacement {
            old_text: "one".to_string(),
            new_text: "ONE\nONE-B".to_string(),
        },
        TextReplacement {
            old_text: "three".to_string(),
            new_text: "THREE".to_string(),
        },
    ];
    let (_after, hunks) = compute_edit_hunks(
        "call_1",
        "edit",
        "/tmp/example.txt",
        "one\ntwo\nthree\n",
        &replacements,
    );

    assert_eq!(hunks[0].before_start_line, Some(1));
    assert_eq!(hunks[0].after_start_line, Some(1));
    assert_eq!(hunks[1].before_start_line, Some(3));
    assert_eq!(hunks[1].after_start_line, Some(4));
}

#[test]
fn test_compute_edit_hunks_ambiguous_and_missing_matches() {
    let replacements = vec![
        TextReplacement {
            old_text: "same".to_string(),
            new_text: "changed".to_string(),
        },
        TextReplacement {
            old_text: "absent".to_string(),
            new_text: "changed".to_string(),
        },
    ];
    let (_after, hunks) = compute_edit_hunks(
        "call_1",
        "edit",
        "/tmp/example.txt",
        "same\nsame\n",
        &replacements,
    );

    assert_eq!(hunks[0].before_start_line, None);
    assert_eq!(hunks[0].match_status, "ambiguous");
    assert_eq!(hunks[1].before_start_line, None);
    assert_eq!(hunks[1].match_status, "missing");
}

#[test]
fn test_compute_write_hunks_new_file_uses_null_before_range() {
    let hunks = compute_write_hunks("call_1", "write", "/tmp/new.txt", None, "first\nsecond\n");

    assert_eq!(hunks.len(), 1);
    assert_eq!(hunks[0].before_start_line, None);
    assert_eq!(hunks[0].before_end_line, None);
    assert_eq!(hunks[0].after_start_line, Some(1));
    assert_eq!(hunks[0].after_end_line, Some(3));
    assert_eq!(hunks[0].match_status, "write");
}
