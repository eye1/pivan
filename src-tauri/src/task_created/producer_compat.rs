use std::{fs, path::Path};

pub(crate) fn should_attempt_receipt_channel(runtime_root: &Path, resuming: bool) -> bool {
    resuming || producer_supports_receipts(runtime_root)
}

fn producer_supports_receipts(runtime_root: &Path) -> bool {
    supports(runtime_root, "taskCreatedReceipt")
}

#[cfg(unix)]
pub(super) fn supports_creator_name(runtime_root: &Path) -> bool {
    supports(runtime_root, "creatorName")
}

fn supports(runtime_root: &Path, capability: &str) -> bool {
    fs::read(runtime_root.join("task-created-protocol.json"))
        .ok()
        .filter(|raw| raw.len() <= 1024)
        .and_then(|raw| serde_json::from_slice::<serde_json::Value>(&raw).ok())
        .is_some_and(|value| {
            value
                .get("schemaVersion")
                .and_then(serde_json::Value::as_i64)
                == Some(1)
                && value.get(capability).and_then(serde_json::Value::as_i64) == Some(1)
        })
}
