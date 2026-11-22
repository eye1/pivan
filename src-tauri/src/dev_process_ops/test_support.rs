use super::*;

pub(super) fn parse_cleanup_json(raw: &str) -> Result<DevProcessCleanupResult, String> {
    let value: JsonValue = serde_json::from_str(raw.trim())
        .map_err(|err| format!("failed to parse stale dev-process cleanup JSON: {err}"))?;
    Ok(cleanup_result_from_value(&value))
}
