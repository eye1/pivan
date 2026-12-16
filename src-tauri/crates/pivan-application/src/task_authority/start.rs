use pivan_domain::pi_live::is_valid_thinking_level;
use pivan_domain::task_authority::{ChainNode, StartAttempt, StartRequest};
use serde_json::Value;

pub trait StartEvidence {
    fn canonical_target(&self, target: &str) -> Result<(), String>;
    fn directory_identity(&self, target: &str) -> Result<String, String>;
    fn verify_target(&self, target: &str) -> Result<(), String>;
    fn approve_chain(&self, snapshot: &[ChainNode]) -> Result<(), String>;
    fn revoke(&self, target: &str) -> Result<(), String>;
    fn task_metadata(&self, target: &str) -> Result<Value, String>;
    fn verify_ready(&self, target: &str) -> Result<(), String>;
    fn persist_launch(
        &self,
        id: &str,
        target: &str,
        rpc: &str,
        session: &str,
    ) -> Result<(), String>;
}

pub fn validate_request(
    evidence: &impl StartEvidence,
    request: &StartRequest,
    id: &str,
    native_messages: &[String],
) -> Result<(), String> {
    if request.task_start != 1
        || request.id != id
        || !native_messages.contains(&request.operator_message_id)
    {
        return Err("No native operator message for this request; generated input and foreign sessions grant no authority".into());
    }
    if let Some(selection) = &request.selection {
        let identifier = |value: &str, limit: usize, slash: bool| {
            !value.is_empty()
                && value.len() <= limit
                && value.bytes().all(|c| {
                    c.is_ascii_alphanumeric() || b"._:@+-".contains(&c) || (slash && c == b'/')
                })
        };
        if request.action != "start"
            || (selection.model.is_none() && selection.thinking_level.is_none())
            || selection.model.as_ref().is_some_and(|model| {
                !identifier(&model.provider, 128, false) || !identifier(&model.id, 256, true)
            })
            || selection
                .thinking_level
                .as_deref()
                .is_some_and(|level| !is_valid_thinking_level(level))
        {
            return Err("Invalid task-start selection or action".into());
        }
    }
    evidence.canonical_target(&request.target)?;
    if evidence.directory_identity(&request.target)? != request.target_identity {
        return Err("Task directory replaced since request consent".into());
    }
    if !matches!(
        request.action.as_str(),
        "start" | "approve-chain" | "revoke"
    ) {
        return Err("Unsupported task-start action".into());
    }
    Ok(())
}

pub fn apply_request(evidence: &impl StartEvidence, request: &StartRequest) -> Result<(), String> {
    match request.action.as_str() {
        "start" => {
            if !request.snapshot.is_empty() {
                return Err("Immediate start does not implicitly approve a new chain; use explicit approve-chain intent".into());
            }
            evidence.verify_target(&request.target)
        }
        "approve-chain" => {
            if request.snapshot.first().map(|n| n.task_path.as_str())
                != Some(request.target.as_str())
            {
                return Err("Approval snapshot has a different root".into());
            }
            evidence.approve_chain(&request.snapshot)
        }
        "revoke" => evidence.revoke(&request.target),
        _ => unreachable!(),
    }
}

pub fn launch<T>(
    evidence: &impl StartEvidence,
    attempt: &mut StartAttempt,
    request: &StartRequest,
    target: &str,
    rpc: &str,
    session: &str,
    spawn: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    if attempt.status != "claimed" || attempt.request != *request || request.target != target {
        return Err("Task-start consent already consumed or target changed".into());
    }
    let metadata = evidence.task_metadata(target)?;
    if metadata
        .pointer("/scheduler/runState")
        .and_then(Value::as_str)
        != Some("preflight")
        || metadata
            .pointer("/scheduler/piSession")
            .and_then(Value::as_str)
            != Some(rpc)
        || metadata
            .pointer("/scheduler/piSessionPath")
            .and_then(Value::as_str)
            != Some(session)
    {
        return Err("Task-start dispatcher identity changed".into());
    }
    if metadata
        .pointer("/scheduler/stopRequested")
        .and_then(Value::as_bool)
        == Some(true)
        || metadata
            .pointer("/scheduler/pauseRequested")
            .and_then(Value::as_bool)
            == Some(true)
    {
        return Err("Task start paused by current Stop/Pause; inspection remains available. Clear the control explicitly before execution.".into());
    }
    evidence.verify_ready(target)?;
    attempt.status = "launching".into();
    attempt.launch_identity = Some((rpc.into(), session.into()));
    evidence.persist_launch(&request.id, target, rpc, session)?;
    let result = spawn();
    if result.is_err() {
        attempt.status = "uncertain".into();
    }
    result
}

pub fn finish(
    evidence: &impl StartEvidence,
    attempt: &mut StartAttempt,
    outcome: Option<&str>,
) -> Result<(), String> {
    if matches!(attempt.status.as_str(), "claimed" | "launching") {
        if outcome == Some("started") {
            let (rpc, session) = attempt
                .launch_identity
                .as_ref()
                .ok_or("No native launch commitment")?;
            let metadata = evidence.task_metadata(&attempt.request.target)?;
            if metadata
                .pointer("/scheduler/piSessionPath")
                .and_then(Value::as_str)
                != Some(session.as_str())
                || !metadata
                    .pointer("/scheduler/piSession")
                    .and_then(Value::as_str)
                    .is_some_and(|value| value.starts_with(&format!("{rpc} cockpit:")))
            {
                return Err(
                    "No confirmed target session; retained attempt remains uncertain".into(),
                );
            }
        }
        attempt.status = if attempt.status == "claimed"
            && attempt.launch_identity.is_none()
            && outcome == Some("skipped")
        {
            "skipped"
        } else if attempt.status == "launching" && outcome == Some("started") {
            "started"
        } else {
            "uncertain"
        }
        .into();
    }
    Ok(())
}
