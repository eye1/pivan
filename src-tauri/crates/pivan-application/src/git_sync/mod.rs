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
mod tests {
    use super::*;

    #[test]
    fn pull_precedence_and_lazy_observation_contract() {
        for branch in [Some("main"), Some("feature"), None] {
            for ahead in [0, 1, 3] {
                for behind in [0, 1, 3] {
                    let facts = RepositoryFacts {
                        branch: branch.map(str::to_owned),
                        ahead,
                        behind,
                    };
                    let expected = match (branch, ahead, behind) {
                        (_, _, 0) => PullStage::UpToDate,
                        (Some("main"), 0, _) => PullStage::FastForward,
                        (Some("main"), _, _) => PullStage::InspectLocalAhead,
                        _ => PullStage::StopNonMain,
                    };
                    assert_eq!(evaluate_pull(&facts), expected, "{facts:?}");
                }
            }
        }
    }

    #[test]
    fn only_observed_operational_divergence_can_rebase() {
        assert_eq!(
            evaluate_divergence(&[]),
            DivergenceDecision::RebaseOperational
        );
        for path in [
            "src/lib.rs",
            "epics/E0001-demo/notes.md",
            "ambiguous epic.md",
        ] {
            assert_eq!(
                evaluate_divergence(&[path.to_owned()]),
                DivergenceDecision::StopUnsafeAhead
            );
        }
    }
}
