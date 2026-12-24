use super::{memory, FailedRun};

/// Seed the monitor memory without an observation.
pub(crate) fn remember(workspace: &str, runs: Vec<FailedRun>) {
    memory().insert(workspace.into(), runs);
}
