use serde::Serialize;
use serde_json::Value as JsonValue;
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DevProcessCleanupResult {
    pub(crate) disabled: bool,
    pub(crate) stopped_group_count: usize,
    pub(crate) skipped_group_count: usize,
    pub(crate) reclaimed_rss_kb: u64,
    pub(crate) errors: Vec<String>,
    pub(crate) summary: String,
}

pub(crate) fn cleanup_stale_dev_processes(
    workspace_root: String,
) -> Result<DevProcessCleanupResult, String> {
    if cleanup_disabled_by_env() {
        return Ok(DevProcessCleanupResult {
            disabled: true,
            stopped_group_count: 0,
            skipped_group_count: 0,
            reclaimed_rss_kb: 0,
            errors: Vec::new(),
            summary: "automatic stale dev-process cleanup is disabled by environment".to_string(),
        });
    }

    let root = Path::new(&workspace_root);
    if workspace_root.trim().is_empty() || !root.is_dir() {
        return Ok(DevProcessCleanupResult {
            disabled: false,
            stopped_group_count: 0,
            skipped_group_count: 0,
            reclaimed_rss_kb: 0,
            errors: Vec::new(),
            summary: "workspace root is not resolved; stale dev-process cleanup skipped"
                .to_string(),
        });
    }

    let Some(_cli) = crate::app_operations::executable(root) else {
        return Ok(DevProcessCleanupResult {
            disabled: false,
            stopped_group_count: 0,
            skipped_group_count: 0,
            reclaimed_rss_kb: 0,
            errors: Vec::new(),
            summary: "installed pivan-harness CLI is unavailable; cleanup skipped".to_string(),
        });
    };

    let value = crate::app_operations::call(root, crate::app_operations::Operation::CleanupSafe)?;
    Ok(cleanup_result_from_value(&value))
}

fn cleanup_disabled_by_env() -> bool {
    [
        "PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP",
        "PIVAN_DISABLE_DEV_PROCESS_CLEANUP",
        "PIVAN_STALE_DEV_PROCESS_CLEANUP_DISABLED",
    ]
    .iter()
    .any(|name| env_truthy(name))
}

fn env_truthy(name: &str) -> bool {
    std::env::var(name)
        .ok()
        .map(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false)
}

fn cleanup_result_from_value(value: &JsonValue) -> DevProcessCleanupResult {
    let apply = value.get("apply").unwrap_or(&JsonValue::Null);
    let stopped_group_count = apply
        .get("stopped_groups")
        .and_then(JsonValue::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let skipped_group_count = apply
        .get("skipped_groups")
        .and_then(JsonValue::as_array)
        .map(Vec::len)
        .unwrap_or_else(|| {
            value
                .get("groups")
                .and_then(JsonValue::as_array)
                .map(|groups| {
                    groups
                        .iter()
                        .filter(|group| {
                            group.get("bucket").and_then(JsonValue::as_str)
                                != Some("safe-stale-task-process")
                        })
                        .count()
                })
                .unwrap_or(0)
        });
    let reclaimed_rss_kb = apply
        .get("reclaimed_rss_kb")
        .and_then(JsonValue::as_u64)
        .unwrap_or(0);
    let mut errors = value
        .get("errors")
        .and_then(JsonValue::as_array)
        .map(|values| json_string_array(values))
        .unwrap_or_default();
    if let Some(apply_errors) = apply.get("errors").and_then(JsonValue::as_array) {
        errors.extend(json_string_array(apply_errors));
    }
    errors.sort();
    errors.dedup();

    let summary = if value.get("deferred").and_then(JsonValue::as_bool) == Some(true) {
        "shared stale-process cleanup busy/recent; no process stopped by this request".to_string()
    } else if stopped_group_count > 0 {
        format!(
            "stopped {stopped_group_count} stale dev-process group(s), reclaimed {:.1} MB RSS",
            u32::try_from(reclaimed_rss_kb).map_or(f64::from(u32::MAX), f64::from) / 1024.0
        )
    } else if errors.is_empty() {
        format!("no safe stale dev-process groups stopped; skipped {skipped_group_count} non-safe group(s)")
    } else {
        format!(
            "stale dev-process cleanup reported {} error(s)",
            errors.len()
        )
    };

    DevProcessCleanupResult {
        disabled: false,
        stopped_group_count,
        skipped_group_count,
        reclaimed_rss_kb,
        errors,
        summary,
    }
}

fn json_string_array(values: &[JsonValue]) -> Vec<String> {
    values
        .iter()
        .filter_map(JsonValue::as_str)
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::parse_cleanup_json;
