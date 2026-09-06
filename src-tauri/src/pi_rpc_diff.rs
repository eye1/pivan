//! Pure Pi edit/write diff construction. Callers own snapshots, paths, and event sequencing.
use serde::{Deserialize, Serialize};

const MAX_RPC_DIFF_PAYLOAD_BYTES: usize = 200 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcEditHunk {
    pub(crate) tool_call_id: Option<String>,
    pub(crate) tool_name: String,
    pub(crate) path: String,
    pub(crate) before_start_line: Option<usize>,
    pub(crate) before_end_line: Option<usize>,
    pub(crate) after_start_line: Option<usize>,
    pub(crate) after_end_line: Option<usize>,
    pub(crate) old_text: String,
    pub(crate) new_text: String,
    pub(crate) match_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcDiffPayload {
    pub(crate) before: String,
    pub(crate) after: String,
    pub(crate) source: String,
    pub(crate) tool_call_id: Option<String>,
    pub(crate) tool_name: String,
    pub(crate) hunks: Vec<PiRpcEditHunk>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TextReplacement {
    old_text: String,
    new_text: String,
}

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

fn count_matches(haystack: &str, needle: &str) -> usize {
    if needle.is_empty() {
        return 0;
    }
    haystack.match_indices(needle).count()
}

fn unique_match_offset(haystack: &str, needle: &str) -> Option<usize> {
    if needle.is_empty() {
        return None;
    }
    let mut matches = haystack.match_indices(needle);
    let first = matches.next()?.0;
    if matches.next().is_some() {
        None
    } else {
        Some(first)
    }
}

fn line_number_at_offset(content: &str, offset: usize) -> usize {
    content[..offset.min(content.len())]
        .bytes()
        .filter(|byte| *byte == b'\n')
        .count()
        + 1
}

fn text_line_span(text: &str) -> Option<usize> {
    if text.is_empty() {
        None
    } else {
        Some(text.bytes().filter(|byte| *byte == b'\n').count() + 1)
    }
}

fn full_content_range(content: &str) -> (Option<usize>, Option<usize>) {
    match text_line_span(content) {
        Some(lines) => (Some(1), Some(lines)),
        None => (None, None),
    }
}

fn translated_offset(original_offset: usize, prior_edits: &[(usize, isize)]) -> Option<usize> {
    let delta: isize = prior_edits
        .iter()
        .filter(|(offset, _)| *offset < original_offset)
        .map(|(_, delta)| *delta)
        .sum();
    original_offset.checked_add_signed(delta)
}

fn apply_replacement_at(
    content: &str,
    offset: usize,
    old_text: &str,
    new_text: &str,
) -> Option<String> {
    if !content.get(offset..)?.starts_with(old_text) {
        return None;
    }
    let end = offset + old_text.len();
    Some(format!(
        "{}{}{}",
        &content[..offset],
        new_text,
        &content[end..]
    ))
}

fn compute_edit_hunks(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: &str,
    replacements: &[TextReplacement],
) -> (String, Vec<PiRpcEditHunk>) {
    let mut working = before.to_string();
    let mut prior_edits: Vec<(usize, isize)> = Vec::new();
    let mut hunks = Vec::new();

    for replacement in replacements {
        let original_match_count = count_matches(before, &replacement.old_text);
        let original_offset = unique_match_offset(before, &replacement.old_text);
        let working_offset = unique_match_offset(&working, &replacement.old_text).or_else(|| {
            original_offset
                .and_then(|offset| translated_offset(offset, &prior_edits))
                .filter(|offset| {
                    working
                        .get(*offset..)
                        .is_some_and(|tail| tail.starts_with(&replacement.old_text))
                })
        });

        let before_start_line = original_offset.map(|offset| line_number_at_offset(before, offset));
        let before_end_line = before_start_line.and_then(|start| {
            text_line_span(&replacement.old_text).map(|span| start + span.saturating_sub(1))
        });
        let after_start_line = working_offset
            .filter(|_| !replacement.new_text.is_empty())
            .map(|offset| line_number_at_offset(&working, offset));
        let after_end_line = after_start_line.and_then(|start| {
            text_line_span(&replacement.new_text).map(|span| start + span.saturating_sub(1))
        });

        let match_status = if original_match_count == 0 {
            "missing"
        } else if original_match_count > 1 {
            "ambiguous"
        } else if working_offset.is_none() {
            "not-applied"
        } else {
            "exact"
        };

        if let (Some(original_offset), Some(offset)) = (original_offset, working_offset) {
            if let Some(next) = apply_replacement_at(
                &working,
                offset,
                &replacement.old_text,
                &replacement.new_text,
            ) {
                let delta =
                    replacement.new_text.len() as isize - replacement.old_text.len() as isize;
                prior_edits.push((original_offset, delta));
                working = next;
            }
        }

        hunks.push(PiRpcEditHunk {
            tool_call_id: Some(tool_call_id.to_string()),
            tool_name: tool_name.to_string(),
            path: path.to_string(),
            before_start_line,
            before_end_line,
            after_start_line,
            after_end_line,
            old_text: replacement.old_text.clone(),
            new_text: replacement.new_text.clone(),
            match_status: match_status.to_string(),
        });
    }

    (working, hunks)
}

fn compute_write_hunks(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: Option<&str>,
    after: &str,
) -> Vec<PiRpcEditHunk> {
    let (before_start_line, before_end_line) =
        before.map(full_content_range).unwrap_or((None, None));
    let (after_start_line, after_end_line) = full_content_range(after);
    vec![PiRpcEditHunk {
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        path: path.to_string(),
        before_start_line,
        before_end_line,
        after_start_line,
        after_end_line,
        old_text: before.unwrap_or("").to_string(),
        new_text: after.to_string(),
        match_status: "write".to_string(),
    }]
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
    let mut before_lines = Vec::new();
    let mut after_lines = Vec::new();
    let mut before_start_line = None;
    let mut before_end_line = None;
    let mut after_start_line = None;
    let mut after_end_line = None;

    for line in diff.lines() {
        let Some((marker, line_no, content)) = parse_pi_tool_diff_line(line) else {
            continue;
        };
        match marker {
            '-' => {
                if before_start_line.is_none() {
                    before_start_line = line_no;
                }
                before_end_line = line_no.or(before_end_line);
                before_lines.push(content);
            }
            '+' => {
                if after_start_line.is_none() {
                    after_start_line = line_no;
                }
                after_end_line = line_no.or(after_end_line);
                after_lines.push(content);
            }
            ' ' => {
                if before_start_line.is_none() {
                    before_start_line = line_no;
                }
                if after_start_line.is_none() {
                    after_start_line = line_no;
                }
                before_end_line = line_no.or(before_end_line);
                after_end_line = line_no.or(after_end_line);
                before_lines.push(content.clone());
                after_lines.push(content);
            }
            _ => {}
        }
    }

    let before = before_lines.join("\n");
    let after = after_lines.join("\n");
    if before.is_empty() && after.is_empty() {
        return Err("Pi tool diff did not contain parseable lines".to_string());
    }
    if before.len() + after.len() > MAX_RPC_DIFF_PAYLOAD_BYTES {
        return Err("Pi RPC edit diff payload exceeds size cap".to_string());
    }

    let hunk = PiRpcEditHunk {
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        path: path.to_string(),
        before_start_line,
        before_end_line,
        after_start_line,
        after_end_line,
        old_text: before.clone(),
        new_text: after.clone(),
        match_status: "pi-tool-diff".to_string(),
    };

    Ok(PiRpcDiffPayload {
        before,
        after,
        source: "pi-rpc-tool-result-diff".to_string(),
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        hunks: vec![hunk],
    })
}

/// Construct full-content write or legacy replacement-fallback payloads.
/// `current_text` is the adapter's post-edit read; `None` preserves computed fallback.
pub(crate) fn file_edit_payload(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: Option<&str>,
    input: &serde_json::Value,
    current_text: Option<String>,
) -> Result<PiRpcDiffPayload, String> {
    let preimage = before;
    let before = before.unwrap_or_default().to_string();
    let (after, hunks) = if tool_name == "write" {
        let after = input_write_content(input);
        let hunks = compute_write_hunks(tool_call_id, tool_name, path, preimage, &after);
        (after, hunks)
    } else {
        let replacements = normalize_edit_replacements(input);
        let after = current_text.unwrap_or_else(|| {
            let (computed_after, _) =
                compute_edit_hunks(tool_call_id, tool_name, path, &before, &replacements);
            computed_after
        });
        let (_, hunks) = compute_edit_hunks(tool_call_id, tool_name, path, &before, &replacements);
        (after, hunks)
    };

    if before.len() + after.len() > MAX_RPC_DIFF_PAYLOAD_BYTES {
        return Err("Pi RPC edit diff payload exceeds size cap".to_string());
    }

    Ok(PiRpcDiffPayload {
        before,
        after,
        source: "pi-rpc".to_string(),
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        hunks,
    })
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
            let (after, hunks) =
                compute_edit_hunks("call", "edit", "/fixture", "é\n尾", &replacements);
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
