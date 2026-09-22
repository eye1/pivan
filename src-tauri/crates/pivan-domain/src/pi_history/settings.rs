use serde_json::Value as JsonValue;
/// Map frontend setting key names to settings.json key names.
pub fn frontend_to_settings_key(key: &str) -> &str {
    match key {
        "thinkingLevel" => "defaultThinkingLevel",
        "hideThinking" => "hideThinkingBlock",
        "autoResizeImages" => "imageAutoResize",
        _ => key, // compactionEnabled, retryEnabled, enableSkillCommands, blockImages — same name
    }
}

pub fn parse_settings_response(raw: &str) -> JsonValue {
    let settings: JsonValue = serde_json::from_str(raw).unwrap_or(serde_json::json!({}));
    serde_json::json!({
        "settings": {
            "thinkingLevel": settings.get("defaultThinkingLevel").and_then(|v| v.as_str()).unwrap_or("medium"),
            "compactionEnabled": settings.get("compactionEnabled").and_then(|v| v.as_bool()).unwrap_or(true),
            "retryEnabled": settings.get("retryEnabled").and_then(|v| v.as_bool()).unwrap_or(true),
            "hideThinking": settings.get("hideThinkingBlock").and_then(|v| v.as_bool()).unwrap_or(false),
            "enableSkillCommands": settings.get("enableSkillCommands").and_then(|v| v.as_bool()).unwrap_or(true),
            "autoResizeImages": settings.get("imageAutoResize").and_then(|v| v.as_bool()).unwrap_or(true),
            "blockImages": settings.get("blockImages").and_then(|v| v.as_bool()).unwrap_or(false),
        }
    })
}
