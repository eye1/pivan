use super::metadata::read_task_kanban_metadata;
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
    catalog.file("/repos/example/.git", "gitdir: elsewhere");
    let before = catalog.files.clone();
    let summary = scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).unwrap();
    let json = serde_json::to_value(summary).unwrap();
    let expected: serde_json::Value = serde_json::from_str(r#"{
        "id":"T0001","slug":"example","path":"/ws/epics/E0001-example/T0001-example",
        "hasChecklist":true,"hasTechSpec":false,"statusText":"🟡 Not started","progressText":"0%","progressPercent":0,
        "taskCreationState":"creating","createdBy":null,"createdDate":null,"completedAt":null,
        "goalText":"Keep bytes","whatsLeftText":null,"notesText":null,"planGoalText":null,"planSummaryText":null,"lock":null,"kanban":null
    }"#).unwrap();
    assert_eq!(json["epics"][0]["tasks"][0], expected);
    assert_eq!(
        json["epics"][0]["tasks"][1]["taskCreationState"],
        "finalized"
    );
    assert_eq!(json["epics"][0]["tasks"][1]["hasChecklist"], false);
    assert_eq!(json["repos"][0]["isGitRepo"], true);
    assert_eq!(json["repositoriesRoot"], "/repos");
    assert_eq!(catalog.files, before);
    catalog.file(
        "/ws/epics/E0001-example/T0001-example/checklist.md",
        "## Status: ✅ Done\n**Progress:** 100%\n**Task creation state:** finalized",
    );
    catalog.file(
        "/ws/epics/E0001-example/T0001-example/trace.md",
        "### 2026-09-22 10:20 — closed",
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
fn scan_projects_historical_timing_without_authority_or_writes() {
    let fixtures = serde_json::json!([
        {"name":"schema2-succeeded","record":{"schemaVersion":2,"currentLane":"Done","substate":"Complete","scheduler":{"runState":"succeeded"},
            "implementationStartedAt":"2026-09-30T07:41:58Z","transitions":[{"toLane":"Done","at":"2026-09-30T10:39:38Z"},{"toLane":"Done","at":"invalid"}],"opaque":true},
         "timing":{"schemaVersion":2,"implementationStartedAt":"2026-09-30T07:41:58Z","completedAt":"2026-09-30T10:39:38+00:00"},"completedAt":"2026-09-30T10:39:38+00:00","displayAdmitted":true},
        {"name":"schema3-retained-running","record":{"schemaVersion":3,"currentLane":"Done","substate":"Complete","scheduler":{"runState":"running"},
            "implementationStartedAt":"2026-10-02T10:32:31Z","transitions":[{"toLane":"Done","at":"2026-10-02T11:51:23Z"}]},
         "timing":{"schemaVersion":3,"implementationStartedAt":"2026-10-02T10:32:31Z","completedAt":"2026-10-02T11:51:23+00:00"},"completedAt":"2026-10-02T11:51:23+00:00","displayAdmitted":false},
        {"name":"no-start-no-recovery","record":{"schemaVersion":3,"currentLane":"Done","substate":"Complete","transitions":[{"toLane":"Coding","at":"2026-10-02T10:32:31Z"},{"toLane":"Done","at":"2026-10-02T11:51:23Z"}]},
         "timing":{"schemaVersion":3,"implementationStartedAt":null,"completedAt":"2026-10-02T11:51:23+00:00"},"completedAt":"2026-10-02T11:51:23+00:00","displayAdmitted":true},
        {"name":"trace-fallback","record":{"schemaVersion":2,"currentLane":"Done","substate":"Complete","implementationStartedAt":"2026-10-05T10:00:00Z","transitions":[]},
         "timing":{"schemaVersion":2,"implementationStartedAt":"2026-10-05T10:00:00Z","completedAt":null},"completedAt":"2026-10-05T12:00:00","displayAdmitted":true}
    ]);
    for fixture in fixtures.as_array().unwrap() {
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
            &fixture["record"].to_string(),
        );
        // A later bookkeeping trace must not override a valid stored Done instant.
        catalog.file(
            "/ws/epics/E0001-example/T0001-example/trace.md",
            "### 2026-10-05 12:00 — bookkeeping",
        );
        let before = catalog.files.clone();
        let summary = scan_workspace(&catalog, PathBuf::from("/ws"), Path::new("/repos")).unwrap();
        let task = serde_json::to_value(&summary.epics[0].tasks[0]).unwrap();
        assert_eq!(
            task["completedAt"], fixture["completedAt"],
            "{}",
            fixture["name"]
        );
        assert_eq!(task["historicalExecutionTiming"], fixture["timing"]);
        if fixture["displayAdmitted"] == true {
            assert_eq!(task["kanban"], serde_json::Value::Null);
            assert_eq!(task["historicalKanban"]["kind"], "completed-read-only");
        } else {
            assert!(task.get("historicalKanban").is_none());
            assert_eq!(
                task["kanban"]["implementationStartedAt"],
                serde_json::Value::Null
            );
            assert!(!task["kanban"]["warnings"].as_array().unwrap().is_empty());
            assert_eq!(task["kanban"]["scheduler"], serde_json::Value::Null);
        }
        assert_eq!(catalog.files, before);
    }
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
            None,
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
            Some(&kanban),
            None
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
