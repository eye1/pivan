use super::*;

#[test]
fn resume_settings_follow_latest_current_branch_and_assistant_model() {
    let entries = serde_json::json!([
        {"type":"session","id":"session"},
        {"type":"model_change","id":"a","parentId":null,"provider":"p","modelId":"A"},
        {"type":"thinking_level_change","id":"x","parentId":"a","thinkingLevel":"low"},
        {"type":"message","id":"m","parentId":"x","message":{"role":"user","content":"hello"}},
        {"type":"model_change","id":"b","parentId":"m","provider":"p","modelId":"B"},
        {"type":"thinking_level_change","id":"y","parentId":"b","thinkingLevel":"high"},
        {"type":"model_change","id":"other","parentId":"m","provider":"p","modelId":"OTHER"},
        {"type":"session_info","id":"leaf","parentId":"y","name":"saved"}
    ]);
    assert_eq!(
        saved_session_settings(entries.as_array().unwrap()),
        serde_json::json!({"model":{"provider":"p","id":"B"},"thinkingLevel":"high"})
    );
    let mut branch = entries.as_array().unwrap().clone();
    branch.push(serde_json::json!({"type":"message","id":"assistant","parentId":"leaf","message":{"role":"assistant","provider":"q","model":"C"}}));
    branch.push(serde_json::json!({"type":"thinking_level_change","id":"off","parentId":"assistant","thinkingLevel":"off"}));
    assert_eq!(
        saved_session_settings(&branch),
        serde_json::json!({"model":{"provider":"q","id":"C"},"thinkingLevel":"off"})
    );
}

#[test]
fn resume_settings_missing_malformed_empty_and_cycles_are_bounded() {
    let empty = serde_json::json!({"model":null,"thinkingLevel":null});
    assert_eq!(saved_session_settings(&[]), empty);
    assert_eq!(
        saved_session_settings(&[
            serde_json::json!({"id":"a","type":"model_change","provider":"p","modelId":"A"})
        ]),
        empty
    );
    let legacy = vec![
        serde_json::json!({"type":"session","id":"header","version":1}),
        serde_json::json!({"type":"message","message":{"role":"user"}}),
        serde_json::json!({"type":"thinking_level_change","thinkingLevel":"off"}),
    ];
    assert_eq!(
        saved_session_settings(&legacy),
        serde_json::json!({"model":null,"thinkingLevel":"off"})
    );
    let malformed = vec![
        serde_json::json!({"type":"message","id":"m","parentId":"m","message":{"role":"user"}}),
        serde_json::json!({"type":"model_change","id":"a","parentId":"m","provider":" ","modelId":42}),
        serde_json::json!({"type":"thinking_level_change","id":"b","parentId":"a","thinkingLevel":false}),
    ];
    assert_eq!(saved_session_settings(&malformed), empty);
    let minimal = resume_settings_entry(
        &serde_json::json!({"type":"message","message":{"role":"assistant","content":"secret body","provider":"p","model":"A"}}),
    );
    assert!(minimal["message"].get("content").is_none());
}

#[test]
fn edit_projection_preserves_correlation_order_context_and_excludes_failures() {
    let entries = serde_json::json!([
        {"type":"user-input","text":"first"},
        {"type":"tool-use","id":"edit","name":"edit","input":{"path":"src.rs"}},
        {"type":"tool-use","id":"read","name":"read"},
        {"type":"tool-result","toolUseId":"read"},
        {"type":"tool-result","toolUseId":"edit","diffPayload":{"before":"old","after":"new"}},
        {"type":"user-input","text":"second"},
        {"type":"tool-use","id":"failed","name":"edit"},
        {"type":"tool-result","toolUseId":"failed","isError":true},
        {"type":"tool-use","id":"unfinished","name":"write"},
        {"type":"tool-result","toolUseId":"missing","toolName":"edit"},
        {"type":"tool-use","id":"write","name":"WRITE","input":{"file_path":"new.rs","text":"created"}},
        {"type":"tool-result","toolUseId":"write","isError":false}
    ]);
    let entries = entries.as_array().unwrap();
    assert_eq!(
        resumed_edit_activity_entries(entries),
        vec![
            entries[0].clone(),
            entries[1].clone(),
            entries[4].clone(),
            entries[5].clone(),
            entries[10].clone(),
            entries[11].clone()
        ]
    );
    assert!(resumed_edit_activity_entries(&[]).is_empty());
}
