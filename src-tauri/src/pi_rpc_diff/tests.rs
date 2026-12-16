use super::*;

mod diff_characterization {
    use super::*;
    use serde_json::{json, Value as JsonValue};

    fn write_payload(before: Option<&str>, input: JsonValue) -> PiRpcDiffPayload {
        file_edit_payload("call", "write", "/fixture", before, &input, None).unwrap()
    }

    #[test]
    fn serialized_write_contract_and_alias_precedence() {
        let expected = json!({
            "before":"", "after":"é\n", "source":"pi-rpc", "toolCallId":"call", "toolName":"write",
            "hunks":[{"toolCallId":"call", "toolName":"write", "path":"/fixture",
                "beforeStartLine":null,"beforeEndLine":null,"afterStartLine":1,"afterEndLine":2,
                "oldText":"", "newText":"é\n", "matchStatus":"write"}]
        });
        assert_eq!(
            serde_json::to_value(write_payload(None, json!({"content":"é\n"}))).unwrap(),
            expected
        );
        assert_eq!(
            write_payload(None, json!({"text":"é\n"})),
            write_payload(None, json!({"content":"é\n"}))
        );
        assert_eq!(
            write_payload(Some(""), json!({})),
            write_payload(None, json!({}))
        );
        assert_eq!(
            write_payload(Some("old\n"), json!({"content":false,"text":"ignored"})).after,
            ""
        );
        assert_eq!(
            write_payload(None, json!({"content":"first","text":"ignored"})).after,
            "first"
        );
    }

    #[test]
    fn replacement_aliases_and_container_precedence() {
        for (old, new) in [
            ("oldText", "newText"),
            ("old_text", "new_text"),
            ("oldString", "newString"),
            ("old_string", "new_string"),
        ] {
            let replacement = json!({old:"é",new:"E"});
            let expected = vec![TextReplacement {
                old_text: "é".into(),
                new_text: "E".into(),
            }];
            assert_eq!(normalize_edit_replacements(&replacement), expected);
            assert_eq!(
                normalize_edit_replacements(&json!({"edit":replacement})),
                expected
            );
            assert_eq!(
                normalize_edit_replacements(&json!({"edits":[false,replacement,{}]})),
                expected
            );
        }
        assert!(
            normalize_edit_replacements(&json!({"edits":[],"oldText":"a","newText":"b"}))
                .is_empty()
        );
        assert!(
            normalize_edit_replacements(&json!({"edit":null,"oldText":"a","newText":"b"}))
                .is_empty()
        );
        let replacements = normalize_edit_replacements(
            &json!({"oldText":false,"old_text":"a","newText":"b","new_text":"ignored"}),
        );
        assert_eq!(
            replacements[0],
            TextReplacement {
                old_text: "a".into(),
                new_text: "b".into()
            }
        );
    }

    #[test]
    fn deletion_empty_needle_unicode_and_not_applied() {
        let replacements = normalize_edit_replacements(&json!({"edits":[
            {"oldText":"é\n","newText":""}, {"oldText":"é\n","newText":"gone"},
            {"oldText":"","newText":"ignored"}, {"oldText":"尾","newText":"終\n"}
        ]}));
        let payload = pivan_domain::pi_history::diff::file_edit_payload(
            "call",
            "edit",
            "/fixture",
            Some("é\n尾"),
            EditInput::Replacements(&replacements),
            None,
        )
        .unwrap();
        let (after, hunks) = (payload.after, payload.hunks);
        assert_eq!(after, "終\n");
        assert_eq!(
            hunks
                .iter()
                .map(|h| h.match_status.as_str())
                .collect::<Vec<_>>(),
            ["exact", "not-applied", "missing", "exact"]
        );
        assert_eq!(hunks[0].before_end_line, Some(2));
        assert_eq!(hunks[0].after_start_line, None);
        assert_eq!(hunks[3].before_start_line, Some(2));
        assert_eq!(hunks[3].after_start_line, Some(1));
        assert_eq!(hunks[3].after_end_line, Some(2));
    }
}

#[test]
fn fallback_uses_explicit_current_text_or_computed_replacements() {
    let input = serde_json::json!({"oldText":"old","newText":"new"});
    let computed =
        file_edit_payload("call", "edit", "/fixture", Some("old\n"), &input, None).unwrap();
    let current = file_edit_payload(
        "call",
        "edit",
        "/fixture",
        Some("old\n"),
        &input,
        Some("actual\n".into()),
    )
    .unwrap();
    assert_eq!(computed.after, "new\n");
    assert_eq!(current.after, "actual\n");
    assert_eq!(computed.hunks, current.hunks);
    assert_eq!(computed.source, "pi-rpc");
    let oversized = "é".repeat(MAX_RPC_DIFF_PAYLOAD_BYTES / 2);
    assert!(file_edit_payload(
        "call",
        "edit",
        "/fixture",
        None,
        &input,
        Some(oversized.clone())
    )
    .is_ok());
    assert_eq!(
        file_edit_payload(
            "call",
            "edit",
            "/fixture",
            Some("x"),
            &input,
            Some(oversized)
        )
        .unwrap_err(),
        "Pi RPC edit diff payload exceeds size cap"
    );
}
