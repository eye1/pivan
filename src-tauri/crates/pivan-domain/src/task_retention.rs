use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, SystemTime};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SweepError {
    Timeout,
    HelperError,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RetentionFailureItem {
    task_id: String,
    resource: &'static str,
    cause: &'static str,
}
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RetentionFailure {
    failed_count: u64,
    items: Vec<RetentionFailureItem>,
    system_temp_errors: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    sweep_error: Option<SweepError>,
}

pub fn attempt_result(
    cancelled: bool,
    result: Result<&Value, SweepError>,
) -> (&'static str, Option<RetentionFailure>) {
    if cancelled {
        return ("cancelled", None);
    }
    let report = match result {
        Ok(report) => report,
        Err(error) => {
            return (
                "failure",
                Some(RetentionFailure {
                    sweep_error: Some(error),
                    ..RetentionFailure::default()
                }),
            )
        }
    };
    let count = |path| report.pointer(path).and_then(Value::as_u64).unwrap_or(0);
    let failed_count = count("/counts/failed");
    let system_temp_errors = count("/systemTemp/errors");
    if failed_count > 0 || system_temp_errors > 0 {
        let items = report
            .get("items")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(failed_item)
            .take(failed_count.min(3) as usize)
            .collect();
        (
            "failure",
            Some(RetentionFailure {
                failed_count,
                items,
                system_temp_errors,
                sweep_error: None,
            }),
        )
    } else if report.get("deferred").and_then(Value::as_bool) == Some(true) {
        ("cancelled", None)
    } else {
        ("success", None)
    }
}

fn failed_item(item: &Value) -> Option<RetentionFailureItem> {
    if item.get("state")?.as_str()? != "failed" {
        return None;
    }
    let (task_id, _) = item
        .get("task")?
        .as_str()?
        .rsplit('/')
        .next()?
        .split_once('-')?;
    let digits = task_id.strip_prefix('T')?;
    if digits.len() != 4 || digits == "0000" || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let resource = match item.get("resource").and_then(Value::as_str) {
        None | Some("scratch") => "scratch",
        Some("worktree") => "worktree",
        Some("worktree-registration") => "worktree-registration",
        Some("origin-branch") => "origin-branch",
        _ => return None,
    };
    let cause = match item.get("failureCause").and_then(Value::as_str) {
        Some("permission") => "permission",
        Some("timeout") => "timeout",
        Some("server-refused") => "server-refused",
        _ => "unknown",
    };
    Some(RetentionFailureItem {
        task_id: task_id.into(),
        resource,
        cause,
    })
}

#[cfg(test)]
mod tests;

pub fn delay(last: Option<SystemTime>, observed: SystemTime, interval: Duration) -> Duration {
    match last {
        None => Duration::ZERO,
        Some(last) => interval.saturating_sub(observed.duration_since(last).unwrap_or_default()),
    }
}
