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

/// Only controls exposed in App Settings. Legacy flat compaction/retry/image
/// keys are preserved, but are not effective settings in pinned Pi 0.87.1.
pub fn control_path(key: &str) -> Result<(&str, Option<&str>, bool), String> {
    match key {
        "compactionEnabled" => Ok(("compaction", Some("enabled"), true)),
        "retryEnabled" => Ok(("retry", Some("enabled"), true)),
        "hideThinking" => Ok(("hideThinkingBlock", None, false)),
        "enableSkillCommands" => Ok(("enableSkillCommands", None, true)),
        "autoResizeImages" => Ok(("images", Some("autoResize"), true)),
        "blockImages" => Ok(("images", Some("blockImages"), false)),
        _ => Err(format!("Unsupported Pi configuration control: {key}")),
    }
}

pub fn parse_control_settings(raw: &str) -> Result<JsonValue, String> {
    let settings: JsonValue =
        serde_json::from_str(raw).map_err(|e| format!("Failed to parse settings.json: {e}"))?;
    if !settings.is_object() {
        return Err("settings.json must contain an object".into());
    }
    let mut controls = serde_json::Map::new();
    for key in [
        "compactionEnabled",
        "retryEnabled",
        "hideThinking",
        "enableSkillCommands",
        "autoResizeImages",
        "blockImages",
    ] {
        let (parent, child, default) = control_path(key)?;
        let mut value = settings.get(parent);
        if let Some(child) = child {
            if value.is_some_and(|v| !v.is_object()) {
                return Err(format!("Pi setting {parent} must contain an object"));
            }
            value = value.and_then(|v| v.get(child));
        }
        let enabled = match value {
            Some(value) => value
                .as_bool()
                .ok_or_else(|| format!("Pi setting {key} must be boolean"))?,
            None => default,
        };
        controls.insert(key.into(), enabled.into());
    }
    Ok(serde_json::json!({"settings": controls}))
}

pub fn update_control_settings(raw: &str, key: &str, value: &JsonValue) -> Result<String, String> {
    let (parent, child, _) = control_path(key)?;
    if !value.is_boolean() {
        return Err(format!("Pi setting {key} must be boolean"));
    }
    // Validate before any mutation; uncertain content is never replaced by {}.
    parse_control_settings(raw)?;
    let mut settings: JsonValue = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    if let Some(child) = child {
        let object = settings
            .as_object_mut()
            .ok_or("settings.json must contain an object")?;
        let nested = object
            .entry(parent)
            .or_insert_with(|| serde_json::json!({}));
        nested
            .as_object_mut()
            .ok_or("Pi nested setting must contain an object")?
            .insert(child.into(), value.clone());
    } else {
        settings
            .as_object_mut()
            .ok_or("settings.json must contain an object")?
            .insert(parent.into(), value.clone());
    }
    serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))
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
