use serde_json::Value;

pub(super) fn validate_remote_ci_repair_inspect(value: &Value) -> bool {
    let run_id = value.get("runId").unwrap_or(&Value::Null);
    let epics = value.get("epics").and_then(Value::as_array);
    let selection = value.get("selection").and_then(Value::as_str);
    run_id.as_u64().is_some_and(|id| id > 0)
        && value
            .get("attempt")
            .and_then(Value::as_u64)
            .is_some_and(|attempt| attempt > 0)
        && value
            .get("headSha")
            .and_then(Value::as_str)
            .is_some_and(|sha| sha.len() == 40)
        && value.get("scope").and_then(Value::as_str) == Some("protected-run-v2")
        && epics == value.get("availableEpics").and_then(Value::as_array)
        && epics.is_some_and(|items| validate_epics_list(items))
        && value
            .get("destinationDiagnostics")
            .and_then(Value::as_array)
            .is_some_and(|items| {
                items.len() <= 100
                    && items.iter().all(|item| {
                        item.as_object().is_some_and(|fields| fields.len() == 4)
                            && ["epicPath", "label", "message"].iter().all(|key| {
                                item.get(*key).and_then(Value::as_str).is_some_and(|text| {
                                    !text.is_empty() && text.chars().count() <= 512
                                })
                            })
                            && matches!(
                                item.get("kind").and_then(Value::as_str),
                                Some("setup-required" | "unavailable")
                            )
                            && !epics.is_some_and(|epics| {
                                epics
                                    .iter()
                                    .any(|epic| epic.get("path") == item.get("epicPath"))
                            })
                    })
            })
        && selection
            .is_some_and(|snapshot| !snapshot.is_empty() && snapshot.chars().count() <= 16000)
        && value
            .get("failures")
            .and_then(Value::as_array)
            .is_some_and(|items| {
                if items.is_empty() {
                    let failure = value.get("runFailure").unwrap_or(&Value::Null);
                    failure.as_object().is_some_and(|fields| fields.len() == 5)
                        && failure.get("kind").and_then(Value::as_str) == Some("no-jobs")
                        && failure.get("status").and_then(Value::as_str) == Some("completed")
                        && matches!(
                            failure.get("conclusion").and_then(Value::as_str),
                            Some("failure" | "timed_out" | "action_required")
                        )
                        && failure.get("cause") == Some(&Value::Null)
                        && selection
                            .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                            .is_some_and(|selection| {
                                selection.get("runFailure") == Some(failure)
                                    && selection.get("failures").and_then(Value::as_array)
                                        == Some(items)
                                    && ["scope", "runId", "attempt", "headSha"]
                                        .into_iter()
                                        .all(|key| selection.get(key) == value.get(key))
                                    && selection
                                        .get("repository")
                                        .and_then(Value::as_str)
                                        .is_some_and(|repo| {
                                            let url = format!(
                                                "https://github.com/{repo}/actions/runs/{run_id}"
                                            );
                                            failure.get("runUrl").and_then(Value::as_str)
                                                == Some(url.as_str())
                                        })
                            })
                } else {
                    value.get("runFailure").is_none()
                        && items.len() <= 64
                        && items.iter().all(|item| {
                            item.get("jobId")
                                .and_then(Value::as_u64)
                                .is_some_and(|id| id > 0)
                                && item
                                    .get("name")
                                    .and_then(Value::as_str)
                                    .is_some_and(|name| !name.is_empty() && name.len() <= 2048)
                                && item
                                    .get("jobUrl")
                                    .and_then(Value::as_str)
                                    .is_some_and(|url| !url.is_empty())
                                && matches!(
                                    item.get("conclusion").and_then(Value::as_str),
                                    Some("failure" | "timed_out" | "action_required")
                                )
                        })
                }
            })
}

fn validate_epics_list(items: &[Value]) -> bool {
    items.len() <= 100
        && items
            .iter()
            .map(|item| item.get("path").and_then(Value::as_str))
            .collect::<std::collections::HashSet<_>>()
            .len()
            == items.len()
        && items.iter().all(|item| {
            ["path", "label"].into_iter().all(|key| {
                item.get(key)
                    .and_then(Value::as_str)
                    .is_some_and(|text| !text.is_empty())
            })
        })
}
