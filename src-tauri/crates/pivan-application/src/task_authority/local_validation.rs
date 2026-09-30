//! Action-specific policy: local observations constrain delivery, not live repair.
use pivan_domain::task::local_validation::LocalValidation;
use serde_json::Value;

pub fn validate_repair(metadata: &Value, status: &str) -> Result<(), String> {
    if !matches!(metadata["schemaVersion"].as_u64(), Some(1 | 2 | 3))
        || metadata["modeType"] != "Dispatcher-managed"
        || metadata["autonomyLevel"] != "A3"
        || status != "🟡 In progress"
    {
        return Err("Repair requires an unfinished A3 task and compatible lifecycle schema".into());
    }
    let scheduler = &metadata["scheduler"];
    if scheduler["runState"] != "running" && !legacy_local_failure(metadata) {
        return Err(repair_route_guidance(metadata, status));
    }
    // These are independent unresolved execution/security/hosted gates. Local
    // outcomes live in localValidation, never hidden by editing guardrail status.
    super::continuation::validate_remaining_gates(metadata)?;
    if matches!(metadata["schemaVersion"].as_u64(), Some(2 | 3)) {
        let validation: LocalValidation =
            serde_json::from_value(metadata["localValidation"].clone())
                .map_err(|_| "Malformed local validation evidence")?;
        validation.validate()?;
    }
    Ok(())
}

fn task_shape(metadata: &Value, status: &str) -> String {
    let lane = metadata["currentLane"].as_str().unwrap_or("unknown");
    let substate = metadata["substate"].as_str().unwrap_or("unknown");
    let run_state = metadata["scheduler"]["runState"]
        .as_str()
        .unwrap_or("unknown");
    format!("status={status}, lane={lane}, substate={substate}, runState={run_state}")
}

fn repair_route_guidance(metadata: &Value, status: &str) -> String {
    let scheduler = &metadata["scheduler"];
    let lane = metadata["currentLane"].as_str();
    let substate = metadata["substate"].as_str();
    let run_state = scheduler["runState"].as_str().unwrap_or("unknown");
    let route = if lane == Some("Review/PR")
        && substate == Some("Needs operator")
        && run_state == "needs-operator"
    {
        "this is an operator gate; after explicit operator resolution in the same live conversation, use task-continue, not task-recover"
    } else if run_state == "running" {
        "the worker is already running; use task-check for required local evidence, then checkpoint normally"
    } else if run_state == "failed" && substate == Some("Validation failed") {
        "only exact-owner legacy Validation failed or native required-check evidence can be repaired; use task-check/task-recover for that recorded local failure, otherwise stop on the real gate"
    } else if matches!(run_state, "succeeded" | "cancelled" | "blocked")
        || status != "🟡 In progress"
    {
        "terminal, cancelled or blocked tasks cannot use same-worker local repair; resolve lifecycle state or normal Resume only when the worker is disconnected and unfinished"
    } else {
        "inspect retained native evidence; disconnected unfinished tasks use normal Resume, while failed guardrails/CI or unknown failures are not same-worker repair cases"
    };
    format!(
        "Repair cannot resolve stopped execution, human gates or unknown failure. Current task state: {}. Next route: {route}.",
        task_shape(metadata, status)
    )
}

pub fn legacy_local_failure(metadata: &Value) -> bool {
    metadata["schemaVersion"] == 1
        && metadata["scheduler"]["runState"] == "failed"
        && metadata["currentLane"] == "Review/PR"
        && metadata["substate"] == "Validation failed"
}

/// Only the native exact-owner adapter supplies the observed legacy digest.
/// This preserves an unresolved fact, not a manufactured native check receipt.
pub fn reconcile(
    metadata: &Value,
    legacy_digest: Option<String>,
    at: &str,
) -> Result<Value, String> {
    let mut result = metadata.clone();
    if metadata["schemaVersion"] == 1 {
        let validation = LocalValidation {
            legacy_failure: legacy_digest,
            ..Default::default()
        };
        result["schemaVersion"] = serde_json::json!(2);
        result["localValidation"] = serde_json::to_value(validation).map_err(|e| e.to_string())?;
    }
    if legacy_local_failure(metadata) {
        result["historicalExecutionEvidence"].as_array_mut().ok_or("Missing history")?.push(serde_json::json!({
            "field":"legacyLocalFailure", "value": metadata,
            "reason":"Exact-owner native reconciliation permits repair only; failure remains unresolved"
        }));
        result["scheduler"]["runState"] = serde_json::json!("running");
        result["scheduler"]["lastOutcome"] =
            serde_json::json!("Same worker repairing; legacy local validation remains unresolved");
        result["currentLane"] = serde_json::json!("QA");
        result["substate"] = serde_json::json!("Running");
        result["handoffEvidence"] = serde_json::json!(
            "Legacy local failure retained in localValidation; no delivery permission"
        );
        result["handoffNextAction"] =
            serde_json::json!("Diagnose, repair and record current final validation and smoke");
        result["handoffResumePrompt"] = Value::Null;
        // Pushback is not cleared: independent restrictions remain visible.
        result["transitions"].as_array_mut().ok_or("Missing transitions")?.push(serde_json::json!({
            "at":at,"phase":"qa","fromLane":metadata["currentLane"],"toLane":"QA",
            "reason":"Native same-worker local repair reconciliation","evidence":null,"nextAction":null
        }));
    }
    result["lastUpdated"] = serde_json::json!(at);
    Ok(result)
}
