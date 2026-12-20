use pivan_domain::git_sync::{DivergenceDecision, PullStage, RepositoryFacts};

pub mod execution;
pub mod manual;
pub mod schedule;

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

pub fn evaluate_divergence(unsafe_paths: &[String]) -> DivergenceDecision {
    if unsafe_paths.is_empty() {
        DivergenceDecision::RebaseOperational
    } else {
        DivergenceDecision::StopUnsafeAhead
    }
}

#[cfg(test)]
mod tests;
