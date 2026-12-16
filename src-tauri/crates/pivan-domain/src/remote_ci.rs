use serde::{Deserialize, Serialize};
use serde_json::Value;
const CONCURRENT_KANBAN_OVERWRITE_MARKER: &str =
    "refusing to overwrite concurrently changed kanban.json:";
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCiMonitorStartRequest {
    pub workspace_root: String,
    pub interval_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCiMonitorSnapshot {
    pub checked_at: String,
    pub workspace_root: String,
    pub state: String,
    pub summary: String,
    pub active: u64,
    pub resolved: u64,
    pub failed: u64,
    pub unavailable: u64,
    pub merge_pending: u64,
    pub changed_tasks: u64,
    pub raw: Value,
    pub error: Option<String>,
}

#[derive(Debug)]
pub enum RemoteCiMonitorObservation {
    Snapshot(RemoteCiMonitorSnapshot),
    SuppressedTransient {
        checked_at: String,
        workspace_root: String,
        error: String,
    },
}

pub fn unavailable_snapshot(
    workspace_root: String,
    checked_at: String,
    error: String,
) -> RemoteCiMonitorSnapshot {
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root,
        state: "unavailable".to_string(),
        summary: "Remote CI observation unavailable".to_string(),
        active: 0,
        resolved: 0,
        failed: 0,
        unavailable: 1,
        merge_pending: 0,
        changed_tasks: 0,
        raw: Value::Null,
        error: Some(error),
    }
}

pub fn value_u64(raw: &Value, key: &str) -> u64 {
    raw.get(key).and_then(Value::as_u64).unwrap_or(0)
}

pub fn is_exact_concurrent_kanban_overwrite_error(message: &str) -> bool {
    let Some(marker_index) = message.find(CONCURRENT_KANBAN_OVERWRITE_MARKER) else {
        return false;
    };
    let path = message[marker_index + CONCURRENT_KANBAN_OVERWRITE_MARKER.len()..]
        .trim()
        .lines()
        .next()
        .unwrap_or("")
        .trim();

    !path.is_empty() && (path == "kanban.json" || path.ends_with("/kanban.json"))
}

