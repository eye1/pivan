use pivan_domain::task_authority::{ChainNode, ReadyRequest, Receipt};
use std::path::Path;

/// Only the live consent-gated native channel invokes this capability, under its
/// mutex. A successful helper digest alone does not authorize this use case.
pub trait PlannerEvidence {
    fn revalidate_publication(&self, receipt: &Receipt, workspace: &Path) -> Result<(), String>;
    fn verified_digest(&self, task: &Path, workspace: &Path) -> Result<String, String>;
    fn chain_snapshot(&self, workspace: &Path, task: &str) -> Result<Vec<ChainNode>, String>;
    fn approve_chain(&self, workspace: &Path, chain: &[ChainNode]) -> Result<(), String>;
}

pub fn verify(
    evidence: &impl PlannerEvidence,
    workspace: &Path,
    event_id: &str,
    receipt: &Receipt,
    request: &ReadyRequest,
) -> Result<(), String> {
    if request.schema_version != 1
        || request.publication_id != event_id
        || request.task_path != receipt.task_path
    {
        return Err("foreign readiness request".into());
    }
    evidence.revalidate_publication(receipt, workspace)?;
    let task = workspace.join(&receipt.task_path);
    if evidence.verified_digest(&task, workspace)? != request.digest {
        return Err("task target binding changed or app/runtime digest is incompatible; inspect and renew the authorized handoff".into());
    }
    let chain = evidence.chain_snapshot(workspace, &task.to_string_lossy())?;
    if request
        .chain_snapshot
        .as_ref()
        .is_some_and(|snapshot| snapshot != &chain)
        || (chain.len() > 1 && request.chain_snapshot.is_none())
    {
        return Err("Declared chain changed or runtime lacks snapshot support; renew the authorized planner handoff".into());
    }
    if chain.len() > 1 {
        evidence.approve_chain(workspace, &chain)?;
    }
    Ok(())
}
