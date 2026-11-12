//! Read orchestration, separate from pure interpretation and concrete I/O.
use pivan_domain::task::metadata::{
    apply_checklist_pr_fallback, extract_full_markdown_section, extract_markdown_section,
    is_successful_done_status, is_terminal_task_status, latest_kanban_done_transition_at,
    latest_kanban_terminal_transition_at, latest_trace_heading_completed_at,
    looks_like_remote_published_stub, parse_epic_status, parse_kanban_metadata,
    parse_task_created_by, parse_task_created_date, parse_task_creation_state_marker,
    parse_task_status, trace_lifecycle_completed_at, KanbanMetadata,
};
use pivan_domain::workspace::TaskBriefSources;
use std::path::Path;

pub trait TaskRead {
    /// UTF-8 content; unavailable (including read/decode failure) is None.
    fn read_text(&self, path: &Path) -> Option<String>;
}

pub fn read_task_status(
    reader: &impl TaskRead,
    checklist_path: &Path,
) -> (Option<String>, Option<String>, Option<u8>) {
    reader
        .read_text(checklist_path)
        .as_deref()
        .map(parse_task_status)
        .unwrap_or((None, None, None))
}

pub fn read_task_creation_state(
    reader: &impl TaskRead,
    checklist_path: &Path,
    plan_path: Option<&Path>,
) -> String {
    let checklist_content = reader.read_text(checklist_path).unwrap_or_default();
    if let Some(marker_state) = parse_task_creation_state_marker(&checklist_content) {
        return marker_state;
    }

    let plan_content = plan_path
        .and_then(|path| reader.read_text(path))
        .unwrap_or_default();
    if looks_like_remote_published_stub(&checklist_content, &plan_content) {
        "creating".to_string()
    } else {
        "finalized".to_string()
    }
}

pub fn read_task_created_by(reader: &impl TaskRead, checklist_path: &Path) -> Option<String> {
    let content = reader.read_text(checklist_path)?;
    parse_task_created_by(&content)
}

pub fn read_task_created_date(reader: &impl TaskRead, checklist_path: &Path) -> Option<String> {
    let content = reader.read_text(checklist_path)?;
    parse_task_created_date(&content)
}

pub fn read_task_kanban_metadata(
    reader: &impl TaskRead,
    task_path: &Path,
) -> Option<KanbanMetadata> {
    let content = reader.read_text(&task_path.join("kanban.json"))?;
    let mut metadata = parse_kanban_metadata(&content);
    if !metadata
        .repositories
        .iter()
        .any(|repository| !repository.pull_requests.is_empty())
    {
        let checklist = task_path.join("checklist.md");
        if let Some(content) = reader.read_text(&checklist) {
            apply_checklist_pr_fallback(&content, &checklist.to_string_lossy(), &mut metadata);
        }
    }
    Some(metadata)
}

pub fn derive_task_completed_at(
    reader: &impl TaskRead,
    task_path: &Path,
    status_text: Option<&str>,
    kanban: Option<&KanbanMetadata>,
) -> Option<String> {
    if !is_successful_done_status(status_text) {
        return None;
    }
    latest_kanban_done_transition_at(kanban).or_else(|| {
        reader
            .read_text(&task_path.join("trace.md"))
            .as_deref()
            .and_then(trace_lifecycle_completed_at)
    })
}

/// Completion and board age have different fallback contracts, but share one
/// optional trace read. Explicit transitions and nonterminal tasks remain lazy.
pub fn derive_task_dates(
    reader: &impl TaskRead,
    task_path: &Path,
    status_text: Option<&str>,
    kanban: Option<&KanbanMetadata>,
) -> (Option<String>, Option<String>) {
    if !is_terminal_task_status(status_text) {
        return (None, None);
    }
    let successful = is_successful_done_status(status_text);
    let mut completed = successful
        .then(|| latest_kanban_done_transition_at(kanban))
        .flatten();
    let mut terminal = latest_kanban_terminal_transition_at(kanban);
    if (successful && completed.is_none()) || terminal.is_none() {
        if let Some(trace) = reader.read_text(&task_path.join("trace.md")) {
            if successful && completed.is_none() {
                completed = trace_lifecycle_completed_at(&trace);
            }
            if terminal.is_none() {
                terminal = latest_trace_heading_completed_at(&trace);
            }
        }
    }
    (completed, terminal)
}

pub fn read_optional_section(reader: &impl TaskRead, path: &Path, heading: &str) -> Option<String> {
    let content = reader.read_text(path)?;
    extract_markdown_section(&content, heading)
}

pub fn read_task_brief_sources(
    reader: &impl TaskRead,
    checklist_path: &Path,
    plan_path: &Path,
) -> TaskBriefSources {
    let checklist = reader.read_text(checklist_path).unwrap_or_default();
    let plan = reader.read_text(plan_path).unwrap_or_default();
    TaskBriefSources {
        goal_text: extract_full_markdown_section(&checklist, "Goal"),
        notes_text: extract_full_markdown_section(&checklist, "Notes"),
        plan_goal_text: extract_full_markdown_section(&plan, "Goal"),
        plan_summary_text: extract_full_markdown_section(&plan, "Approach"),
    }
}

pub fn read_first_optional_section(
    reader: &impl TaskRead,
    path: &Path,
    headings: &[&str],
) -> Option<String> {
    let content = reader.read_text(path)?;
    headings
        .iter()
        .find_map(|heading| extract_markdown_section(&content, heading))
}

pub fn read_epic_status(reader: &impl TaskRead, path: &Path) -> Option<String> {
    reader
        .read_text(path)
        .as_deref()
        .and_then(parse_epic_status)
}

pub fn read_task_lock(
    reader: &impl TaskRead,
    lock_path: &Path,
) -> Option<pivan_domain::workspace::LockInfo> {
    let content = reader.read_text(lock_path)?;
    serde_json::from_str::<pivan_domain::workspace::LockInfo>(&content).ok()
}
