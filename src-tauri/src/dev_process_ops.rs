use serde::Serialize;
use serde_json::Value as JsonValue;
use std::path::Path;
use std::process::Command;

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

    let Some(cli) = crate::exec_env::resolved_path("pivan-harness") else {
        return Ok(DevProcessCleanupResult {
            disabled: false,
            stopped_group_count: 0,
            skipped_group_count: 0,
            reclaimed_rss_kb: 0,
            errors: Vec::new(),
            summary: "installed pivan-harness CLI is unavailable; cleanup skipped".to_string(),
        });
    };

    let workspace_text = root.to_string_lossy().to_string();
    let output = Command::new(cli)
        .args([
            "--workspace",
            &workspace_text,
            "dev-process-audit",
            "--apply",
            "--safe-only",
            "--json",
        ])
        .current_dir(root)
        .env("PATH", crate::exec_env::augmented_path())
        .env("PIVAN_WORKSPACE_ROOT", root)
        .output()
        .map_err(|err| format!("failed to run stale dev-process cleanup: {err}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let mut result = parse_cleanup_json(&stdout)?;
    if !output.status.success() && result.errors.is_empty() {
        result.errors.push(format!(
            "dev-process cleanup exited with status {}{}",
            output.status,
            if stderr.trim().is_empty() {
                "".to_string()
            } else {
                format!(": {}", stderr.trim())
            }
        ));
    }
    Ok(result)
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

fn parse_cleanup_json(raw: &str) -> Result<DevProcessCleanupResult, String> {
    let value: JsonValue = serde_json::from_str(raw.trim())
        .map_err(|err| format!("failed to parse stale dev-process cleanup JSON: {err}"))?;
    Ok(cleanup_result_from_value(&value))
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

    let summary = if stopped_group_count > 0 {
        format!(
            "stopped {stopped_group_count} stale dev-process group(s), reclaimed {:.1} MB RSS",
            reclaimed_rss_kb as f64 / 1024.0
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
mod tests {
    use super::*;

    #[test]
    fn parse_cleanup_json_summarizes_stopped_and_reclaimed_groups() {
        let result = parse_cleanup_json(
            r#"{
              "errors": [],
              "groups": [],
              "apply": {
                "stopped_groups": [{"pgid": 101}],
                "skipped_groups": [{"pgid": 202}, {"pgid": 303}],
                "reclaimed_rss_kb": 4096,
                "errors": []
              }
            }"#,
        )
        .unwrap();

        assert_eq!(result.stopped_group_count, 1);
        assert_eq!(result.skipped_group_count, 2);
        assert_eq!(result.reclaimed_rss_kb, 4096);
        assert_eq!(
            result.summary,
            "stopped 1 stale dev-process group(s), reclaimed 4.0 MB RSS"
        );
    }

    #[test]
    fn parse_cleanup_json_combines_scan_and_apply_errors() {
        let result = parse_cleanup_json(
            r#"{
              "errors": ["lsof not available"],
              "groups": [],
              "apply": {
                "stopped_groups": [],
                "skipped_groups": [],
                "reclaimed_rss_kb": 0,
                "errors": ["PGID 10: permission denied"]
              }
            }"#,
        )
        .unwrap();

        assert_eq!(
            result.errors,
            vec!["PGID 10: permission denied", "lsof not available"]
        );
        assert_eq!(
            result.summary,
            "stale dev-process cleanup reported 2 error(s)"
        );
    }

    #[test]
    fn cleanup_result_counts_non_safe_groups_when_apply_skip_list_missing() {
        let value = serde_json::json!({
            "errors": [],
            "groups": [
                {"bucket": "safe-stale-task-process"},
                {"bucket": "review-ambiguous"},
                {"bucket": "review-dirty-unknown"}
            ],
            "apply": {"stopped_groups": [], "reclaimed_rss_kb": 0, "errors": []}
        });
        let result = cleanup_result_from_value(&value);

        assert_eq!(result.skipped_group_count, 2);
        assert_eq!(
            result.summary,
            "no safe stale dev-process groups stopped; skipped 2 non-safe group(s)"
        );
    }
}
