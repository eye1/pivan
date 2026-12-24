use super::metadata::{
    read_task_created_by, read_task_created_date, read_task_kanban_metadata, read_task_status,
};
use super::*;
use pivan_domain::task::metadata::{KanbanMetadata, KanbanTransition};
use std::cell::{Cell, RefCell};
use std::collections::BTreeSet;
use std::time::{Duration, SystemTime};

#[derive(Default)]
struct Catalog {
    directories: BTreeSet<PathBuf>,
    files: BTreeMap<PathBuf, String>,
    symlinks: BTreeSet<PathBuf>,
    failures: BTreeSet<PathBuf>,
    read_failures: BTreeSet<PathBuf>,
    reads: RefCell<Vec<PathBuf>>,
    stamp_reads: Cell<usize>,
    modified: BTreeMap<PathBuf, SystemTime>,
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
        self.reads.borrow_mut().push(path.to_path_buf());
        if self.read_failures.contains(path) {
            return None;
        }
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
    fn file_stamp(&self, path: &Path) -> FileStamp {
        self.stamp_reads.set(self.stamp_reads.get() + 1);
        self.files
            .get(path)
            .map_or(FileStamp::Missing, |text| FileStamp::Present {
                size: text.len() as u64,
                modified: *self.modified.get(path).unwrap_or(&SystemTime::UNIX_EPOCH),
                is_file: true,
            })
    }
    fn read_friction_text(&self, path: &Path) -> Result<Option<String>, String> {
        Ok((!self.path_is_symlink(path))
            .then(|| self.read_text(path))
            .flatten())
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
        "hasChecklist":true,"hasTechSpec":false,"unprocessedFrictionCount":2,"statusText":"🟡 Not started","progressText":"0%","progressPercent":0,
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
        json["epics"][0]["tasks"][1]["unprocessedFrictionCount"],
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

const FIRST_TASK: &str = "/ws/epics/E0001-example/T0001-example";
const SECOND_TASK: &str = "/ws/epics/E0001-example/T0002-other";

fn sample_catalog() -> Catalog {
    let mut catalog = Catalog::default();
    for path in [
        "/ws",
        "/ws/epics",
        "/ws/epics/E0001-example",
        FIRST_TASK,
        SECOND_TASK,
    ] {
        catalog.directory(path);
    }
    catalog.file(&format!("{FIRST_TASK}/checklist.md"), "## Goal\nFirst");
    catalog.file(&format!("{SECOND_TASK}/checklist.md"), "## Goal\nOther");
    catalog
}

fn task_reads(catalog: &Catalog) -> Vec<PathBuf> {
    std::mem::take(&mut *catalog.reads.borrow_mut())
        .into_iter()
        .filter(|path| super::task_path_for_hint(Path::new("/ws"), path).is_some())
        .collect()
}

#[test]
fn cached_summary_matches_uncached_and_clean_refresh_does_not_read_or_stat_task_files() {
    let catalog = sample_catalog();
    let now = Duration::ZERO;
    let mut cache = SummaryCache::new("/ws".into());
    let repos = Path::new("/repos");
    let uncached = scan_workspace(&catalog, "/ws".into(), repos).unwrap();
    let cached = cache.scan(&catalog, repos, now, false).unwrap();
    let expected = serde_json::to_value(uncached).unwrap();
    assert_eq!(serde_json::to_value(cached).unwrap(), expected);
    assert_eq!(catalog.stamp_reads.replace(0), 14);
    assert!(!task_reads(&catalog).is_empty());
    let repeat = cache.scan(&catalog, repos, now, false).unwrap();
    assert_eq!(serde_json::to_value(repeat).unwrap(), expected);
    assert!(task_reads(&catalog).is_empty());
    assert_eq!(catalog.stamp_reads.get(), 0);
}

#[test]
fn recent_task_models_reuse_the_warm_cache_and_skip_unrefreshed_cards() {
    use pivan_domain::task::metadata::{KanbanClassification, KanbanScheduler};

    let mut catalog = sample_catalog();
    let repos = Path::new("/repos");
    let mut cache = SummaryCache::new("/ws".into());
    let worker = KanbanScheduler {
        run_state: Some("idle".into()),
        run_id: Some("run-1".into()),
        pi_session: Some("rpc cockpit:15".into()),
        execution_model: Some("fixture/worker (Pi current model)".into()),
        started: Some("2026-12-15T12:00:00Z".into()),
        ..KanbanScheduler::default()
    };
    let metadata = KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "fixture".into(),
            area: "cache".into(),
            extensions: Default::default(),
        }),
        current_lane: Some("Done".into()),
        substate: Some("Complete".into()),
        planner_model: Some("fixture/planner".into()),
        scheduler: Some(worker.clone()),
        historical_execution_evidence: serde_json::from_str(r#"[
            {"field":"scheduler", "value": {"runState":"running", "runId":"run-0", "piSession":"rpc cockpit:9", "executionModel":"fixture/prior", "started":"2026-12-14T12:00:00Z"}},
            {"field":"scheduler", "value": {"runState":"starting", "runId":"run-2", "piSession":"rpc cockpit:10", "executionModel":"fixture/unconfirmed", "started":"2026-12-15T11:00:00Z"}},
            {"field":"scheduler", "value": {"runState":"running", "runId":"run-3", "piSession":"rpc cockpit:11", "executionModel":"fixture/future", "started":"2026-12-15T12:00:00.001Z"}},
            {"field":"scheduler", "value": {"runState":"running", "runId":"run-4", "piSession":"rpc cockpit:12", "executionModel":"fixture/bad-clock", "started":"invalid"}},
            {"field":"scheduler", "value": {"runState":"running", "runId":"run-5", "piSession":"rpc cockpit:13", "executionModel":"fixture/inside", "started":"2026-12-08T12:00:00.001Z"}},
            {"field":"scheduler", "value": {"runState":"running", "runId":"run-6", "piSession":"rpc cockpit:14", "executionModel":"fixture/outside", "started":"2026-12-08T11:59:59.999Z"}}
        ]"#).unwrap(),
        ..KanbanMetadata::default()
    };
    catalog.file(
        &format!("{FIRST_TASK}/checklist.md"),
        "**Created at:** 2026-12-08T12:00:00Z\n## Goal\nFirst",
    );
    catalog.file(
        &format!("{FIRST_TASK}/kanban.json"),
        &serde_json::to_string(&metadata).unwrap(),
    );
    let old = KanbanMetadata {
        planner_model: Some("fixture/old".into()),
        scheduler: None,
        historical_execution_evidence: vec![],
        ..metadata.clone()
    };
    catalog.file(
        &format!("{SECOND_TASK}/checklist.md"),
        "**Created at:** 2026-12-08T11:59:59Z\n## Goal\nOther",
    );
    catalog.file(
        &format!("{SECOND_TASK}/kanban.json"),
        &serde_json::to_string(&old).unwrap(),
    );

    let now = 1_797_336_000_000;
    let pending = BTreeSet::new();
    assert_eq!(cache.recent_task_models(now, &pending), None);
    cache.scan(&catalog, repos, Duration::ZERO, false).unwrap();
    task_reads(&catalog);
    catalog.stamp_reads.set(0);
    let mut expected: BTreeSet<String> = ["fixture/planner", "fixture/prior", "fixture/worker"]
        .map(str::to_owned)
        .into();
    expected.insert("fixture/inside".into());
    for _ in 0..2 {
        assert_eq!(
            cache.recent_task_models(now, &pending),
            Some((expected.clone(), true))
        );
    }
    assert!(task_reads(&catalog).is_empty());
    assert_eq!(catalog.stamp_reads.get(), 0);

    let changed = BTreeSet::from([PathBuf::from(FIRST_TASK)]);
    assert_eq!(
        cache.recent_task_models(now, &changed),
        Some((BTreeSet::new(), false))
    );
    let replacement = KanbanMetadata {
        planner_model: Some("fixture/new".into()),
        ..metadata
    };
    let path = format!("{FIRST_TASK}/kanban.json");
    catalog.file(&path, &serde_json::to_string(&replacement).unwrap());
    cache.refresh(&catalog, repos, &[path]).unwrap().unwrap();
    let reads = task_reads(&catalog);
    assert!(!reads.is_empty());
    assert!(reads.iter().all(|path| path.starts_with(FIRST_TASK)));
    let mut expected: BTreeSet<String> = ["fixture/new", "fixture/prior", "fixture/worker"]
        .map(str::to_owned)
        .into();
    expected.insert("fixture/inside".into());
    assert_eq!(
        cache.recent_task_models(now, &pending),
        Some((expected, true))
    );
}

