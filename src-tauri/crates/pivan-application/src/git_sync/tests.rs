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
        "epics/E0001-demo/trace.md",
        "ambiguous epic.md",
    ] {
        assert_eq!(
            evaluate_divergence(&[path.to_owned()]),
            DivergenceDecision::StopUnsafeAhead
        );
    }
}
