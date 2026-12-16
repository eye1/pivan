use pivan_domain::pi_history::metadata::{apply_session_meta_entry, SessionMeta};
use serde_json::Value;

pub(super) fn apply_import_entry(
    bytes: &[u8],
    meta: &mut SessionMeta,
    cwd: &mut Option<String>,
    name: &mut Option<String>,
    fallback: &mut String,
) -> Result<(), String> {
    let Ok(entry) = serde_json::from_slice::<Value>(bytes) else {
        return Ok(());
    };
    if entry.get("type").and_then(Value::as_str) == Some("session") {
        if entry
            .get("version")
            .and_then(Value::as_u64)
            .is_some_and(|version| version > 3)
        {
            return Err("Unsupported session version; cannot repair Resume catalog".into());
        }
        if cwd.is_none() {
            *cwd = entry.get("cwd").and_then(Value::as_str).map(str::to_owned);
        }
    }
    if entry.get("type").and_then(Value::as_str) == Some("message")
        && *fallback == meta.default_label()
    {
        *fallback = meta.user_fallback(&entry);
    }
    if entry.get("type").and_then(Value::as_str) == Some("session_info") {
        if let Some(value) = entry.get("name").and_then(Value::as_str) {
            *name = (!value.trim().is_empty()).then(|| value.to_owned());
        }
    }
    apply_session_meta_entry(meta, &entry);
    Ok(())
}