#[test]
fn dirty_task_is_read_immediately_even_when_its_signature_did_not_change() {
    let mut catalog = sample_catalog();
    let now = Duration::ZERO;
    let repos = Path::new("/repos");
    let mut cache = SummaryCache::new("/ws".into());
    cache.scan(&catalog, repos, now, false).unwrap();
    task_reads(&catalog);
    catalog.file(&format!("{FIRST_TASK}/checklist.md"), "## Goal\nFresh");
    cache.invalidate(Path::new(FIRST_TASK));
    let summary = cache.scan(&catalog, repos, now, false).unwrap();
    assert_eq!(
        summary.epics[0].tasks[0].goal_text.as_deref(),
        Some("Fresh")
    );
    let reads = task_reads(&catalog);
    assert!(!reads.is_empty());
    assert!(reads.iter().all(|path| path.starts_with(FIRST_TASK)));
}

#[test]
fn sweep_checks_size_and_mtime_at_selection_and_at_most_once_per_hour() {
    let mut catalog = sample_catalog();
    let now = Duration::ZERO;
    let repos = Path::new("/repos");
    let mut cache = SummaryCache::new("/ws".into());
    cache.scan(&catalog, repos, now, false).unwrap();
    task_reads(&catalog);
    catalog.file(
        &format!("{FIRST_TASK}/checklist.md"),
        "## Goal\nLonger text",
    );
    let later = now + Duration::from_secs(3599);
    let summary = cache.scan(&catalog, repos, later, false).unwrap();
    assert_eq!(
        summary.epics[0].tasks[0].goal_text.as_deref(),
        Some("First")
    );
    assert!(task_reads(&catalog).is_empty());
    let later = later + Duration::from_secs(1);
    let summary = cache.scan(&catalog, repos, later, false).unwrap();
    assert_eq!(
        summary.epics[0].tasks[0].goal_text.as_deref(),
        Some("Longer text")
    );
    let reads = task_reads(&catalog);
    assert!(!reads.is_empty() && reads.iter().all(|path| path.starts_with(FIRST_TASK)));
    let path = format!("{SECOND_TASK}/checklist.md");
    catalog.file(&path, "## Goal\nFresh");
    catalog.modified.insert(
        path.into(),
        SystemTime::UNIX_EPOCH + Duration::from_nanos(1),
    );
    let summary = cache.scan(&catalog, repos, later, false).unwrap();
    assert_eq!(
        summary.epics[0].tasks[1].goal_text.as_deref(),
        Some("Other")
    );
    assert!(task_reads(&catalog).is_empty());
    let summary = cache.scan(&catalog, repos, later, true).unwrap();
    assert_eq!(
        summary.epics[0].tasks[1].goal_text.as_deref(),
        Some("Fresh")
    );
    let reads = task_reads(&catalog);
    assert!(!reads.is_empty() && reads.iter().all(|path| path.starts_with(SECOND_TASK)));
}

