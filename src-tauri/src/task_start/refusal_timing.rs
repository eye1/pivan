use serde_json::Value;
use std::{
    fs,
    path::Path,
    time::{Duration, SystemTime},
};

const HELPER_WAIT_SECS: u64 = 15;
const DELIVERY_MARGIN_SECS: u64 = 1;

fn record_time(path: &Path) -> Option<SystemTime> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    metadata.modified().ok()
}

pub(super) fn with_refusal_timing(
    mut result: Value,
    request: &Path,
    recorded: SystemTime,
) -> Value {
    if result["status"] == "rejected"
        && record_time(request)
            .and_then(|submitted| recorded.duration_since(submitted).ok())
            .is_some_and(|elapsed| {
                elapsed < Duration::from_secs(HELPER_WAIT_SECS - DELIVERY_MARGIN_SECS)
            })
    {
        result["refusedDuringHelperWait"] = Value::Bool(true);
    }
    result
}

#[cfg(test)]
mod tests;
