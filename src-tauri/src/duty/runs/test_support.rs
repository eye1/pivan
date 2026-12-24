use super::{memory, FailedRun};

pub(crate) fn remember(workspace: &str, runs: Vec<FailedRun>) {
    memory().insert(workspace.into(), runs);
}