#[test]
fn transient_read_errors_are_not_cached() {
    let mut catalog = sample_catalog();
    let path = PathBuf::from(format!("{FIRST_TASK}/checklist.md"));
    catalog.read_failures.insert(path.clone());
    let mut cache = SummaryCache::new("/ws".into());
    let now = Duration::ZERO;
    let repos = Path::new("/repos");
    let summary = cache.scan(&catalog, repos, now, false).unwrap();
    assert!(summary.epics[0].tasks[0].goal_text.is_none());
    catalog.read_failures.remove(&path);
    let summary = cache.scan(&catalog, repos, now, false).unwrap();
    assert_eq!(
        summary.epics[0].tasks[0].goal_text.as_deref(),
        Some("First")
    );
}

#[test]
fn full_refresh_discovers_and_evicts_task_and_epic_folders_without_a_sweep() {
    let mut catalog = sample_catalog();
    let mut cache = SummaryCache::new("/ws".into());
    let now = Duration::ZERO;
    let repos = Path::new("/repos");
    cache.scan(&catalog, repos, now, false).unwrap();
    catalog.directories.remove(Path::new(FIRST_TASK));
    catalog.directory("/ws/epics/E0002-new");
    catalog.directory("/ws/epics/E0002-new/T0003-new");
    let summary = cache.scan(&catalog, repos, now, false).unwrap();
    assert_eq!(summary.epics.len(), 2);
    assert_eq!(summary.epics[0].tasks.len(), 1);
    assert_eq!(summary.epics[1].tasks[0].id, "T0003");
    catalog.directories.remove(Path::new("/ws/epics/E0002-new"));
    catalog.directory(FIRST_TASK);
    catalog.file(&format!("{FIRST_TASK}/checklist.md"), "## Goal\nAgain");
    let summary = cache.scan(&catalog, repos, now, false).unwrap();
    assert_eq!(summary.epics.len(), 1);
    assert_eq!(
        summary.epics[0].tasks[0].goal_text.as_deref(),
        Some("Again")
    );
}

