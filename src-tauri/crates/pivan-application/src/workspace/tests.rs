use super::metadata::{derive_task_completed_at, read_task_kanban_metadata};
use super::*;
use pivan_domain::task::metadata::{KanbanMetadata, KanbanTransition};
use std::collections::BTreeSet;

#[derive(Default)]
struct Catalog {
    directories: BTreeSet<PathBuf>,
    files: BTreeMap<PathBuf, String>,
    symlinks: BTreeSet<PathBuf>,
    failures: BTreeSet<PathBuf>,
}
impl Catalog {
    fn directory(&mut self, path: &str) {
        self.directories.insert(PathBuf::from(path));
    }
    fn file(&mut self, path: &str, text: &str) {
        self.files.insert(PathBuf::from(path), text.into());
    }
}
impl TaskRead for Catalog {
    fn read_text(&self, path: &Path) -> Option<String> {
        self.files.get(path).cloned()
    }
}
impl WorkspaceCatalog for Catalog {
    fn path_exists(&self, path: &Path) -> bool {
        self.directories.contains(path) || self.files.contains_key(path)
    }
    fn path_is_directory(&self, path: &Path) -> bool {
        self.directories.contains(path)
    }
    fn path_is_file(&self, path: &Path) -> bool {
        self.files.contains_key(path)
    }
    fn path_is_symlink(&self, path: &Path) -> bool {
        self.symlinks.contains(path)
    }
    fn read_friction_text(&self, path: &Path) -> Option<String> {
        (!self.path_is_symlink(path))
            .then(|| self.read_text(path))
            .flatten()
    }
    fn sorted_directories(&self, path: &Path) -> Result<Vec<Directory>, String> {
        if self.failures.contains(path) {
            return Err("catalog enumeration refused".into());
        }
        Ok(self
            .directories
            .iter()
            .filter(|candidate| candidate.parent() == Some(path))
            .map(|candidate| Directory {
                name: candidate.file_name().unwrap().to_string_lossy().into(),
                path: candidate.clone(),
            })
            .collect())
    }
    fn current_user(&self, _: &Path) -> WorkspaceCurrentUser {
        WorkspaceCurrentUser {
            name: None,
            error: Some("unavailable".into()),
        }
    }
    fn historical_paths(&self, _: &Path) -> Result<BTreeMap<String, String>, String> {
        Ok(BTreeMap::new())
    }
}

