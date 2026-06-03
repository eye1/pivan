use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct KanbanGuardrail {
    label: String,
    checked: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct KanbanTransition {
    raw: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct KanbanMetadata {
    mode_type: Option<String>,
    autonomy_level: Option<String>,
    owner_session: Option<String>,
    last_updated: Option<String>,
    current_lane: Option<String>,
    substate: Option<String>,
    return_count: Option<u32>,
    target_return_lane: Option<String>,
    repos: Vec<String>,
    base_branch: Option<String>,
    feature_branch: Option<String>,
    pr: Option<String>,
    deploy_target: Option<String>,
    guardrails: Vec<KanbanGuardrail>,
    handoff_next_action: Option<String>,
    handoff_resume_prompt: Option<String>,
    handoff_evidence: Option<String>,
    transitions: Vec<KanbanTransition>,
    warnings: Vec<String>,
}

impl KanbanMetadata {
    fn empty() -> Self {
        Self {
            mode_type: None,
            autonomy_level: None,
            owner_session: None,
            last_updated: None,
            current_lane: None,
            substate: None,
            return_count: None,
            target_return_lane: None,
            repos: Vec::new(),
            base_branch: None,
            feature_branch: None,
            pr: None,
            deploy_target: None,
            guardrails: Vec::new(),
            handoff_next_action: None,
            handoff_resume_prompt: None,
            handoff_evidence: None,
            transitions: Vec::new(),
            warnings: Vec::new(),
        }
    }

    fn has_recognized_fields(&self) -> bool {
        self.mode_type.is_some()
            || self.autonomy_level.is_some()
            || self.owner_session.is_some()
            || self.last_updated.is_some()
            || self.current_lane.is_some()
            || self.substate.is_some()
            || self.return_count.is_some()
            || self.target_return_lane.is_some()
            || !self.repos.is_empty()
            || self.base_branch.is_some()
            || self.feature_branch.is_some()
            || self.pr.is_some()
            || self.deploy_target.is_some()
            || !self.guardrails.is_empty()
            || self.handoff_next_action.is_some()
            || self.handoff_resume_prompt.is_some()
            || self.handoff_evidence.is_some()
            || !self.transitions.is_empty()
    }
}

pub(crate) fn read_task_status(
    checklist_path: &Path,
) -> (Option<String>, Option<String>, Option<u8>) {
    let content = match fs::read_to_string(checklist_path) {
        Ok(content) => content,
        Err(_) => return (None, None, None),
    };

    let status_text = content.lines().find_map(|line| {
        line.strip_prefix("**Status:** ")
            .or_else(|| line.strip_prefix("## Status: "))
            .map(|value| value.trim().to_string())
    });

    let progress_text = content.lines().find_map(|line| {
        line.strip_prefix("**Progress:** ")
            .map(|value| value.trim().to_string())
    });

    let progress_percent = progress_text.as_deref().and_then(parse_progress_percent);

    (status_text, progress_text, progress_percent)
}

pub(crate) fn read_task_kanban_metadata(
    task_path: &Path,
    latest_version: Option<&str>,
) -> Option<KanbanMetadata> {
    let version = latest_version?;
    let kanban_path = task_path.join(version).join("kanban.md");
    let content = fs::read_to_string(kanban_path).ok()?;
    Some(parse_kanban_metadata(&content))
}

fn parse_kanban_metadata(content: &str) -> KanbanMetadata {
    let mut metadata = KanbanMetadata::empty();
    let mut section = String::new();

    for raw_line in content.replace("\r\n", "\n").lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }

        if let Some(heading) = line.strip_prefix("## ") {
            section = normalize_label(heading);
            continue;
        }

        if section == "guardrails" {
            if let Some(guardrail) = parse_guardrail_line(line) {
                metadata.guardrails.push(guardrail);
            }
            continue;
        }

        if section == "transitions" {
            if let Some(raw) = parse_bullet_line(line) {
                metadata.transitions.push(KanbanTransition { raw });
            }
            continue;
        }

        let Some((label, value)) = parse_field_line(line) else {
            continue;
        };
        if value.is_empty() {
            continue;
        }

        match (section.as_str(), label.as_str()) {
            ("mode", "type") => metadata.mode_type = Some(value),
            ("mode", "autonomy level") => metadata.autonomy_level = Some(value),
            ("mode", "owner/session") => metadata.owner_session = Some(value),
            ("mode", "last updated") => metadata.last_updated = Some(value),
            ("lane", "current lane") => metadata.current_lane = Some(value),
            ("lane", "substate") => metadata.substate = Some(value),
            ("lane", "return count") => metadata.return_count = value.parse::<u32>().ok(),
            ("lane", "target return lane") => metadata.target_return_lane = Some(value),
            ("repo/branch/pr", "repo(s)") => metadata.repos = parse_csv(&value),
            ("repo/branch/pr", "base branch") => metadata.base_branch = Some(value),
            ("repo/branch/pr", "feature branch") => metadata.feature_branch = Some(value),
            ("repo/branch/pr", "pr") => metadata.pr = Some(value),
            ("repo/branch/pr", "deploy target") => metadata.deploy_target = Some(value),
            ("handoff", "next action") => metadata.handoff_next_action = Some(value),
            ("handoff", "resume prompt") => metadata.handoff_resume_prompt = Some(value),
            ("handoff", "evidence") => metadata.handoff_evidence = Some(value),
            _ => {}
        }
    }

    if !metadata.has_recognized_fields() {
        metadata
            .warnings
            .push("No recognized Kanban metadata fields found.".to_string());
    }

    metadata
}

