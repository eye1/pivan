//! Recovery restores bookkeeping, never consent, worker launch or lifecycle Done.
use pivan_domain::task_authority::recovery::{CheckKind, RecoveryContract, RecoveryRequest};
use serde_json::Value;
use std::collections::BTreeSet;

pub fn validate_contract(contract: &RecoveryContract) -> Result<(), String> {
    let mut ids = BTreeSet::new();
    if contract.schema_version != 1
        || contract.requirements.is_empty()
        || contract.requirements.len() > 16
    {
        return Err("Recovery requires a versioned, bounded required-check contract".into());
    }
    for requirement in &contract.requirements {
        let valid_name = |name: &str| {
            !name.is_empty()
                && name.len() <= 80
                && name
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
        };
        if requirement.kind == CheckKind::Focused
            || !valid_name(&requirement.id)
            || !valid_name(&requirement.repository)
            || !ids.insert(&requirement.id)
            || requirement.argv.is_empty()
            || requirement.argv.len() > 64
            || requirement
                .argv
                .iter()
                .any(|arg| arg.is_empty() || arg.len() > 4096 || arg.contains('\0'))
        {
            return Err("Invalid or duplicate required-check declaration".into());
        }
    }
    if !contract
        .requirements
        .iter()
        .any(|r| r.kind == CheckKind::FinalValidation)
    {
        return Err("Recovery contract must include required final validation".into());
    }
    Ok(())
}

/// Authority fields are frozen at fresh launch, not inferred from recovery prose.
pub fn authority(metadata: &Value) -> Value {
    let mut result = serde_json::Map::new();
    for field in [
        "modeType",
        "autonomyLevel",
        "allowedActions",
        "forbiddenActions",
        "stopConditions",
        "hitlGates",
    ] {
        result.insert(field.into(), metadata[field].clone());
    }
    Value::Object(result)
}

pub fn validate(metadata: &Value, status: &str) -> Result<(), String> {
    if metadata["schemaVersion"] != 1
        || metadata["modeType"] != "Dispatcher-managed"
        || metadata["autonomyLevel"] != "A3"
        || status != "🟡 In progress"
    {
        return Err("Recovery requires an unfinished A3 task in its original worker".into());
    }
    let scheduler = &metadata["scheduler"];
    if !matches!(scheduler["runState"].as_str(), Some("running" | "failed")) {
        return Err(
            "Recovery cannot resolve human gates, cancellation or terminal execution".into(),
        );
    }
    if scheduler["runState"] == "failed"
        && (metadata["currentLane"] != "Review/PR" || metadata["substate"] != "Validation failed")
    {
        return Err("Only a native-recorded local check failure is recoverable".into());
    }
    super::continuation::validate_remaining_gates(metadata)
}

pub fn apply(
    metadata: &Value,
    request: &RecoveryRequest,
    at: &str,
    receipts: Value,
) -> Result<Value, String> {
    let lane = match request.phase.as_str() {
        "implementation" => "Coding",
        "qa" => "QA",
        "review-pr" => "Review/PR",
        "integrate" => "Integrate",
        _ => return Err("Unsupported recovery phase".into()),
    };
    if request.task_recover != 1
        || request.next_action.trim().is_empty()
        || request.evidence.trim().is_empty()
        || request.next_action.len() > 4096
        || request.evidence.len() > 4096
    {
        return Err("Recovery needs bounded next action and evidence context".into());
    }
    let mut result = metadata.clone();
    archive(
        &mut result,
        metadata,
        "Native evidenced same-worker recovery",
    )?;
    result["historicalExecutionEvidence"].as_array_mut().ok_or("Missing history")?.push(serde_json::json!({
        "field":"nativeRecoveryReceipts", "value":receipts, "reason":"Required checks observed by native execution; cancelled smoke is not a pass"
    }));
    result["transitions"].as_array_mut().ok_or("Missing transition history")?.push(serde_json::json!({
        "at":at,"phase":request.phase,"fromLane":metadata["currentLane"],"toLane":lane,
        "reason":"Native evidenced same-worker recovery","evidence":format!("{} (request {})",request.evidence,request.id),"nextAction":request.next_action
    }));
    result["currentLane"] = serde_json::json!(lane);
    result["substate"] = serde_json::json!(if lane == "Review/PR" {
        "PR open"
    } else {
        "Running"
    });
    result["scheduler"]["runState"] = serde_json::json!("running");
    result["scheduler"]["lastOutcome"] =
        serde_json::json!("Native evidenced same-worker recovery; remaining close gates apply");
    result["lastUpdated"] = serde_json::json!(at);
    result["handoffEvidence"] = serde_json::json!(request.evidence);
    result["handoffNextAction"] = serde_json::json!(request.next_action);
    result["handoffResumePrompt"] = Value::Null;
    result["pushback"] = Value::Null;
    Ok(result)
}

pub fn record_failure(
    metadata: &Value,
    requirement: &str,
    request_id: &str,
    at: &str,
) -> Result<Value, String> {
    let mut result = metadata.clone();
    archive(
        &mut result,
        metadata,
        "Native required-check outcome retained",
    )?;
    let evidence = format!("Required local check {requirement} failed or incomplete (native request {request_id}); diagnose under task policy, then rerun required checks and use task-recover");
    result["transitions"].as_array_mut().ok_or("Missing transition history")?.push(serde_json::json!({
        "at":at,"phase":"validation-failed","fromLane":metadata["currentLane"],"toLane":"Review/PR",
        "reason":evidence,"evidence":null,"nextAction":null
    }));
    result["currentLane"] = serde_json::json!("Review/PR");
    result["substate"] = serde_json::json!("Validation failed");
    result["scheduler"]["runState"] = serde_json::json!("failed");
    result["scheduler"]["lastOutcome"] = serde_json::json!(evidence);
    result["handoffEvidence"] = serde_json::json!(evidence);
    result["handoffNextAction"] = serde_json::json!("Diagnose within task authority; task-check records fresh evidence, task-recover restores bookkeeping only");
    result["lastUpdated"] = serde_json::json!(at);
    Ok(result)
}

fn archive(result: &mut Value, original: &Value, reason: &str) -> Result<(), String> {
    let history = result["historicalExecutionEvidence"]
        .as_array_mut()
        .ok_or("Missing history")?;
    for field in [
        "handoffEvidence",
        "handoffNextAction",
        "handoffResumePrompt",
        "pushback",
    ] {
        history.push(serde_json::json!({"field":field,"value":original[field],"reason":reason}));
    }
    history.push(serde_json::json!({"field":"scheduler.lastOutcome","value":original["scheduler"]["lastOutcome"],"reason":reason}));
    Ok(())
}
