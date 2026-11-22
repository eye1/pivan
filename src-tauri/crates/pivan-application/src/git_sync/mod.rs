//! Staged native pull evaluation. Call after fetch under the outer sync lock
//! and admission lease. Evaluate local-ahead evidence only when requested;
//! these decisions never authorize a later mutation of a changed repository.
use pivan_domain::git_sync::{DivergenceDecision, PullStage, RepositoryFacts};

pub mod execution;
pub mod manual;

pub fn evaluate_pull(facts: &RepositoryFacts) -> PullStage {
    if facts.behind == 0 {
        PullStage::UpToDate
    } else if facts.branch.as_deref() != Some("main") {
        PullStage::StopNonMain
    } else if facts.ahead > 0 {
        PullStage::InspectLocalAhead
    } else {
        PullStage::FastForward
    }
}

/// The adapter supplies the observed unsafe paths, including ambiguous diffs.
/// Errors obtaining evidence must propagate before this evaluation is called.
pub fn evaluate_divergence(unsafe_paths: &[String]) -> DivergenceDecision {
    if unsafe_paths.is_empty() {
        DivergenceDecision::RebaseOperational
    } else {
        DivergenceDecision::StopUnsafeAhead
    }
}

#[cfg(test)]
mod tests;