fn parse_field_line(line: &str) -> Option<(String, String)> {
    let rest = line.strip_prefix("**")?;
    let (label, value) = rest.split_once(":**")?;
    Some((normalize_label(label), value.trim().to_string()))
}

fn parse_guardrail_line(line: &str) -> Option<KanbanGuardrail> {
    let rest = line.strip_prefix("- [")?;
    let (marker, label) = rest.split_once("]")?;
    let checked = matches!(marker.trim(), "x" | "X");
    Some(KanbanGuardrail {
        label: label.trim().to_string(),
        checked,
    })
}

fn parse_bullet_line(line: &str) -> Option<String> {
    line.strip_prefix("- ")
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

fn parse_csv(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToString::to_string)
        .collect()
}

fn normalize_label(value: &str) -> String {
    value.trim().to_lowercase()
}

pub(crate) fn find_latest_version_name(task_path: &Path) -> Result<Option<String>, String> {
    let mut versions = fs::read_dir(task_path)
        .map_err(|err| format!("Failed to read {}: {}", task_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", task_path.display(), err))?
        .into_iter()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('v') {
                let version_number = name.trim_start_matches('v').parse::<u32>().ok()?;
                Some((version_number, name))
            } else {
                None
            }
        })
        .collect::<Vec<_>>();

    versions.sort_by_key(|(version, _)| *version);
    Ok(versions.pop().map(|(_, name)| name))
}

