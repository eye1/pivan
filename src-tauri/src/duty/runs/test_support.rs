use super::{memory, FailedRun, ObservedRuns};

pub(crate) fn remember(workspace: &str, runs: Vec<FailedRun>) {
    memory().insert(
        workspace.into(),
        ObservedRuns {
            pending: runs.iter().map(FailedRun::key).collect(),
            latest: runs,
        },
    );
}