#[test]
fn scan_assembles_wire_contract_and_rescans_without_writes() {
    let mut catalog = Catalog::default();
    for directory in [
        "/ws",
        "/ws/epics",
        "/ws/epics/E0001-example",
        "/ws/epics/E0001-example/T0001-example",
        "/ws/epics/E0001-example/T0002-missing",
        "/repos",
        "/repos/example",
    ] {
        catalog.directory(directory);
    }
    catalog.file(
        "/ws/epics/E0001-example/epic.md",
        "**Status:** 🟡 In progress",
    );
    catalog.file(
        "/ws/epics/E0001-example/T0001-example/checklist.md",
        "## Status: 🟡 Not started\n**Progress:** 0%\n## Goal\nKeep bytes",
    );
    catalog.file(
        "/ws/epics/E0001-example/T0001-example/plan.md",
        "## Stub notice",
    );
    catalog.file("/ws/epics/E0001-example/T0001-example/.lock", "malformed");
    catalog.file(
        "/ws/epics/E0001-example/T0001-example/friction.md",
        "### 2026-12-09 12:00 — One\n```\n### 2026-12-09 12:01 — Not an entry\n```\n### 2026-12-09 12:02 — Two",
    );
    catalog.file("/repos/example/.git", "gitdir: elsewhere");
    let before = catalog.files.clone();
    let summary = scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).unwrap();
    let json = serde_json::to_value(summary).unwrap();
    let expected: serde_json::Value = serde_json::from_str(r#"{
        "id":"T0001","slug":"example","path":"/ws/epics/E0001-example/T0001-example",
        "hasChecklist":true,"hasTechSpec":false,"frictionEntryCount":2,"statusText":"🟡 Not started","progressText":"0%","progressPercent":0,
        "taskCreationState":"creating","createdBy":null,"createdDate":null,"completedAt":null,"terminalAt":null,
        "goalText":"Keep bytes","whatsLeftText":null,"notesText":null,"planGoalText":null,"planSummaryText":null,"briefSources":{"goalText":"Keep bytes","notesText":null,"planGoalText":null,"planSummaryText":null},"lock":null,"kanban":null
    }"#).unwrap();
    assert_eq!(json["epics"][0]["tasks"][0], expected);
    assert_eq!(
        json["epics"][0]["tasks"][1]["taskCreationState"],
        "finalized"
    );
    assert_eq!(json["epics"][0]["tasks"][1]["hasChecklist"], false);
    assert_eq!(
        json["epics"][0]["tasks"][1]["frictionEntryCount"],
        serde_json::Value::Null
    );
    assert_eq!(json["repos"][0]["isGitRepo"], true);
    assert_eq!(json["repositoriesRoot"], "/repos");
    assert_eq!(catalog.files, before);
    catalog.file(
        "/ws/epics/E0001-example/T0001-example/checklist.md",
        "## Status: ✅ Done\n**Progress:** 100%\n**Task creation state:** finalized",
    );
    catalog.file(
        "/ws/epics/E0001-example/T0001-example/trace.md",
        "### 2026-09-22 10:20 — closed\n- Canonical finalizer returned RESULT finalized, lifecycle persisted.",
    );
    let after_edit = catalog.files.clone();
    let summary =
        scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/absent-repos")).unwrap();
    assert_eq!(
        summary.epics[0].tasks[0].completed_at.as_deref(),
        Some("2026-09-22T10:20:00")
    );
    assert_eq!(summary.epics[0].tasks[0].task_creation_state, "finalized");
    assert_eq!(summary.epics[0].tasks[0].progress_percent, Some(100));
    assert!(summary.repos.is_empty());
    assert_eq!(catalog.files, after_edit);
}

#[test]
fn scan_supplies_full_brief_candidates_alongside_unchanged_excerpts() {
    let mut catalog = Catalog::default();
    for directory in [
        "/ws",
        "/ws/epics",
        "/ws/epics/E0001-example",
        "/ws/epics/E0001-example/T0001-example",
    ] {
        catalog.directory(directory);
    }
    let path = "/ws/epics/E0001-example/T0001-example";
    let token = "long-token".repeat(50);
    catalog.file(&format!("{path}/checklist.md"), &format!(
        "## Status: 🟡 In progress\n## Goal\nRead the whole goal.\n\n{token}\n## Notes\nRead the notes.\n\nLast notes paragraph."
    ));
    catalog.file(&format!("{path}/plan.md"),
        "## Goal\nRead the plan goal.\n\nFinal plan goal.\n## Approach\nRead the approach.\n\nFinal approach."
    );
    let before = catalog.files.clone();
    let summary = scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).unwrap();
    let task = &summary.epics[0].tasks[0];
    assert_eq!(task.goal_text.as_deref(), Some("Read the whole goal."));
    assert_eq!(task.notes_text.as_deref(), Some("Read the notes."));
    assert_eq!(task.plan_goal_text.as_deref(), Some("Read the plan goal."));
    assert_eq!(
        task.plan_summary_text.as_deref(),
        Some("Read the approach.")
    );
    assert_eq!(
        task.brief_sources.goal_text,
        Some(format!("Read the whole goal. {token}"))
    );
    assert_eq!(
        task.brief_sources.notes_text.as_deref(),
        Some("Read the notes. Last notes paragraph.")
    );
    assert_eq!(
        task.brief_sources.plan_goal_text.as_deref(),
        Some("Read the plan goal. Final plan goal.")
    );
    assert_eq!(
        task.brief_sources.plan_summary_text.as_deref(),
        Some("Read the approach. Final approach.")
    );
    let wire = serde_json::to_value(task).unwrap();
    assert_eq!(
        wire["briefSources"]["goalText"],
        format!("Read the whole goal. {token}")
    );
    assert_eq!(catalog.files, before);
}

