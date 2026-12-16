use super::*;

#[test]
fn thinking_levels_accept_only_exact_supported_values() {
    let cases = [
        ("off", true),
        ("minimal", true),
        ("low", true),
        ("medium", true),
        ("high", true),
        ("xhigh", true),
        ("max", true),
        ("", false),
        ("Off", false),
        ("HIGH", false),
        (" high", false),
        ("extreme", false),
    ];
    for (level, expected) in cases {
        assert_eq!(is_valid_thinking_level(level), expected, "{level:?}");
    }
}

#[test]
fn accumulation_uses_bytes_and_keeps_authoritative_final_arguments() {
    let mut entry = ToolCallAccumulatorEntry {
        tool_name: "draft".into(),
        ..Default::default()
    };
    assert!(entry.append_delta("{"));
    assert!(!entry.append_delta(&"λ".repeat(127)));
    assert!(entry.append_delta("λ"));
    assert_eq!(entry.args_json.len(), 257);
    assert_eq!(
        final_tool_call_args_and_name(Some(entry), "bash", "{\"final\":true}"),
        ("{\"final\":true}".into(), "bash".into())
    );
}

#[test]
fn empty_final_fields_retain_accumulated_arguments_and_identity() {
    let entry = ToolCallAccumulatorEntry {
        args_json: "partial".into(),
        tool_name: "read".into(),
        ..Default::default()
    };
    assert_eq!(
        final_tool_call_args_and_name(Some(entry), "tool", "{}"),
        ("partial".into(), "read".into())
    );
    assert_eq!(streaming_tool_call_update_id("", 3), "streaming-toolcall-3");
    assert_eq!(streaming_tool_call_update_id("correlated", 3), "correlated");
}
