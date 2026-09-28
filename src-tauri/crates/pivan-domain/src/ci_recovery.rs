//! Hosted-CI recovery admission is distinct from delivery and notification consent.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Episode {
    pub started_at: i64,
    pub attempts: Vec<Attempt>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Attempt {
    pub fingerprint: String,
    pub condition: String,
    pub diagnosis: String,
    pub claimed_at: i64,
    pub outcome: String,
}

impl Episode {
    pub fn within_deadline(&self, now: i64) -> bool {
        now.checked_sub(self.started_at)
            .is_some_and(|elapsed| (0..3600).contains(&elapsed))
    }
    pub fn admit(
        &mut self,
        now: i64,
        fingerprint: &str,
        condition: &str,
        diagnosis: &str,
    ) -> Result<(), String> {
        if !self.within_deadline(now) || self.attempts.len() >= 3 {
            return Err("Hosted recovery episode budget exhausted; no automatic replay".into());
        }
        if [fingerprint, condition, diagnosis]
            .iter()
            .any(|v| v.trim().is_empty() || v.len() > 4096)
        {
            return Err(
                "Recovery requires bounded diagnosis, fingerprint and changed condition".into(),
            );
        }
        if self
            .attempts
            .iter()
            .any(|a| a.fingerprint == fingerprint && a.condition == condition)
        {
            return Err("Hosted recovery made no progress for this fingerprint/condition".into());
        }
        if self
            .attempts
            .last()
            .is_some_and(|a| !matches!(a.outcome.as_str(), "accepted" | "rejected"))
        {
            return Err(
                "Previous recovery claim is incomplete/uncertain; inspect retained evidence".into(),
            );
        }
        self.attempts.push(Attempt {
            fingerprint: fingerprint.into(),
            condition: condition.into(),
            diagnosis: diagnosis.into(),
            claimed_at: now,
            outcome: "claimed".into(),
        });
        Ok(())
    }
}

pub fn authority(metadata: &Value) -> Value {
    let fields = [
        "schemaVersion",
        "modeType",
        "autonomyLevel",
        "ownerSession",
        "allowedActions",
        "forbiddenActions",
        "stopConditions",
        "hitlGates",
        "timeBudget",
    ];
    Value::Object(
        fields
            .into_iter()
            .map(|key| (key.into(), metadata[key].clone()))
            .collect(),
    )
}

/// Conservative admission: never interpret prose as a waiver of a saved gate.
pub fn validate(metadata: &Value, status: &str) -> Result<(), String> {
    if metadata["schemaVersion"] != 1
        || metadata["modeType"] != "Dispatcher-managed"
        || metadata["autonomyLevel"] != "A3"
        || status != "🟡 In progress"
    {
        return Err("Hosted recovery requires an unfinished originally authorized A3 task".into());
    }
    let scheduler = &metadata["scheduler"];
    for key in ["pauseRequested", "stopRequested"] {
        if !scheduler[key].is_null() && scheduler[key] != false {
            return Err("Explicit Stop/Pause fences hosted recovery".into());
        }
    }
    if !matches!(scheduler["runState"].as_str(), Some("running" | "failed"))
        || (scheduler["runState"] == "failed"
            && (metadata["substate"] != "CI failed" || metadata["currentLane"] != "Review/PR"))
    {
        return Err("Only a native-recorded hosted-CI stop is eligible".into());
    }
    if metadata["hitlGates"]
        .as_object()
        .is_none_or(|gates| gates.values().any(|gate| gate != false))
        || metadata["allowedActions"]
            .as_array()
            .is_none_or(|items| !items.is_empty())
        || metadata["forbiddenActions"]
            .as_array()
            .is_none_or(|items| !items.is_empty())
        || metadata["stopConditions"]
            .as_array()
            .is_none_or(|items| !items.is_empty())
        || !metadata["timeBudget"].is_null()
    {
        return Err("Saved human/action/deadline policy requires explicit recovery routing".into());
    }
    if metadata["guardrails"].as_array().is_none_or(|items| {
        items.iter().any(|g| {
            matches!(
                g["status"].as_str(),
                Some("failed" | "needs-operator" | "blocked")
            )
        })
    }) {
        return Err("Independent guardrail remains blocking".into());
    }
    Ok(())
}

pub fn resume_metadata(
    metadata: &Value,
    rpc: &str,
    at: &str,
    receipt: &str,
) -> Result<Value, String> {
    let mut result = metadata.clone();
    let history = result["historicalExecutionEvidence"]
        .as_array_mut()
        .ok_or("Missing historical evidence")?;
    for field in [
        "handoffEvidence",
        "handoffNextAction",
        "handoffResumePrompt",
        "pushback",
        "scheduler",
    ] {
        history.push(serde_json::json!({"field":field,"value":metadata[field],"reason":"Native bounded hosted-CI recovery; prior stop remains evidence"}));
    }
    result["transitions"].as_array_mut().ok_or("Missing transitions")?.push(serde_json::json!({
        "at":at,"phase":"implementation","fromLane":metadata["currentLane"],"toLane":"Coding",
        "reason":"Native hosted-CI recovery admitted","evidence":receipt,"nextAction":"Diagnose within retained episode budget; local validation/smoke and ordinary delivery gates remain"
    }));
    result["currentLane"] = serde_json::json!("Coding");
    result["substate"] = serde_json::json!("Running");
    result["scheduler"]["runState"] = serde_json::json!("running");
    result["scheduler"]["piSession"] = serde_json::json!(rpc);
    result["scheduler"]["lastOutcome"] =
        serde_json::json!("Native bounded hosted-CI recovery admitted; not a delivery pass");
    result["scheduler"]["stopReason"] = Value::Null;
    result["handoffEvidence"] = serde_json::json!(receipt);
    result["handoffNextAction"] = serde_json::json!("Continue the original task within native recovery budget; required checks still gate delivery");
    result["handoffResumePrompt"] = Value::Null;
    result["pushback"] = Value::Null;
    result["lastUpdated"] = serde_json::json!(at);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn episode_survives_serialization_and_never_resets_or_replays_uncertainty() {
        let mut e = Episode {
            started_at: 100,
            attempts: vec![],
        };
        e.admit(101, "run/1", "sha1", "Inspect first current failure")
            .unwrap();
        let bytes = serde_json::to_vec(&e).unwrap();
        let mut restored: Episode = serde_json::from_slice(&bytes).unwrap();
        assert!(restored
            .admit(102, "run/2", "sha2", "Changed source")
            .is_err());
        restored.attempts[0].outcome = "accepted".into();
        assert!(restored
            .admit(102, "run/1", "sha1", "Renamed diagnosis")
            .is_err());
        restored
            .admit(102, "run/2", "sha2", "Changed source")
            .unwrap();
        restored.attempts[1].outcome = "accepted".into();
        restored
            .admit(103, "run/3", "sha3", "Changed source")
            .unwrap();
        restored.attempts[2].outcome = "accepted".into();
        assert!(restored
            .admit(104, "run/4", "sha4", "Changed source")
            .is_err());
        assert!(e.admit(3700, "run/2", "sha2", "Changed source").is_err());
        assert!(e.admit(99, "run/2", "sha2", "Clock reversal").is_err());
        e.started_at = i64::MIN;
        assert!(!e.within_deadline(i64::MAX));
        assert!(e
            .admit(i64::MAX, "run/2", "sha2", "Corrupt retained time")
            .is_err());
    }
}