#[test]
fn scan_completion_fixture_stays_read_only_and_stable_after_maintenance() {
    for (trace, expected) in [
        ("### 2026-10-09 07:52\n- Canonical finalizer returned RESULT finalized, lifecycle persisted.\n", Some("2026-10-09T07:52:00")),
        ("### 2026-10-09 07:52 — delivery\n- Next: finalize.\n", None),
    ] {
        let mut catalog = Catalog::default();
        for path in [
            "/ws",
            "/ws/epics",
            "/ws/epics/E0001-example",
            "/ws/epics/E0001-example/T0001-example",
        ] {
            catalog.directory(path);
        }
        let path = "/ws/epics/E0001-example/T0001-example";
        catalog.file(
            &format!("{path}/checklist.md"),
            "## Status: ✅ Done",
        );
        let metadata = KanbanMetadata {
            schema_version: 1,
            classification: Some(pivan_domain::task::metadata::KanbanClassification {
                work_type: "test".into(),
                area: "kanban".into(),
                extensions: Default::default(),
            }),
            current_lane: Some("Done".into()),
            substate: Some("Complete".into()),
            implementation_started_at: Some("2026-10-08T07:00:00Z".into()),
            ..Default::default()
        };
        catalog.file(
            &format!("{path}/kanban.json"),
            &serde_json::to_string(&metadata).unwrap(),
        );
        for maintenance in ["", "\n### 2026-10-28 19:00 — Maintenance\n- CI succeeded; no lifecycle change.\n"] {
            catalog.file(
                &format!("{path}/trace.md"),
                &format!("{trace}{maintenance}"),
            );
            let before = catalog.files.clone();
            let scan = scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).unwrap();
            let summary = serde_json::to_value(&scan.epics[0].tasks[0]).unwrap();
            assert_eq!(summary["completedAt"], serde_json::json!(expected));
            assert_eq!(summary["kanban"]["implementationStartedAt"], "2026-10-08T07:00:00Z");
            assert_eq!(catalog.files, before);
            if !maintenance.is_empty() {
                assert_eq!(summary["terminalAt"], "2026-10-28T19:00:00");
            }
        }
    }
}