fn parse_progress_percent(progress_text: &str) -> Option<u8> {
    let digits = progress_text
        .split(|ch: char| !ch.is_ascii_digit())
        .find(|part| !part.is_empty())?;

    digits.parse::<u8>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn test_parse_kanban_metadata_full_shape() {
        let content = r#"# Kanban — T001 Demo

## Mode

**Type:** Hybrid
**Autonomy level:** A2
**Owner/session:** pi
**Last updated:** 2026-06-03 19:50

## Lane

**Current lane:** Review/PR
**Substate:** Needs operator
**Return count:** 2
**Target return lane:** Coding

## Repo/branch/PR

**Repo(s):** repohub-gui, scripts
**Base branch:** origin/main
**Feature branch:** e0007-demo
**PR:** https://example.test/pr/1
**Deploy target:** none

## Guardrails

- [x] Tests passed
- [ ] Smoke passed

## Handoff

**Next action:** Review the PR.
**Resume prompt:** Continue from review.
**Evidence:** trace.md

## Transitions

- 2026-06-03 19:50 — Coding → QA — tests ready.
"#;

        let metadata = parse_kanban_metadata(content);

        assert_eq!(metadata.mode_type.as_deref(), Some("Hybrid"));
        assert_eq!(metadata.autonomy_level.as_deref(), Some("A2"));
        assert_eq!(metadata.current_lane.as_deref(), Some("Review/PR"));
        assert_eq!(metadata.substate.as_deref(), Some("Needs operator"));
        assert_eq!(metadata.return_count, Some(2));
        assert_eq!(metadata.target_return_lane.as_deref(), Some("Coding"));
        assert_eq!(metadata.repos, vec!["repohub-gui", "scripts"]);
        assert_eq!(metadata.base_branch.as_deref(), Some("origin/main"));
        assert_eq!(metadata.feature_branch.as_deref(), Some("e0007-demo"));
        assert_eq!(metadata.pr.as_deref(), Some("https://example.test/pr/1"));
        assert_eq!(metadata.guardrails.len(), 2);
        assert!(metadata.guardrails[0].checked);
        assert!(!metadata.guardrails[1].checked);
        assert_eq!(
            metadata.handoff_next_action.as_deref(),
            Some("Review the PR.")
        );
        assert_eq!(metadata.transitions.len(), 1);
        assert!(metadata.warnings.is_empty());
    }

    #[test]
    fn test_parse_kanban_metadata_partial_and_unrecognized() {
        let metadata = parse_kanban_metadata("# Kanban\n\n## Lane\n\n**Current lane:** QA\n");

        assert_eq!(metadata.current_lane.as_deref(), Some("QA"));
        assert!(metadata.mode_type.is_none());
        assert!(metadata.warnings.is_empty());
    }

    #[test]
    fn test_parse_kanban_metadata_empty_warns() {
        let metadata = parse_kanban_metadata("# Kanban\n\nNo recognized fields here.");

        assert_eq!(
            metadata.warnings,
            vec!["No recognized Kanban metadata fields found."]
        );
    }

    #[test]
    fn test_read_task_kanban_metadata_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();

        assert!(read_task_kanban_metadata(dir.path(), Some("v1")).is_none());
        assert!(read_task_kanban_metadata(dir.path(), None).is_none());
    }

    #[test]
    fn test_read_task_kanban_metadata_from_latest_version() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();
        fs::write(
            dir.path().join("v1").join("kanban.md"),
            "## Lane\n\n**Current lane:** Coding\n",
        )
        .unwrap();

        let metadata = read_task_kanban_metadata(dir.path(), Some("v1")).unwrap();
        assert_eq!(metadata.current_lane.as_deref(), Some("Coding"));
    }

    #[test]
    fn test_parse_progress_percent() {
        assert_eq!(parse_progress_percent("50%"), Some(50));
        assert_eq!(parse_progress_percent("100%"), Some(100));
        assert_eq!(parse_progress_percent("0%"), Some(0));
        assert_eq!(parse_progress_percent("7%"), Some(7));
    }

    #[test]
    fn test_parse_progress_percent_no_percent_sign() {
        assert_eq!(parse_progress_percent("75"), Some(75));
        assert_eq!(parse_progress_percent("Progress 42 complete"), Some(42));
    }

    #[test]
    fn test_parse_progress_percent_non_numeric() {
        assert_eq!(parse_progress_percent("done"), None);
        assert_eq!(parse_progress_percent(""), None);
    }

    #[test]
    fn test_read_task_status_in_progress() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "# T001\n\n**Status:** 🟡 In progress\n**Progress:** 60%\n\n## What's left\n",
        )
        .unwrap();

        let (status, progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("🟡 In progress"));
        assert_eq!(progress_text.as_deref(), Some("60%"));
        assert_eq!(progress_percent, Some(60));
    }

    #[test]
    fn test_read_task_status_done() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(&checklist, "## Status: ✅ Done\n**Progress:** 100%\n").unwrap();

        let (status, _progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("✅ Done"));
        assert_eq!(progress_percent, Some(100));
    }

    #[test]
    fn test_read_task_status_missing_file() {
        let (status, progress_text, progress_percent) =
            read_task_status(&PathBuf::from("/nonexistent/checklist.md"));
        assert!(status.is_none());
        assert!(progress_text.is_none());
        assert!(progress_percent.is_none());
    }

    #[test]
    fn test_find_latest_version_name() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();
        fs::create_dir(dir.path().join("v3")).unwrap();
        fs::create_dir(dir.path().join("v2")).unwrap();
        // Some non-version directories
        fs::create_dir(dir.path().join("tmp")).unwrap();
        fs::create_dir(dir.path().join("content")).unwrap();

        let latest = find_latest_version_name(dir.path()).unwrap();
        assert_eq!(latest.as_deref(), Some("v3"));
    }

    #[test]
    fn test_find_latest_version_name_no_versions() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("tmp")).unwrap();
        fs::create_dir(dir.path().join("content")).unwrap();

        let latest = find_latest_version_name(dir.path()).unwrap();
        assert!(latest.is_none());
    }

    #[test]
    fn test_find_latest_version_name_empty_dir() {
        let dir = tempfile::tempdir().unwrap();
        let latest = find_latest_version_name(dir.path()).unwrap();
        assert!(latest.is_none());
    }
}
