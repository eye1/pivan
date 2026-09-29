//! Continuation grants only active bookkeeping in the existing worker. Saved
//! HITL configuration is not an approval, and no launch/finalization is performed.
use pivan_domain::task_authority::continuation::ContinueRequest;
use serde_json::Value;

pub fn validate(metadata: &Value, status: &str) -> Result<(), String> {
    let scheduler = &metadata["scheduler"];
    if !matches!(metadata["schemaVersion"].as_u64(), Some(1 | 2))
        || metadata["modeType"] != "Dispatcher-managed"
        || status != "🟡 In progress"
        || metadata["currentLane"] != "Review/PR"
        || metadata["substate"] != "Needs operator"
        || scheduler["runState"] != "needs-operator"
    {
        return Err(
            "Continuation requires an unfinished needs-operator task in this live worker".into(),
        );
    }
    validate_remaining_gates(metadata)
}

pub(super) fn validate_remaining_gates(metadata: &Value) -> Result<(), String> {
    let scheduler = &metadata["scheduler"];
    if scheduler["stopRequested"].as_bool() != Some(false) && !scheduler["stopRequested"].is_null()
        || scheduler["pauseRequested"].as_bool() != Some(false)
            && !scheduler["pauseRequested"].is_null()
    {
        return Err("Stop/pause remains a gate; continuation refused".into());
    }
    let guardrails = metadata["guardrails"]
        .as_array()
        .ok_or("Missing guardrail evidence")?;
    if guardrails
        .iter()
        .any(|gate| matches!(gate["status"].as_str(), Some("failed" | "needs-operator")))
    {
        return Err("Failed or unresolved guardrail remains; continuation cannot waive it".into());
    }
    if metadata["remoteCi"]["activeRequests"]
        .as_array()
        .is_some_and(|requests| requests.iter().any(|request| request["state"] == "failed"))
        || metadata["repositories"]
            .as_array()
            .is_some_and(|repositories| {
                repositories.iter().any(|repository| {
                    repository["pullRequests"].as_array().is_some_and(|prs| {
                        prs.iter().any(|pr| {
                            pr["ci"].as_str().is_some_and(|ci| {
                                let ci = ci.to_ascii_lowercase();
                                ["fail", "error", "cancel", "timed_out"]
                                    .iter()
                                    .any(|word| ci.contains(word))
                            })
                        })
                    })
                })
            })
    {
        return Err("Failed CI remains; continuation cannot waive it".into());
    }
    Ok(())
}

pub fn apply(metadata: &Value, request: &ContinueRequest, at: &str) -> Result<Value, String> {
    let lane = match request.phase.as_str() {
        "implementation" => "Coding",
        "qa" => "QA",
        "review-pr" => "Review/PR",
        "integrate" => "Integrate",
        _ => return Err("Unsupported continuation phase".into()),
    };
    if request.task_continue != 1
        || request.next_action.trim().is_empty()
        || request.evidence.trim().is_empty()
        || request.next_action.len() > 4096
        || request.evidence.len() > 4096
    {
        return Err(
            "Continuation requires bounded next action and explicit gate-resolution evidence"
                .into(),
        );
    }
    let mut result = metadata.clone();
    let history = result["historicalExecutionEvidence"]
        .as_array_mut()
        .ok_or("Missing historical evidence array")?;
    for field in [
        "handoffEvidence",
        "handoffNextAction",
        "handoffResumePrompt",
        "pushback",
    ] {
        history.push(serde_json::json!({"field":field,"value":metadata[field],"reason":"Same-worker operator gate resolution; previous outcome retained"}));
    }
    history.push(serde_json::json!({"field":"scheduler.lastOutcome","value":metadata["scheduler"]["lastOutcome"],"reason":"Same-worker operator gate resolution; previous outcome retained"}));
    result["transitions"].as_array_mut().ok_or("Missing transition evidence array")?.push(serde_json::json!({
        "at":at,"phase":request.phase,"fromLane":metadata["currentLane"],"toLane":lane,
        "reason":"Native operator-authorized same-worker continuation",
        "evidence":format!("{} (request {}; operator message {})",request.evidence,request.id,request.operator_message_id),
        "nextAction":request.next_action
    }));
    result["currentLane"] = serde_json::json!(lane);
    result["substate"] = serde_json::json!(if lane == "Review/PR" {
        "PR open"
    } else {
        "Running"
    });
    result["scheduler"]["runState"] = serde_json::json!("running");
    result["scheduler"]["lastOutcome"] =
        serde_json::json!("Native operator-authorized same-worker continuation");
    result["lastUpdated"] = serde_json::json!(at);
    result["handoffEvidence"] = serde_json::json!(request.evidence);
    result["handoffNextAction"] = serde_json::json!(request.next_action);
    // Historical hints remain available above, not as an active gate projection.
    result["handoffResumePrompt"] = Value::Null;
    result["pushback"] = Value::Null;
    Ok(result)
}