#[test]
fn targeted_file_changes_touch_only_the_exact_task_or_epic_fields() {
    let mut catalog = sample_catalog();
    let mut cache = SummaryCache::new("/ws".into());
    let repos = Path::new("/repos");
    cache.scan(&catalog, repos, Duration::ZERO, false).unwrap();
    task_reads(&catalog);
    catalog.stamp_reads.set(0);
    let file = format!("{FIRST_TASK}/checklist.md");
    catalog.file(&file, "## Goal\nFresh");
    let patch = cache
        .refresh(&catalog, repos, &[file.clone(), file])
        .unwrap()
        .unwrap();
    assert!(patch.epics.is_empty());
    assert_eq!(patch.tasks.len(), 1);
    assert_eq!(patch.tasks[0].goal_text.as_deref(), Some("Fresh"));
    assert_eq!(catalog.stamp_reads.get(), 7);
    let reads = task_reads(&catalog);
    assert_eq!(
        reads
            .iter()
            .filter(|path| path.ends_with("checklist.md"))
            .count(),
        1
    );
    assert!(reads.iter().all(|path| path.starts_with(FIRST_TASK)));

    let file = "/ws/epics/E0001-example/epic.md";
    catalog.file(file, "**Status:** New epic status");
    let patch = cache
        .refresh(&catalog, repos, &[file.into()])
        .unwrap()
        .unwrap();
    assert_eq!(
        patch.epics[0].status_text.as_deref(),
        Some("New epic status")
    );
    assert!(patch.tasks.is_empty() && task_reads(&catalog).is_empty());
    let patch = cache
        .refresh(
            &catalog,
            repos,
            &[
                "/ws/README.md".into(),
                "/ws/.pivan/task-id-associations.json".into(),
                "/repos/example".into(),
            ],
        )
        .unwrap()
        .unwrap();
    assert!(patch.historical_task_paths.is_some() && patch.repos.is_some());
    assert!(patch.tasks.is_empty() && patch.epics.is_empty());
}

