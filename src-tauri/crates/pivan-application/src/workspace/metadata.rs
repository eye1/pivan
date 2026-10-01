//! Read orchestration, separate from pure interpretation and concrete I/O.
use pivan_domain::task::metadata::{
    apply_checklist_pr_fallback, extract_markdown_section, is_successful_done_status,
    latest_kanban_done_transition_at, latest_trace_heading_completed_at,
    looks_like_remote_published_stub, parse_epic_status, parse_kanban_metadata,
    parse_task_created_by, parse_task_created_date, parse_task_creation_state_marker,
    parse_task_status, KanbanMetadata,
};
use std::path::Path;

pub trait TaskRead {
    /// UTF-8 content; unavailable (including read/decode failure) is None.
    fn read_text(&self, path: &Path) -> Option<String>;
    /// Optional read-only app-helper result. No publication policy in the scanner.
    fn local_evidence_assessment(&self, _task: &Path) -> Option<serde_json::Value> {
        None
    }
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
    if metadata
        .local_validation
        .as_ref()
        .is_some_and(|v| v.version == 2)
    {
        // Canonical terminal history is retained evidence, not live eligibility.
        // A cosmetic Done/Complete lane must not suppress active failures.
        let (status, _, _) = read_task_status(reader, &task_path.join("checklist.md"));
        let historical = is_successful_done_status(status.as_deref())
            || status
                .as_deref()
                .is_some_and(|value| value.trim_start().starts_with('❌'));
        if !historical {
            metadata.local_evidence_assessment = reader.local_evidence_assessment(task_path);
        }
    }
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
            .and_then(latest_trace_heading_completed_at)
    })
}

pub fn read_optional_section(reader: &impl TaskRead, path: &Path, heading: &str) -> Option<String> {
    let content = reader.read_text(path)?;
    extract_markdown_section(&content, heading)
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
