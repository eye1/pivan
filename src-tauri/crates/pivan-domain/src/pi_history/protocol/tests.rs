use super::*;
use std::path::Path;

#[test]
fn content_and_blocks_decode_aliases_and_scalar_text() {
    for (name, value, expected) in [
        ("plain", serde_json::json!("plain"), "plain"),
        (
            "mixed blocks",
            serde_json::json!([{"text":"first"},{"content":2},{"output":false},{"data":"ignored"}]),
            "first\n2\nfalse",
        ),
        (
            "unsupported",
            serde_json::json!({"text":"not a block array"}),
            "",
        ),
    ] {
        assert_eq!(message_content_text(&value), expected, "{name}");
    }
    for (name, value, key, expected) in [
        (
            "text alias",
            serde_json::json!({"content":"alias"}),
            "text",
            "alias",
        ),
        (
            "thinking precedence",
            serde_json::json!({"thinking":"thought","text":"fallback"}),
            "thinking",
            "thought",
        ),
        (
            "thinking fallback",
            serde_json::json!({"content":true}),
            "thinking",
            "true",
        ),
        (
            "arbitrary field",
            serde_json::json!({"output":7}),
            "output",
            "7",
        ),
        (
            "unsupported value",
            serde_json::json!({"text":[]}),
            "text",
            "",
        ),
    ] {
        assert_eq!(block_text(&value, key), expected, "{name}");
    }
}

#[test]
fn tool_call_aliases_keep_precedence_and_defaults() {
    for (name, value, expected_type, id, tool, input) in [
        (
            "canonical",
            serde_json::json!({"type":"toolCall","id":"c","name":"read","arguments":{"path":"a"},"input":{"path":"b"}}),
            true,
            "c",
            "read",
            serde_json::json!({"path":"a"}),
        ),
        (
            "legacy camel case",
            serde_json::json!({"type":"tool-call","toolCallId":"d","toolName":"edit","input":{}}),
            true,
            "d",
            "edit",
            serde_json::json!({}),
        ),
        (
            "snake case",
            serde_json::json!({"type":"tool_use","tool_use_id":"e","tool_name":"bash"}),
            true,
            "e",
            "bash",
            JsonValue::Null,
        ),
        (
            "no tool",
            serde_json::json!({"type":"text"}),
            false,
            "",
            "tool",
            JsonValue::Null,
        ),
        (
            "explicit invalid preferred keys",
            serde_json::json!({"type":"toolCall","id":null,"toolCallId":"d","name":false,"toolName":"edit","arguments":null,"input":{}}),
            true,
            "",
            "tool",
            JsonValue::Null,
        ),
    ] {
        assert_eq!(
            is_tool_call_type(value["type"].as_str().unwrap()),
            expected_type,
            "{name}"
        );
        assert_eq!(is_tool_call_block(&value), expected_type, "{name}");
        assert_eq!(tool_call_block_id(&value), id, "{name}");
        assert_eq!(tool_call_block_name(&value), tool, "{name}");
        assert_eq!(tool_call_block_input(&value), input, "{name}");
    }
}

#[test]
fn input_paths_are_lexical_and_use_only_an_absolute_cwd() {
    for (name, input, cwd, expected) in [
        (
            "absolute",
            serde_json::json!({"path":"/original"}),
            Some("/elsewhere"),
            Some("/original"),
        ),
        (
            "relative joined",
            serde_json::json!({"file_path":"../original"}),
            Some("/fixture"),
            Some("/fixture/../original"),
        ),
        (
            "relative cwd ignored",
            serde_json::json!({"path":"f"}),
            Some("fixture"),
            Some("f"),
        ),
        ("no cwd", serde_json::json!({"path":"f"}), None, Some("f")),
        (
            "invalid preferred alias",
            serde_json::json!({"path":false,"file_path":"/fixture"}),
            None,
            None,
        ),
        ("missing", serde_json::json!({}), Some("/fixture"), None),
    ] {
        assert_eq!(
            input_path_at(&input, cwd.map(Path::new)),
            expected.map(PathBuf::from),
            "{name}"
        );
    }
}

#[test]
fn error_decoders_retain_precedence_fallback_and_provider_detail() {
    for (name, value, expected, unknown) in [
        (
            "top-level error wins",
            serde_json::json!({"error":" api_key=synthetic ","errorMessage":"ignored"}),
            "api_key=[redacted]",
            Some("api_key=[redacted]"),
        ),
        (
            "nested status and raw",
            serde_json::json!({"data":{"error":{"code":"429","raw":"upstream rate limited"}}}),
            "Provider error 429: upstream rate limited",
            Some("Provider error 429: upstream rate limited"),
        ),
        (
            "code and raw duplicates",
            serde_json::json!({"error":{"message":"Rate limit status 429","code":429,"metadata":{"raw":"Rate limit status 429"}}}),
            "Rate limit status 429",
            Some("Rate limit status 429"),
        ),
        (
            "plain prose is not an unknown failure",
            serde_json::json!({"data":{"message":"ordinary prose"}}),
            "ordinary prose",
            None,
        ),
        (
            "explicit but empty diagnostic",
            serde_json::json!({"data":{"errorMessage":" "}}),
            "Pi reported a failure without details",
            Some("Pi reported a failure without details"),
        ),
        (
            "false error flag",
            serde_json::json!({"error":false}),
            "Pi reported a failure without details",
            None,
        ),
    ] {
        assert_eq!(error_message_from_value(&value), expected, "{name}");
        assert_eq!(
            unknown_event_error_message_from_value(&value).as_deref(),
            unknown,
            "{name}"
        );
    }
    for (role, stop, expected) in [
        ("assistant", "error", Some("reason")),
        ("assistant", "stop", None),
        ("assistant", "aborted", None),
        ("user", "error", None),
    ] {
        let value = serde_json::json!({"role":role,"stopReason":stop,"errorMessage":"reason"});
        assert_eq!(
            assistant_failure(&value).as_deref(),
            expected,
            "{role}/{stop}"
        );
    }
    assert_eq!(tool_failure_detail(" \t"), "Pi tool failed without details");
    assert_eq!(
        tool_failure_detail("auth token=sample"),
        "auth token=[redacted]"
    );
}
