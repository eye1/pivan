//! Read-only codecs for retained hosted-ci-recovery-v1 artifacts.
//!
//! These records describe the removed schema1 execution engine. There is no
//! admission, budget renewal, metadata projection, writer or launch capability.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;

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

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoricalAuthority {
    pub workspace: PathBuf,
    pub workspace_identity: String,
    pub task: String,
    pub task_identity: String,
    pub run: String,
    pub rpc: String,
    pub history: String,
    pub policy: Value,
    pub packet: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoricalStop {
    pub authority: HistoricalAuthority,
    pub metadata: Value,
    pub checklist: String,
    pub sources: BTreeMap<String, String>,
    pub failures: Vec<crate::ci_notification::Failure>,
    pub episode: Episode,
    pub request: String,
    pub state: String,
    pub history_digest: Option<String>,
    pub session_id: Option<String>,
    pub session_name: Option<String>,
    pub owner_pid: u32,
    #[serde(default)]
    pub evidence: Vec<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct HistoricalRevocation {
    pub revoked: bool,
}

pub fn parse_historical_ledger(bytes: &[u8]) -> Result<BTreeMap<String, HistoricalStop>, String> {
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("Historical recovery ledger exceeds retained 8 MiB budget".into());
    }
    let records: BTreeMap<String, HistoricalStop> = serde_json::from_slice(bytes)
        .map_err(|e| format!("Historical recovery ledger invalid: {e}"))?;
    if records.len() > 256 {
        return Err("Historical recovery ledger exceeds retained record budget".into());
    }
    Ok(records)
}

pub fn parse_historical_revocation(bytes: &[u8]) -> Result<HistoricalRevocation, String> {
    if bytes.len() > 1024 {
        return Err("Historical revocation exceeds budget".into());
    }
    serde_json::from_slice(bytes).map_err(|e| format!("Historical revocation invalid: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stop(state: &str) -> Value {
        serde_json::json!({
            "authority":{"workspace":"/retained/ws","workspaceIdentity":"1:2",
                "task":"/retained/task","taskIdentity":"1:3","run":"old-run",
                "rpc":"old-rpc","history":"/expired/history.jsonl","policy":{"schemaVersion":1},"packet":"old-digest"},
            "metadata":{"schemaVersion":1,"currentLane":"Review/PR","substate":"CI failed",
                "scheduler":{"runState":"failed"}},
            "checklist":"## Status: 🟡 In progress","sources":{"repo":"expired-source-proof"},
            "failures":[],"episode":{"startedAt":100,"attempts":[{"fingerprint":"run/1",
                "condition":"old-sha","diagnosis":"retained failure","claimedAt":101,"outcome":state}]},
            "request":"old-request","state":state,"historyDigest":null,"sessionId":"old-session",
            "sessionName":"Original work","ownerPid":42,"evidence":[{"unavailable":"expired-log"}]
        })
    }

    #[test]
    fn all_retained_outcomes_roundtrip_without_projecting_or_reopening_tasks() {
        for state in [
            "queued",
            "claimed",
            "committing",
            "accepted",
            "rejected",
            "uncertain",
            "revoked",
        ] {
            let original = serde_json::json!({"/expired/history.jsonl":stop(state)});
            let bytes = serde_json::to_vec(&original).unwrap();
            let records = parse_historical_ledger(&bytes).unwrap();
            assert_eq!(serde_json::to_value(records).unwrap(), original);
            assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), original);
        }
    }

    #[test]
    fn missing_old_optional_evidence_is_readable_not_reconstructed() {
        let mut value = stop("uncertain");
        value.as_object_mut().unwrap().remove("evidence");
        let bytes = serde_json::to_vec(&serde_json::json!({"history":value})).unwrap();
        let records = parse_historical_ledger(&bytes).unwrap();
        assert!(records["history"].evidence.is_empty());
        assert_eq!(
            records["history"].authority.history,
            "/expired/history.jsonl"
        );
    }

    #[test]
    fn malformed_and_oversized_history_refuses_without_salvaging_authority() {
        assert!(parse_historical_ledger(b"broken").is_err());
        assert!(parse_historical_ledger(&vec![b' '; 8 * 1024 * 1024 + 1]).is_err());
        let mut bad = stop("accepted");
        bad["newPermission"] = serde_json::json!(true);
        assert!(parse_historical_ledger(
            &serde_json::to_vec(&serde_json::json!({"history":bad})).unwrap()
        )
        .is_err());
        let too_many: BTreeMap<_, _> = (0..257).map(|i| (i.to_string(), stop("queued"))).collect();
        assert!(parse_historical_ledger(&serde_json::to_vec(&too_many).unwrap()).is_err());
    }

    #[test]
    fn revocation_remains_a_strict_historical_fact() {
        let bytes = br#"{"revoked":true}"#;
        assert!(parse_historical_revocation(bytes).unwrap().revoked);
        assert!(parse_historical_revocation(br#"{"revoked":"true"}"#).is_err());
        assert!(parse_historical_revocation(br#"{"revoked":true,"resume":true}"#).is_err());
        assert!(parse_historical_revocation(&vec![b' '; 1025]).is_err());
    }
}
