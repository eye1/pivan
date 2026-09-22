//! Pi wire decoding adapter; pure projection lives in the domain crate.
pub(crate) use pivan_domain::pi_history::diff::PiRpcDiffPayload;
#[cfg(test)]
use pivan_domain::pi_history::diff::MAX_RPC_DIFF_PAYLOAD_BYTES;
use pivan_domain::pi_history::diff::{EditInput, TextReplacement};
fn input_write_content(input: &serde_json::Value) -> String {
    input
        .get("content")
        .or_else(|| input.get("text"))
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string()
}

fn edit_text_value<'a>(value: &'a serde_json::Value, names: &[&str]) -> Option<&'a str> {
    names
        .iter()
        .find_map(|name| value.get(*name).and_then(|v| v.as_str()))
}

fn replacement_from_value(value: &serde_json::Value) -> Option<TextReplacement> {
    let old_text = edit_text_value(value, &["oldText", "old_text", "oldString", "old_string"])?;
    let new_text = edit_text_value(value, &["newText", "new_text", "newString", "new_string"])?;
    Some(TextReplacement {
        old_text: old_text.to_string(),
        new_text: new_text.to_string(),
    })
}

fn normalize_edit_replacements(input: &serde_json::Value) -> Vec<TextReplacement> {
    if let Some(edits) = input.get("edits").and_then(|value| value.as_array()) {
        return edits.iter().filter_map(replacement_from_value).collect();
    }
    if let Some(edit) = input.get("edit") {
        return replacement_from_value(edit).into_iter().collect();
    }
    replacement_from_value(input).into_iter().collect()
}

fn parse_pi_tool_diff_line(line: &str) -> Option<(char, Option<usize>, String)> {
    let marker = line.chars().next()?;
    if marker != '+' && marker != '-' && marker != ' ' {
        return None;
    }
    let rest = line.get(marker.len_utf8()..)?.trim_start();
    if rest == "..." {
        return Some((marker, None, "…".to_string()));
    }
    let (line_no_raw, content) = rest.split_once(' ').unwrap_or((rest, ""));
    let line_no = line_no_raw.parse::<usize>().ok();
    Some((marker, line_no, content.to_string()))
}

pub(crate) fn diff_payload_from_pi_tool_diff(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    diff: &str,
) -> Result<PiRpcDiffPayload, String> {
    pivan_domain::pi_history::diff::diff_payload_from_lines(
        tool_call_id,
        tool_name,
        path,
        diff.lines().filter_map(parse_pi_tool_diff_line),
    )
}
pub(crate) fn file_edit_payload(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: Option<&str>,
    input: &serde_json::Value,
    current_text: Option<String>,
) -> Result<PiRpcDiffPayload, String> {
    if tool_name == "write" {
        pivan_domain::pi_history::diff::file_edit_payload(
            tool_call_id,
            tool_name,
            path,
            before,
            EditInput::Write(&input_write_content(input)),
            current_text,
        )
    } else {
        pivan_domain::pi_history::diff::file_edit_payload(
            tool_call_id,
            tool_name,
            path,
            before,
            EditInput::Replacements(&normalize_edit_replacements(input)),
            current_text,
        )
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    mod diff_characterization {
        use super::*;
        use serde_json::{json, Value as JsonValue};

        fn write_payload(before: Option<&str>, input: JsonValue) -> PiRpcDiffPayload {
            file_edit_payload("call", "write", "/fixture", before, &input, None).unwrap()
        }

        fn parse(diff: &str) -> Result<PiRpcDiffPayload, String> {
            diff_payload_from_pi_tool_diff("call", "edit", "/fixture", diff)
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
        fn serialized_numbered_diff_and_permissive_lines() {
            let expected = json!({
                "before":"before\nold\nafter", "after":"before\nnew\nafter",
                "source":"pi-rpc-tool-result-diff", "toolCallId":"call", "toolName":"edit",
                "hunks":[{"toolCallId":"call","toolName":"edit","path":"/fixture",
                    "beforeStartLine":9,"beforeEndLine":11,"afterStartLine":9,"afterEndLine":11,
                    "oldText":"before\nold\nafter","newText":"before\nnew\nafter","matchStatus":"pi-tool-diff"}]
            });
            assert_eq!(
                serde_json::to_value(parse(" 9 before\n-10 old\n+10 new\n 11 after").unwrap())
                    .unwrap(),
                expected
            );
            let permissive = parse("ignored\n-x old\n+ new\n ...\n+7 tail").unwrap();
            assert_eq!(permissive.before, "old\n…");
            assert_eq!(permissive.after, "\n…\ntail");
            assert_eq!(permissive.hunks[0].before_start_line, None);
            assert_eq!(permissive.hunks[0].after_start_line, Some(7));
            for diff in ["", "ignored", "+", "-1 "] {
                assert_eq!(
                    parse(diff).unwrap_err(),
                    "Pi tool diff did not contain parseable lines"
                );
            }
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

        #[test]
        fn parser_byte_cap_is_inclusive_and_counts_utf8() {
            let exact = "é".repeat(MAX_RPC_DIFF_PAYLOAD_BYTES / 2);
            assert_eq!(
                parse(&format!("+1 {exact}")).unwrap().after.len(),
                MAX_RPC_DIFF_PAYLOAD_BYTES
            );
            assert_eq!(
                parse(&format!("+1 {exact}x")).unwrap_err(),
                "Pi RPC edit diff payload exceeds size cap"
            );
            let half = "é".repeat(MAX_RPC_DIFF_PAYLOAD_BYTES / 4);
            assert!(parse(&format!(" 1 {half}")).is_ok());
            assert!(parse(&format!(" 1 {half}x")).is_err());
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

    #[test]
    fn test_diff_payload_from_pi_tool_diff_builds_static_hunk_models() {
        let diff = " 8 before context\n-9 old value\n+9 new value\n 10 after context\n   ...\n 42 later context";

        let payload =
            diff_payload_from_pi_tool_diff("call_1", "edit", "/tmp/example.md", diff).unwrap();

        assert_eq!(payload.source, "pi-rpc-tool-result-diff");
        assert_eq!(
            payload.before,
            "before context\nold value\nafter context\n…\nlater context"
        );
        assert_eq!(
            payload.after,
            "before context\nnew value\nafter context\n…\nlater context"
        );
        assert_eq!(payload.hunks[0].before_start_line, Some(8));
        assert_eq!(payload.hunks[0].before_end_line, Some(42));
        assert_eq!(payload.hunks[0].after_start_line, Some(8));
        assert_eq!(payload.hunks[0].after_end_line, Some(42));
        assert_eq!(payload.hunks[0].match_status, "pi-tool-diff");
    }
}
