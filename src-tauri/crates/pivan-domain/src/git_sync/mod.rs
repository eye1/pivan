//! Git-sync policy inputs and outcomes. These are observations, not mutation permits.
mod paths;
pub use paths::{
    epic_index_conflict_slug, epic_status_path_slug, is_lifecycle_record_path,
    is_operational_state_path, local_ahead_path, LocalAheadPath,
};

#[derive(Clone, Debug)]
pub struct RepositoryFacts {
    pub branch: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

/// Next stage after fetch and a fresh repository observation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullStage {
    UpToDate,
    StopNonMain,
    InspectLocalAhead,
    FastForward,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DivergenceDecision {
    StopUnsafeAhead,
    RebaseOperational,
}
