use super::*;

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
