pub mod dropped_entries;
pub mod files;
pub mod lifecycle;
pub mod log_tail;
pub mod task_models;
pub mod task_templates;
use serde::{Deserialize, Serialize};

pub const WORKSPACE_SCRATCH_DIR: &str = "scratch.noindex";
pub const WORKSPACE_TOOLS_DIR: &str = ".tools";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSummary {
    pub root: String,
    pub repositories_root: String,
    pub epics: Vec<EpicSummary>,
    pub repos: Vec<RepoSummary>,
    pub current_user: WorkspaceCurrentUser,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSummaryPatch {
    pub root: String,
    pub epics: Vec<EpicSummary>,
    pub tasks: Vec<TaskSummary>,
    pub removed_epic_paths: Vec<String>,
    pub removed_task_paths: Vec<String>,
    pub epic_order: Option<Vec<String>>,
    pub task_orders: std::collections::BTreeMap<String, Vec<String>>,
    pub repos: Option<Vec<RepoSummary>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCurrentUser {
    pub name: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EpicSummary {
    pub id: String,
    pub slug: String,
    pub path: String,
    pub status_text: Option<String>,
    pub tasks: Vec<TaskSummary>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockInfo {
    pub owner: String,
    pub started: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskBriefSources {
    pub goal_text: Option<String>,
    pub notes_text: Option<String>,
    pub plan_goal_text: Option<String>,
    pub plan_summary_text: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSummary {
    pub id: String,
    pub slug: String,
    pub path: String,
    pub has_checklist: bool,
    pub has_tech_spec: bool,
    pub has_review: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review_verdict: Option<crate::task::review_decision::ReviewVerdict>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub friction_count: Option<u32>,
    pub unprocessed_friction_count: Option<u32>,
    pub status_text: Option<String>,
    pub progress_text: Option<String>,
    pub progress_percent: Option<u8>,
    pub task_creation_state: String,
    pub created_by: Option<String>,
    pub created_date: Option<String>,
    pub completed_at: Option<String>,
    pub terminal_at: Option<String>,
    pub goal_text: Option<String>,
    pub notes_text: Option<String>,
    pub plan_goal_text: Option<String>,
    pub plan_summary_text: Option<String>,
    pub brief_sources: TaskBriefSources,
    pub lock: Option<LockInfo>,
    pub kanban: Option<crate::task::metadata::KanbanMetadata>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub kanban_read_warnings: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    pub name: String,
    pub path: String,
    pub is_git_repo: bool,
}