#[test]
fn targeted_topology_discovers_renames_and_late_checklists_and_rejects_bad_routes() {
    let mut catalog = sample_catalog();
    let mut cache = SummaryCache::new("/ws".into());
    let now = Duration::ZERO;
    let repos = Path::new("/repos");
    cache.scan(&catalog, repos, now, false).unwrap();
    task_reads(&catalog);
    let renamed_task = "/ws/epics/E0001-example/T0001-renamed";
    catalog.directories.remove(Path::new(FIRST_TASK));
    catalog.directory(renamed_task);
    let patch = cache
        .refresh(&catalog, repos, &["/ws/epics/E0001-example".into()])
        .unwrap()
        .unwrap();
    assert_eq!(patch.removed_task_paths, [FIRST_TASK]);
    assert_eq!(patch.tasks[0].path, renamed_task);
    assert!(!patch.tasks[0].has_checklist);
    assert!(task_reads(&catalog)
        .iter()
        .all(|path| path.starts_with(renamed_task)));

    let file = format!("{renamed_task}/checklist.md");
    catalog.file(&file, "## Goal\nLate stub");
    let patch = cache.refresh(&catalog, repos, &[file]).unwrap().unwrap();
    assert!(patch.tasks[0].has_checklist);

    catalog
        .directories
        .remove(Path::new("/ws/epics/E0001-example"));
    catalog.directory("/ws/epics/E0002-renamed");
    let new_task = "/ws/epics/E0002-renamed/T0003-new";
    catalog.directory(new_task);
    let patch = cache
        .refresh(&catalog, repos, &["/ws/epics".into()])
        .unwrap()
        .unwrap();
    assert_eq!(patch.removed_epic_paths, ["/ws/epics/E0001-example"]);
    assert_eq!(patch.epics[0].id, "E0002");
    assert_eq!(patch.tasks[0].path, new_task);
    assert!(cache
        .refresh(&catalog, repos, &["/foreign/checklist.md".into()])
        .unwrap()
        .is_none());
    catalog.directory("/ws/epics/E0002-renamed/T003-invalid");
    assert!(cache
        .refresh(&catalog, repos, &["/ws/epics/E0002-renamed".into()])
        .is_err());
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
        derive_task_dates(
            &Catalog::default(),
            Path::new("/task"),
            Some("❌ Cancelled"),
            None
        )
        .0,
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
        derive_task_dates(
            &ChecklistOnly,
            Path::new("/task"),
            Some("✅ Done"),
            Some(&kanban)
        )
        .0,
        Some("2026-09-22T10:00:00+00:00".into())
    );
    let absent = Catalog::default();
    assert_eq!(
        read_task_creation_state(&absent, Path::new("/missing"), None),
        "finalized"
    );
    assert!(read_task_kanban_metadata(&absent, Path::new("/task")).is_none());
}

#[test]
fn checklist_reads_project_task_fields() {
    let mut catalog = Catalog::default();
    let path = Path::new("/task/checklist.md");
    assert_eq!(read_task_status(&catalog, path), (None, None, None));
    for (status, percent) in [("🟡 In progress", 50), ("✅ Done", 100)] {
        catalog.file("/task/checklist.md", &format!("**Status:** {status}\n**Progress:** 60%\n\n## Phases\n- [-] Parent\n  - [x] Done\n  - [ ] Pending\n"));
        assert_eq!(
            read_task_status(&catalog, path),
            (
                Some(status.into()),
                Some(format!("{percent}%")),
                Some(percent)
            )
        );
    }
    for (input, author, date) in [
        (
            "**Created by:** Kanban Agent\n**Created:** 2026-07-16",
            Some("Kanban Agent"),
            Some("2026-07-16"),
        ),
        (
            "**Created by:**   \n**Created at:** 2026-07-16T10:15:00Z",
            None,
            Some("2026-07-16T10:15:00+00:00"),
        ),
        (
            "Created by: prose only\n**Created:** not-a-date",
            None,
            None,
        ),
        ("## Status: 🟡 Not started", None, None),
    ] {
        catalog.file("/task/checklist.md", input);
        assert_eq!(
            read_task_created_by(&catalog, path).as_deref(),
            author,
            "{input}"
        );
        assert_eq!(
            read_task_created_date(&catalog, path).as_deref(),
            date,
            "{input}"
        );
    }
}