fn valid_revision(value: &Value) -> bool {
    value.as_str().is_some_and(|text| {
        text.len() == 40
            && text
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn valid_outcomes(value: &Value, revision: Option<&str>, state: Option<&str>) -> bool {
    value.as_object().is_some_and(|items| {
        items.iter().all(|(scope, item)| {
            !scope.is_empty()
                && item.get("scope").and_then(Value::as_str) == Some(scope.as_str())
                && item.get("revision").is_some_and(valid_revision)
                && revision
                    .is_none_or(|sha| item.get("revision").and_then(Value::as_str) == Some(sha))
                && matches!(
                    item.get("state").and_then(Value::as_str),
                    Some("passed" | "pending" | "failed" | "unavailable")
                )
                && state.is_none_or(|expected| {
                    item.get("state").and_then(Value::as_str) == Some(expected)
                })
                && (item.get("url").is_none_or(Value::is_null)
                    || item.get("url").and_then(Value::as_str).is_some())
        })
    })
}

fn current_branch_row(row: &Value) -> bool {
    row.get("current").and_then(Value::as_bool) != Some(false)
        && row.get("detached").and_then(Value::as_bool) != Some(true)
        && row.get("state").and_then(Value::as_str) != Some("not-configured")
}

fn current_context_row(row: &Value, branches: &serde_json::Map<String, Value>) -> bool {
    let context = row.get("context").unwrap_or(&Value::Null);
    row.get("current").and_then(Value::as_bool) != Some(false)
        && context.get("pr").is_none_or(Value::is_null)
        && context
            .get("event")
            .and_then(Value::as_str)
            .is_some_and(|event| !event.starts_with("pull_request"))
        && context
            .get("ref")
            .and_then(Value::as_str)
            .and_then(|name| branches.get(name))
            .is_some_and(|anchor| {
                anchor.get("detached").and_then(Value::as_bool) != Some(true)
                    && anchor.get("state").and_then(Value::as_str) != Some("not-configured")
                    && (context.get("event").and_then(Value::as_str) != Some("push")
                        || anchor.get("current").and_then(Value::as_bool) == Some(false))
            })
}

pub fn valid_branch_health(raw: &Value) -> bool {
    let (Some(repositories), Some(tasks)) = (
        raw.get("repositories").and_then(Value::as_array),
        raw.get("tasks").and_then(Value::as_array),
    ) else {
        return false;
    };
    if raw.get("schemaVersion").and_then(Value::as_u64) != Some(2)
        || raw.get("workspace").and_then(Value::as_str).is_none()
        || raw.get("checkedAt").and_then(Value::as_str).is_none()
        || !(raw.get("error").is_none_or(Value::is_null)
            || raw.get("error").and_then(Value::as_str).is_some())
        || !raw
            .get("selectionIncomplete")
            .is_some_and(Value::is_boolean)
    {
        return false;
    }
    let (mut branches_count, mut attention, mut pending, mut unavailable) = (0, 0, 0, 0);
    unavailable += u64::from(raw.get("selectionIncomplete").and_then(Value::as_bool) == Some(true));
    let (mut active_repositories, mut retained, mut not_configured) = (0, 0, 0);
    let mut names = std::collections::HashSet::new();
    for repo in repositories {
        let (Some(name), Some(branches)) = (
            repo.get("repository").and_then(Value::as_str),
            repo.get("branches").and_then(Value::as_object),
        ) else {
            return false;
        };
        if !names.insert(name)
            || !(repo.get("error").is_none_or(Value::is_null)
                || repo.get("error").and_then(Value::as_str).is_some())
            || repo.get("aliases").is_some_and(|aliases| {
                !aliases.as_array().is_some_and(|items| {
                    items.iter().all(|item| {
                        item.as_str().is_some_and(|text| {
                            let parts: Vec<_> = text.split('/').collect();
                            parts.len() == 2
                                && parts.iter().all(|part| {
                                    !part.is_empty()
                                        && !matches!(*part, "." | "..")
                                        && part.bytes().all(|c| {
                                            c.is_ascii_alphanumeric()
                                                || matches!(c, b'_' | b'-' | b'.')
                                        })
                                })
                        })
                    })
                })
            })
        {
            return false;
        }
        let (Some(contexts), Some(references)) = (
            repo.get("contexts").and_then(Value::as_object),
            repo.pointer("/eligibility/references")
                .and_then(Value::as_array),
        ) else {
            return false;
        };
        let active = repo.pointer("/eligibility/state").and_then(Value::as_str) == Some("active");
        if !matches!(
            repo.pointer("/eligibility/state").and_then(Value::as_str),
            Some("active" | "inactive" | "unknown")
        ) || repo
            .pointer("/eligibility/checkedAt")
            .and_then(Value::as_str)
            .is_none()
            || !references.iter().all(|reference| {
                reference.get("taskPath").and_then(Value::as_str).is_some()
                    && reference.get("status").and_then(Value::as_str).is_some()
                    && (reference.get("closedAt").is_none_or(Value::is_null)
                        || reference.get("closedAt").and_then(Value::as_str).is_some())
            })
        {
            return false;
        }
        let monitored = repo
            .get("error")
            .and_then(Value::as_str)
            .is_some_and(|text| !text.is_empty())
            || repo
                .get("eventError")
                .and_then(Value::as_str)
                .is_some_and(|text| !text.is_empty())
            || (branches.is_empty() && repo.get("discoveredAt").and_then(Value::as_str).is_none())
            || branches.values().any(current_branch_row)
            || contexts
                .values()
                .any(|row| current_context_row(row, branches));
        let latest_projection = branches
            .values()
            .any(|row| row.get("current").and_then(Value::as_bool) == Some(false));
        let mut winners = std::collections::HashSet::new();
        active_repositories += u64::from(active && monitored);
        unavailable += u64::from(
            repo.pointer("/eligibility/state").and_then(Value::as_str) == Some("unknown"),
        );
        unavailable += u64::from(
            active
                && ["error", "eventError"].iter().any(|field| {
                    repo.get(*field)
                        .and_then(Value::as_str)
                        .is_some_and(|text| !text.is_empty())
                }),
        );
        for (branch, row) in branches.iter().chain(contexts.iter()) {
            let event = contexts.contains_key(branch);
            if event {
                let context = row.get("context").unwrap_or(&Value::Null);
                let key = serde_json::json!([
                    context.get("workflowId"),
                    context.get("event"),
                    context.get("ref"),
                    context.get("pr")
                ])
                .to_string();
                if key != *branch
                    || context
                        .get("workflowId")
                        .and_then(Value::as_u64)
                        .is_none_or(|id| id == 0)
                    || context
                        .get("event")
                        .and_then(Value::as_str)
                        .is_none_or(str::is_empty)
                    || context
                        .get("ref")
                        .and_then(Value::as_str)
                        .is_none_or(str::is_empty)
                    || !(context.get("pr").is_none_or(Value::is_null)
                        || context
                            .get("pr")
                            .and_then(Value::as_u64)
                            .is_some_and(|id| id > 0))
                {
                    return false;
                }
            }
            if (!event && row.get("branch").and_then(Value::as_str) != Some(branch.as_str()))
                || row.get("repository").and_then(Value::as_str) != Some(name)
                || !matches!(
                    row.get("state").and_then(Value::as_str),
                    Some("passed" | "pending" | "failed" | "unavailable" | "not-configured")
                )
                || !row
                    .get("revision")
                    .is_none_or(|value| value.is_null() || valid_revision(value))
                || !row
                    .get("failures")
                    .is_some_and(|failures| valid_outcomes(failures, None, Some("failed")))
                || row.get("outcomes").is_some_and(|items| {
                    !valid_outcomes(items, row.get("revision").and_then(Value::as_str), None)
                })
            {
                return false;
            }
            let Some(failures) = row.get("failures").and_then(Value::as_object) else {
                return false;
            };
            if row.get("state").and_then(Value::as_str) == Some("passed")
                && (!row.get("revision").is_some_and(valid_revision)
                    || !failures.is_empty()
                    || !row.get("error").is_none_or(Value::is_null)
                    || !row
                        .get("outcomes")
                        .and_then(Value::as_object)
                        .is_some_and(|items| !items.is_empty())
                    || !valid_outcomes(
                        row.get("outcomes").unwrap_or(&Value::Null),
                        row.get("revision").and_then(Value::as_str),
                        Some("passed"),
                    ))
            {
                return false;
            }
            if row.get("state").and_then(Value::as_str) == Some("not-configured")
                && (event
                    || !failures.is_empty()
                    || !row
                        .get("outcomes")
                        .and_then(Value::as_object)
                        .is_some_and(|items| items.is_empty())
                    || !row.get("error").is_none_or(Value::is_null)
                    || row
                        .pointer("/configuration/hostedCi")
                        .and_then(Value::as_bool)
                        != Some(false)
                    || row
                        .pointer("/configuration/repository")
                        .and_then(Value::as_str)
                        != Some(name)
                    || row.pointer("/configuration/base").and_then(Value::as_str) != Some(branch)
                    || !row
                        .pointer("/configuration/checks")
                        .and_then(Value::as_array)
                        .is_some_and(Vec::is_empty)
                    || !matches!(
                        row.pointer("/configuration/origin").and_then(Value::as_str),
                        Some("operator-declared" | "provider-discovered")
                    ))
            {
                return false;
            }
            if row.get("current").is_some_and(|value| !value.is_boolean())
                || (event
                    && row.get("current").and_then(Value::as_bool) == Some(false)
                    && !failures.is_empty())
                || (!event
                    && row.get("current").and_then(Value::as_bool) == Some(false)
                    && (!row.get("revision").is_none_or(Value::is_null)
                        || !failures.is_empty()
                        || !matches!(
                            row.get("state").and_then(Value::as_str),
                            Some("unavailable" | "not-configured")
                        )
                        || !row
                            .get("outcomes")
                            .and_then(Value::as_object)
                            .is_some_and(|items| items.is_empty())
                        || !row
                            .get("history")
                            .and_then(Value::as_array)
                            .is_some_and(|items| items.is_empty())))
            {
                return false;
            }
            if event && latest_projection {
                let context = row.get("context").unwrap_or(&Value::Null);
                let Some(workflow) = context.get("workflowId").and_then(Value::as_u64) else {
                    return false;
                };
                let Some(reference) = context.get("ref").and_then(Value::as_str) else {
                    return false;
                };
                let scope = format!("workflow:{workflow}");
                let Some(item) = row
                    .get("outcomes")
                    .and_then(|outcomes| outcomes.get(&scope))
                else {
                    return false;
                };
                if row.get("current").and_then(Value::as_bool) != Some(true)
                    || row.get("branch").and_then(Value::as_str) != Some(reference)
                    || !current_context_row(row, branches)
                    || !branches.get(reference).is_some_and(|anchor| {
                        anchor.get("current").and_then(Value::as_bool) == Some(false)
                    })
                    || !winners.insert((workflow, reference))
                    || !row
                        .get("outcomes")
                        .and_then(Value::as_object)
                        .is_some_and(|items| items.len() == 1 && items.contains_key(&scope))
                    || !row
                        .get("history")
                        .and_then(Value::as_array)
                        .is_some_and(|items| items.is_empty())
                    || item
                        .get("runId")
                        .and_then(Value::as_u64)
                        .is_none_or(|id| id == 0)
                    || item
                        .get("attempt")
                        .and_then(Value::as_u64)
                        .is_none_or(|attempt| attempt == 0)
                    || !std::iter::once(name)
                        .chain(
                            repo.get("aliases")
                                .and_then(Value::as_array)
                                .into_iter()
                                .flatten()
                                .filter_map(Value::as_str),
                        )
                        .any(|identity| {
                            item.get("url").and_then(Value::as_str)
                                == Some(
                                    format!(
                                        "https://github.com/{identity}/actions/runs/{}",
                                        item.get("runId").unwrap_or(&Value::Null)
                                    )
                                    .as_str(),
                                )
                        })
                {
                    return false;
                }
            }
            if active && row.get("state").and_then(Value::as_str) == Some("not-configured") {
                not_configured += 1;
            }
            let current = if event {
                current_context_row(row, branches)
            } else {
                current_branch_row(row)
            };
            if !active || !monitored {
                retained += u64::from(!failures.is_empty());
            } else if current {
                branches_count += 1;
                attention += u64::from(
                    !failures.is_empty()
                        || row.get("state").and_then(Value::as_str) == Some("failed"),
                );
                pending += u64::from(row.get("state").and_then(Value::as_str) == Some("pending"));
                unavailable +=
                    u64::from(row.get("state").and_then(Value::as_str) == Some("unavailable"));
            }
        }
    }
    let expected = [
        ("enrolledRepositories", repositories.len() as u64),
        ("activeRepositories", active_repositories),
        ("retained", retained),
        ("notConfigured", not_configured),
        ("branches", branches_count),
        ("attention", attention),
        ("pending", pending),
        ("unavailable", unavailable),
    ];
    expected.iter().all(|(key, count)| {
        raw.get("summary")
            .and_then(|summary| summary.get(*key))
            .and_then(Value::as_u64)
            == Some(*count)
    }) && tasks.iter().all(|task| {
        task.get("taskPath").and_then(Value::as_str).is_some()
            && task.get("repository").and_then(Value::as_str).is_some()
            && (task.get("result").is_none_or(Value::is_null)
                || (matches!(
                    task.pointer("/result/state").and_then(Value::as_str),
                    Some("passed" | "failed")
                ) && task.pointer("/result/revision").is_some_and(valid_revision)
                    && task
                        .pointer("/result/deliveredRevision")
                        .is_some_and(valid_revision)
                    && task
                        .pointer("/result/checkedAt")
                        .and_then(Value::as_str)
                        .is_some()
                    && task
                        .pointer("/result/outcomes")
                        .and_then(Value::as_object)
                        .is_some_and(|items| !items.is_empty())
                    && valid_outcomes(
                        task.pointer("/result/outcomes").unwrap_or(&Value::Null),
                        task.pointer("/result/revision").and_then(Value::as_str),
                        if task.pointer("/result/state").and_then(Value::as_str) == Some("passed") {
                            Some("passed")
                        } else {
                            None
                        },
                    )))
    })
}

pub fn snapshot_from_raw(
    request: RemoteCiMonitorStartRequest,
    checked_at: String,
    raw: Value,
) -> RemoteCiMonitorSnapshot {
    if !valid_branch_health(&raw)
        || raw.get("workspace").and_then(Value::as_str) != Some(request.workspace_root.as_str())
    {
        return unavailable_snapshot(
            request.workspace_root,
            checked_at,
            "Unsupported protected-branch health contract; use matching app and helper".into(),
        );
    }
    let summary = raw.get("summary").unwrap_or(&Value::Null);
    let repositories = value_u64(summary, "activeRepositories");
    let branches = value_u64(summary, "branches");
    let attention = value_u64(summary, "attention");
    let unavailable = value_u64(summary, "unavailable");
    let pending = value_u64(summary, "pending");
    let error = raw.get("error").and_then(Value::as_str).map(str::to_owned);
    let state = if attention > 0 {
        "failed"
    } else if error.is_some() || unavailable > 0 {
        "unavailable"
    } else if repositories == 0 || branches == 0 {
        "unknown"
    } else if pending > 0 {
        "pending"
    } else {
        "passed"
    };
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root: request.workspace_root,
        state: state.to_string(),
        summary: format!("Remote CI: {repositories} repositories, {branches} contexts, {attention} need attention, {pending} pending, {unavailable} unavailable"),
        active: 0,
        resolved: 0,
        failed: 0,
        unavailable: 0,
        merge_pending: 0,
        changed_tasks: 0,
        raw,
        error,
    }
}

#[cfg(test)]
mod recovered_alarm_tests;
