mod epic_status;
mod paths;
pub use epic_status::{conflict_text_changes_are_status_only, diff_text_changes_are_status_only};
pub use paths::{
    epic_index_conflict_slug, epic_status_path_slug, is_operational_state_path, local_ahead_path,
    LocalAheadPath,
};

#[derive(Clone, Debug)]
pub struct RepositoryFacts {
    pub branch: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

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
