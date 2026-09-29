//! Action-specific policy: local observations constrain delivery, not live repair.
use pivan_domain::task::local_validation::LocalValidation;
use serde_json::Value;

pub fn validate_repair(metadata: &Value, status: &str) -> Result<(), String> {
    if !matches!(metadata["schemaVersion"].as_u64(), Some(1 | 2))
        || metadata["modeType"] != "Dispatcher-managed"
        || metadata["autonomyLevel"] != "A3"
        || status != "🟡 In progress"
    {
        return Err("Repair requires an unfinished A3 task and compatible lifecycle schema".into());
    }
    let scheduler = &metadata["scheduler"];
    if scheduler["runState"] != "running" && !legacy_local_failure(metadata) {
        return Err(
            "Repair cannot resolve stopped execution, human gates or unknown failure".into(),
        );
    }
    // These are independent unresolved execution/security/hosted gates. Local
    // outcomes live in localValidation, never hidden by editing guardrail status.
    super::continuation::validate_remaining_gates(metadata)?;
    if metadata["schemaVersion"] == 2 {
        let validation: LocalValidation =
            serde_json::from_value(metadata["localValidation"].clone())
                .map_err(|_| "Malformed local validation evidence")?;
        validation.validate()?;
    }
    Ok(())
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