#[test]
fn scan_ordinary_v1_timing_without_recovery_or_writes() {
    for (start, done, expected) in [
        (
            Some("2026-09-30T07:41:58Z"),
            Some("2026-09-30T10:39:38Z"),
            "2026-09-30T10:39:38+00:00",
        ),
        (
            Some("2026-10-02T10:32:31Z"),
            Some("2026-10-02T11:51:23Z"),
            "2026-10-02T11:51:23+00:00",
        ),
        (
            None,
            Some("2026-10-02T11:51:23Z"),
            "2026-10-02T11:51:23+00:00",
        ),
        (Some("2026-10-05T10:00:00Z"), None, "2026-10-05T12:00:00"),
    ] {
        let record = KanbanMetadata {
            schema_version: 1,
            classification: Some(pivan_domain::task::metadata::KanbanClassification {
                work_type: "test".into(),
                area: "kanban".into(),
                extensions: Default::default(),
            }),
            current_lane: Some("Done".into()),
            substate: Some("Complete".into()),
            implementation_started_at: start.map(str::to_string),
            transitions: done
                .into_iter()
                .map(|at| KanbanTransition {
                    to_lane: Some("Done".into()),
                    at: Some(at.into()),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        let mut catalog = Catalog::default();
        for path in [
            "/ws",
            "/ws/epics",
            "/ws/epics/E0001-example",
            "/ws/epics/E0001-example/T0001-example",
        ] {
            catalog.directory(path);
        }
        catalog.file(
            "/ws/epics/E0001-example/T0001-example/checklist.md",
            "## Status: ✅ Done",
        );
        catalog.file(
            "/ws/epics/E0001-example/T0001-example/kanban.json",
            &serde_json::to_string(&record).unwrap(),
        );
        catalog.file(
            "/ws/epics/E0001-example/T0001-example/trace.md",
            "### 2026-10-05 12:00 — actual close\n- Canonical finalizer returned RESULT finalized, lifecycle persisted.",
        );
        let before = catalog.files.clone();
        let summary = scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).unwrap();
        let task = serde_json::to_value(&summary.epics[0].tasks[0]).unwrap();
        assert_eq!(task["completedAt"], expected);
        assert_eq!(task["terminalAt"], expected);
        assert_eq!(
            task["kanban"]["implementationStartedAt"],
            serde_json::json!(start)
        );
        assert!(task["kanban"]["warnings"].as_array().unwrap().is_empty());
        assert!(task.get("historicalKanban").is_none());
        assert!(task.get("historicalExecutionTiming").is_none());
        assert_eq!(catalog.files, before);
    }
}

#[test]
fn terminal_age_scan_projects_trace_fallback_for_both_statuses_read_only() {
    for status in ["✅ Done", "❌ Cancelled", "🟡 In progress"] {
        for trace in [
            None,
            Some("unusable"),
            Some("### 2026-09-22 10:20 — latest\n### 2026-09-01 10:20 — older"),
        ] {
            for explicit in [false, true] {
                let mut catalog = Catalog::default();
                for path in [
                    "/ws",
                    "/ws/epics",
                    "/ws/epics/E0001-example",
                    "/ws/epics/E0001-example/T0001-example",
                ] {
                    catalog.directory(path);
                }
                let task_path = "/ws/epics/E0001-example/T0001-example";
                catalog.file(
                    &format!("{task_path}/checklist.md"),
                    &format!("## Status: {status}"),
                );
                if let Some(trace) = trace {
                    catalog.file(&format!("{task_path}/trace.md"), trace);
                }
                if explicit {
                    let record = KanbanMetadata {
                        schema_version: 1,
                        classification: Some(pivan_domain::task::metadata::KanbanClassification {
                            work_type: "test".into(),
                            area: "kanban".into(),
                            extensions: Default::default(),
                        }),
                        current_lane: Some("Done".into()),
                        substate: Some("Complete".into()),
                        transitions: vec![KanbanTransition {
                            to_lane: Some("Cancelled".into()),
                            at: Some("2000-01-01T00:00:00Z".into()),
                            ..Default::default()
                        }],
                        ..Default::default()
                    };
                    catalog.file(
                        &format!("{task_path}/kanban.json"),
                        &serde_json::to_string(&record).unwrap(),
                    );
                }
                let before = catalog.files.clone();
                let summary =
                    scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).unwrap();
                let task = &summary.epics[0].tasks[0];
                let fallback = trace
                    .filter(|t| t.starts_with("### "))
                    .map(|_| "2026-09-22T10:20:00");
                let expected = if status == "🟡 In progress" {
                    None
                } else if explicit {
                    Some("2000-01-01T00:00:00+00:00")
                } else {
                    fallback
                };
                assert_eq!(task.terminal_at.as_deref(), expected);
                assert_eq!(
                    task.completed_at.as_deref(),
                    None,
                    "arbitrary headings and cancellation are never successful closure"
                );
                assert_eq!(catalog.files, before);
            }
        }
    }
}

#[test]
fn terminal_age_reads_are_lazy_and_trace_is_shared_across_independent_fallbacks() {
    use std::cell::Cell;
    struct TraceOnly {
        reads: Cell<u32>,
    }
    impl TaskRead for TraceOnly {
        fn read_text(&self, path: &Path) -> Option<String> {
            assert_eq!(path, Path::new("/task/trace.md"));
            self.reads.set(self.reads.get() + 1);
            Some("### 2026-09-22 10:20 — latest".into())
        }
    }
    let reader = TraceOnly {
        reads: Cell::new(0),
    };
    let path = Path::new("/task");
    let explicit = KanbanMetadata {
        transitions: vec![KanbanTransition {
            to_lane: Some("Cancelled".into()),
            at: Some("2000-01-01T00:00:00Z".into()),
            ..Default::default()
        }],
        ..Default::default()
    };
    assert!(
        derive_task_dates(&reader, path, Some("🟡 In progress"), Some(&explicit)) == (None, None)
    );
    assert!(
        derive_task_dates(&reader, path, Some("❌ Cancelled"), Some(&explicit))
            .1
            .is_some()
    );
    assert_eq!(reader.reads.get(), 0);
    assert_eq!(
        derive_task_dates(&reader, path, Some("✅ Done"), None),
        (None, Some("2026-09-22T10:20:00".into()))
    );
    assert_eq!(reader.reads.get(), 1);
    let invalid = KanbanMetadata {
        transitions: vec![KanbanTransition {
            to_lane: Some("Done".into()),
            at: Some("bad".into()),
            ..Default::default()
        }],
        ..Default::default()
    };
    assert_eq!(
        derive_task_dates(&reader, path, Some("❌ Cancelled"), Some(&invalid))
            .1
            .as_deref(),
        Some("2026-09-22T10:20:00")
    );
    assert_eq!(reader.reads.get(), 2);
    assert!(
        derive_task_dates(&Catalog::default(), path, Some("❌ Cancelled"), None) == (None, None)
    );
}

#[test]
fn scan_preserves_refusals_and_partial_error_behavior() {
    let mut catalog = Catalog::default();
    assert_eq!(
        scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos"))
            .err()
            .unwrap(),
        "Workspace does not exist: /ws"
    );
    catalog.file("/ws", "not a directory");
    assert_eq!(
        scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos"))
            .err()
            .unwrap(),
        "Workspace is not a directory: /ws"
    );
    for directory in [
        "/ws",
        "/ws/epics",
        "/ws/epics/E0001-example",
        "/ws/epics/E0001-example/T001-example",
    ] {
        catalog.directory(directory);
    }
    let error = scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos"))
        .err()
        .unwrap();
    assert!(error.contains(identity::MIGRATION_GUIDANCE));
    catalog
        .directories
        .remove(Path::new("/ws/epics/E0001-example/T001-example"));
    catalog.directory("/ws/epics/E0001-example/T0001-example");
    catalog
        .symlinks
        .insert(PathBuf::from("/ws/epics/E0001-example/T0001-example"));
    assert!(scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).is_err());
    catalog.failures.insert(PathBuf::from("/ws/epics"));
    assert_eq!(
        scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos"))
            .err()
            .unwrap(),
        "catalog enumeration refused"
    );
}