#[test]
fn creation_uses_markers_then_the_plan_stub() {
    let mut catalog = Catalog::default();
    let checklist = Path::new("/task/checklist.md");
    let plan = Path::new("/task/plan.md");
    for (body, expected) in [
        ("**Task creation state:** finalized", "finalized"),
        ("**Task creation state:** creating", "creating"),
        ("## Goal\n\nReal task.", "finalized"),
    ] {
        catalog.file(
            "/task/checklist.md",
            &format!("## Status: 🟡 Not started\n{body}"),
        );
        assert_eq!(
            read_task_creation_state(&catalog, checklist, None),
            expected,
            "{body}"
        );
    }
    catalog.file(
        "/task/checklist.md",
        "## Status: 🟡 Not started\n\n## Goal\n\nRemote-published stub for `demo`.\n",
    );
    catalog.file(
        "/task/plan.md",
        "## Stub notice\n\nThis is a remote-published Pivan task stub.\n",
    );
    assert_eq!(
        read_task_creation_state(&catalog, checklist, Some(plan)),
        "creating"
    );
}

#[test]
fn completion_requires_done_and_affirmative_evidence() {
    let mut catalog = Catalog::default();
    let task = Path::new("/task");
    let kanban = KanbanMetadata {
        transitions: [
            ("2026-07-20T09:30:00Z", "Done"),
            ("not-a-date", "Done"),
            ("2026-07-20T13:30:00+02:00", "Done"),
            ("2026-07-21T13:30:00Z", "Coding"),
        ]
        .into_iter()
        .map(|(at, lane)| KanbanTransition {
            at: Some(at.into()),
            to_lane: Some(lane.into()),
            ..Default::default()
        })
        .collect(),
        ..Default::default()
    };
    for status in ["❌ Cancelled", "🟡 In progress", "✅ Done"] {
        assert_eq!(
            derive_task_dates(&catalog, task, Some(status), None).0,
            None
        );
        assert_eq!(
            derive_task_dates(&catalog, task, Some(status), Some(&kanban))
                .0
                .as_deref(),
            (status == "✅ Done").then_some("2026-07-20T13:30:00+02:00"),
        );
    }
    catalog.file("/task/trace.md", "# Trace\n\n### 2026-02-30 09:15 — impossible date\n\n### 2026-07-18 09:15 — first valid\n\nNot a heading 2026-07-22 10:00\n### 2026-07-19 10:45\n- Canonical finalizer returned RESULT finalized, lifecycle persisted.\n### 2026-07-21 14:45 — later trace heading\n\n- closed\n");
    for (metadata, expected) in [
        (None, "2026-07-19T10:45:00"),
        (Some(&kanban), "2026-07-20T13:30:00+02:00"),
    ] {
        assert_eq!(
            derive_task_dates(&catalog, task, Some("✅ Done"), metadata)
                .0
                .as_deref(),
            Some(expected)
        );
    }
}

#[test]
fn checklist_pr_fallback_preserves_the_link() {
    use pivan_domain::task::metadata::{KanbanClassification, KanbanRepository};

    let mut catalog = Catalog::default();
    let card = KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "test".into(),
            area: "kanban".into(),
            extensions: Default::default(),
        }),
        current_lane: Some("Review/PR".into()),
        substate: Some("PR open".into()),
        repositories: vec![KanbanRepository {
            name: "repohub-gui".into(),
            ..Default::default()
        }],
        ..Default::default()
    };
    let url = "https://github.com/OWNER/repohub-gui/pull/55";
    catalog.file("/task/kanban.json", &serde_json::to_string(&card).unwrap());
    catalog.file(
        "/task/checklist.md",
        &format!("## Status: 🟡 In progress\n\nPR: {url}\n"),
    );
    let card = read_task_kanban_metadata(&catalog, Path::new("/task")).unwrap();
    let pr = &card.repositories[0].pull_requests[0];
    assert_eq!(pr.url.as_deref(), Some(url));
    assert_eq!(pr.number, Some(55));
    assert_eq!(pr.task_link.as_deref(), Some("/task/checklist.md"));
}