#[test]
fn creation_and_completion_short_circuit_unnecessary_reads() {
    struct ChecklistOnly;
    impl TaskRead for ChecklistOnly {
        fn read_text(&self, path: &Path) -> Option<String> {
            assert_eq!(path, Path::new("/task/checklist.md"), "unnecessary read");
            Some("**Task creation state:** ready".into())
        }
    }
    assert_eq!(
        read_task_creation_state(
            &ChecklistOnly,
            Path::new("/task/checklist.md"),
            Some(Path::new("/task/plan.md"))
        ),
        "finalized"
    );
    assert_eq!(
        derive_task_completed_at(
            &ChecklistOnly,
            Path::new("/task"),
            Some("❌ Cancelled"),
            None
        ),
        None
    );
    let kanban = KanbanMetadata {
        transitions: vec![KanbanTransition {
            to_lane: Some("Done".into()),
            at: Some("2026-09-22T10:00:00Z".into()),
            ..Default::default()
        }],
        ..Default::default()
    };
    assert_eq!(
        derive_task_completed_at(
            &ChecklistOnly,
            Path::new("/task"),
            Some("✅ Done"),
            Some(&kanban)
        ),
        Some("2026-09-22T10:00:00+00:00".into())
    );
    let absent = Catalog::default();
    assert_eq!(
        read_task_creation_state(&absent, Path::new("/missing"), None),
        "finalized"
    );
    assert!(read_task_kanban_metadata(&absent, Path::new("/task")).is_none());
}
