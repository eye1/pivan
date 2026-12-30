use super::super::read_from;
use super::*;
use crate::test_support::task_world::{kanban, write_kanban, write_status, TaskWorld};
use pivan_domain::task::metadata::{KanbanScheduler, KanbanTransition};
use pivan_domain::task::worker_transcript::kanban_session_stem;

const EPIC: &str = "E0001-fixture";
const TASK: &str = "T0001-short";
const PLANNER: &str = "guided-create-origin-test.jsonl";

struct World {
    _temp: tempfile::TempDir,
    root: PathBuf,
    sessions: PathBuf,
    directory: PathBuf,
}

impl World {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let sessions = root.join("sessions");
        let directory = sessions.join("--workspace--");
        fs::create_dir_all(&directory).unwrap();
        Self {
            _temp: temp,
            root,
            sessions,
            directory,
        }
    }

    fn task(&self, name: &str) -> PathBuf {
        let task = TaskWorld::new(&self.root).task(EPIC, name, "✅ Done");
        write_kanban(&task, &kanban("Done", "Complete"));
        task
    }

    fn worker(&self, task: &str, run: &str) -> PathBuf {
        let stem = kanban_session_stem(run, 1, EPIC, task);
        self.directory.join(format!("{stem}.jsonl"))
    }

    fn save_with(
        &self,
        retry: &mut Retry,
        budget: Duration,
        busy: impl Fn() -> Busy,
    ) -> (Report, usize) {
        let cancelled = AtomicBool::new(false);
        let mut writes = 0;
        let report = Run {
            workspace: &self.root,
            sessions_root: &self.sessions,
            directory: &self.directory,
            cancelled: &cancelled,
            budget,
        }
        .save(
            retry,
            || Ok(busy()),
            |batch| {
                writes += 1;
                Ok(apply(batch))
            },
        )
        .unwrap();
        (report, writes)
    }

    fn save(&self) -> Report {
        self.save_with(&mut Retry::new(), RUN_BUDGET, Busy::default)
            .0
    }

    fn card(&self, task: &Path) -> Value {
        let details = read_from(&self.root, task, &self.sessions, &self.directory).unwrap();
        serde_json::to_value(details).unwrap()
    }
}

fn apply(batch: &str) -> Value {
    let batch: Value = serde_json::from_str(batch).unwrap();
    let tasks = batch["tasks"].as_array().unwrap();
    for item in tasks {
        let path = Path::new(item["taskPath"].as_str().unwrap()).join("kanban.json");
        let mut record: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let mut entries: BTreeMap<String, Value> = BTreeMap::new();
        let current = record["savedSessions"].as_array().cloned();
        for entry in current
            .into_iter()
            .flatten()
            .chain(item["sessions"].as_array().unwrap().iter().cloned())
        {
            entries.insert(entry["file"].as_str().unwrap().into(), entry);
        }
        record["savedSessions"] = entries.into_values().collect();
        fs::write(path, serde_json::to_vec(&record).unwrap()).unwrap();
    }
    json!({"written": tasks.len(), "skipped": []})
}

fn line(role: &str, model: &str, minute: Option<u8>, cost: Option<f64>) -> String {
    let mut message = json!({"role": role});
    if role == "assistant" {
        message["provider"] = "p".into();
        message["model"] = model.into();
        message["usage"] =
            cost.map_or_else(|| json!({}), |total| json!({"cost": {"total": total}}));
    }
    let mut entry = json!({"type": "message", "message": message});
    if let Some(minute) = minute {
        entry["timestamp"] = format!("2026-12-24T11:{minute:02}:00.120Z").into();
    }
    format!("{entry}\n")
}

fn turn(model: &str, minute: u8, cost: f64) -> String {
    line("user", "", Some(minute), None) + &line("assistant", model, Some(minute + 1), Some(cost))
}

fn rows_by_model<'a>(card: &'a Value, model: &str) -> &'a Value {
    card["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["model"] == model)
        .unwrap()
}

#[test]
fn the_card_is_the_same_after_every_session_file_is_removed() {
    let world = World::new();
    let task = world.task(TASK);
    let worker = world.worker(TASK, "workflow-build");
    let review = world.worker(TASK, "review-check");
    let silent = world.worker(TASK, "workflow-silent");
    let planner = world.directory.join(PLANNER);
    let mut metadata = kanban("Done", "Complete");
    metadata.planner_session_path = Some(planner.to_str().unwrap().into());
    metadata.planner_model = Some("p/saved-planner".into());
    metadata.transitions = vec![KanbanTransition {
        from_lane: Some("Done".into()),
        to_lane: Some("Coding".into()),
        at: Some("2026-12-24T11:30:00Z".into()),
        ..Default::default()
    }];
    metadata.scheduler = Some(KanbanScheduler {
        run_state: Some("running".into()),
        last_heartbeat: Some("2026-01-01T00:00:00Z".into()),
        pi_session_path: Some(silent.to_string_lossy().into_owned()),
        execution_model: Some("p/silent-worker".into()),
        ..Default::default()
    });
    write_kanban(&task, &metadata);
    fs::write(
        &worker,
        turn("partial", 0, 0.1)
            + &line("assistant", "partial", None, Some(0.2))
            + &line("assistant", "partial", None, Some(1.000_000_000_000_1))
            + &line("assistant", "unknown-time", None, Some(0.0))
            + &line("assistant", "no-cost", Some(5), None)
            + &turn("partial", 40, 0.7),
    )
    .unwrap();
    fs::write(&review, turn("reviewer", 10, 2.5)).unwrap();
    fs::write(&silent, line("user", "", Some(1), None)).unwrap();
    fs::write(&planner, turn("planner", 0, 0.3)).unwrap();

    let before = world.card(&task);
    assert_eq!(before["reviewed"], "yes");
    let partial = rows_by_model(&before, "p/partial");
    assert_eq!(partial["turns"], 3);
    assert_eq!(partial["workingMs"], 60_000);
    assert_eq!(partial["timeIncomplete"], true);
    let unknown = rows_by_model(&before, "p/unknown-time");
    assert_eq!(unknown["workingMs"], Value::Null);
    assert_eq!(unknown["timeIncomplete"], true);

    let report = world.save();
    assert_eq!((report.saved, report.failed, report.left), (4, 0, 0));
    assert_eq!(world.card(&task), before);
    for file in [&worker, &review, &silent, &planner] {
        fs::remove_file(file).unwrap();
    }
    assert_eq!(world.card(&task), before);
}

#[test]
fn an_older_copy_is_not_refreshed_until_its_transcript_grows() {
    let world = World::new();
    let task = world.task(TASK);
    let worker = world.worker(TASK, "workflow-build");
    fs::write(&worker, turn("first", 0, 1.0)).unwrap();
    assert_eq!(world.save().saved, 1);
    let path = task.join("kanban.json");
    let mut legacy: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    legacy["savedSessions"][0]["rows"][0]
        .as_object_mut()
        .unwrap()
        .remove("turns");
    let legacy_bytes = serde_json::to_vec(&legacy).unwrap();
    fs::write(&path, &legacy_bytes).unwrap();

    assert_eq!(world.card(&task)["rows"][0]["turns"], 1);
    let (report, writes) = world.save_with(&mut Retry::new(), RUN_BUDGET, Busy::default);
    assert_eq!((report, writes), (Report::default(), 0));
    assert_eq!(fs::read(&path).unwrap(), legacy_bytes);
    fs::remove_file(&worker).unwrap();
    let old_row = &world.card(&task)["rows"][0];
    assert_eq!(old_row["turns"], Value::Null);
    assert_eq!(old_row["knownCostUsd"], 1.0);

    let grown = turn("first", 0, 1.0) + &turn("second", 3, 2.0);
    fs::write(&worker, &grown).unwrap();
    assert_eq!(world.save().saved, 1);
    assert_eq!(world.card(&task)["rows"].as_array().unwrap().len(), 2);

    fs::write(&worker, turn("replaced", 0, 9.0)).unwrap();
    let report = world.save();
    assert_eq!((report.saved, report.shrunk), (0, 1));
    fs::remove_file(&worker).unwrap();
    let refreshed = world.card(&task);
    assert_eq!(refreshed["rows"].as_array().unwrap().len(), 2);
    assert_eq!(rows_by_model(&refreshed, "p/first")["turns"], 1);
    assert_eq!(rows_by_model(&refreshed, "p/second")["turns"], 1);
}

#[test]
fn a_file_that_cannot_be_read_uses_its_copy_and_never_replaces_it() {
    let world = World::new();
    let task = world.task(TASK);
    let worker = world.worker(TASK, "workflow-build");
    let fresh = world.worker(TASK, "workflow-broken");
    fs::write(&worker, turn("first", 0, 1.0)).unwrap();
    world.save();
    let saved = world.card(&task);
    fs::write(&worker, turn("first", 0, 1.0) + "not json\n").unwrap();
    assert_eq!(world.card(&task), saved);
    let report = world.save();
    assert_eq!((report.saved, report.failed), (0, 1));
    assert_eq!(world.card(&task), saved);

    fs::write(&fresh, "not json\n").unwrap();
    let card = world.card(&task);
    assert_eq!(card["rows"].as_array().unwrap().len(), 2);
    assert!(card["rows"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["model"] == Value::Null && row["incomplete"] == true));
}

#[test]
fn sessions_from_two_macs_count_once() {
    let world = World::new();
    let task = world.task(TASK);
    let worker = world.worker(TASK, "workflow-build");
    let name = worker.file_name().unwrap().to_str().unwrap().to_owned();
    let mut metadata = kanban("Done", "Complete");
    metadata.scheduler = Some(KanbanScheduler {
        pi_session_path: Some(format!("/Users/other/.pi/agent/sessions/--x--/{name}")),
        execution_model: Some("p/saved".into()),
        session_cost_usd: Some(50.0),
        ..Default::default()
    });
    write_kanban(&task, &metadata);
    let fallback = world.card(&task);
    assert_eq!(fallback["rows"][0]["knownCostUsd"], 50.0);

    fs::write(&worker, turn("actual", 0, 1.0)).unwrap();
    let card = world.card(&task);
    assert_eq!(card["rows"].as_array().unwrap().len(), 1);
    world.save();
    fs::remove_file(&worker).unwrap();
    assert_eq!(world.card(&task), card);
}

#[test]
fn a_busy_or_unfinished_task_is_not_saved() {
    let world = World::new();
    let task = world.task(TASK);
    let worker = world.worker(TASK, "workflow-build");
    fs::write(&worker, turn("first", 0, 1.0)).unwrap();
    let name = worker.file_name().unwrap().to_str().unwrap().to_owned();

    let by_file = || Busy {
        files: [name.clone()].into(),
        ..Default::default()
    };
    let by_task = || Busy {
        tasks: [task.clone()].into(),
        ..Default::default()
    };
    for busy in [&by_file as &dyn Fn() -> Busy, &by_task] {
        let (report, writes) = world.save_with(&mut Retry::new(), RUN_BUDGET, busy);
        assert_eq!((report.busy_tasks, writes), (1, 0));
    }
    write_status(&task, "🟡 In progress");
    assert_eq!(world.save(), Report::default());
    write_status(&task, "✅ Done");
    assert_eq!(world.save().saved, 1);
}

#[test]
fn the_time_limit_saves_one_session_and_a_failing_one_goes_last() {
    let world = World::new();
    let mut files = Vec::new();
    for (name, closed) in [(TASK, "2026-12-01"), ("T0002-newer", "2026-12-02")] {
        let task = world.task(name);
        fs::write(
            task.join("checklist.md"),
            format!("## Status: ✅ Done\n**Closed at:** {closed}T10:00:00Z\n"),
        )
        .unwrap();
        let worker = world.worker(name, "workflow-build");
        fs::write(&worker, turn("first", 0, 1.0)).unwrap();
        files.push((task, worker));
    }
    fs::write(&files[1].1, "not json\n").unwrap();
    let mut retry = Retry::new();
    let (report, writes) = world.save_with(&mut retry, Duration::ZERO, Busy::default);
    assert_eq!(
        (report.saved, report.failed, report.left, writes),
        (0, 1, 1, 0)
    );
    let (report, _) = world.save_with(&mut retry, Duration::ZERO, Busy::default);
    assert_eq!((report.saved, report.left), (1, 1));
    assert!(fs::read_to_string(files[0].0.join("kanban.json"))
        .unwrap()
        .contains("savedSessions"));
}

#[test]
fn a_cancelled_run_writes_nothing() {
    let world = World::new();
    world.task(TASK);
    fs::write(world.worker(TASK, "workflow-build"), turn("first", 0, 1.0)).unwrap();
    let cancelled = AtomicBool::new(true);
    let report = Run {
        workspace: &world.root,
        sessions_root: &world.sessions,
        directory: &world.directory,
        cancelled: &cancelled,
        budget: RUN_BUDGET,
    }
    .save(
        &mut Retry::new(),
        || Ok(Busy::default()),
        |_| panic!("a cancelled run must not write"),
    )
    .unwrap();
    assert_eq!(report, Report::default());
}

#[test]
fn a_task_the_writer_refuses_is_reported_and_retried_last() {
    let world = World::new();
    let task = world.task(TASK);
    fs::write(world.worker(TASK, "workflow-build"), turn("first", 0, 1.0)).unwrap();
    let cancelled = AtomicBool::new(false);
    let mut retry = Retry::new();
    let report = Run {
        workspace: &world.root,
        sessions_root: &world.sessions,
        directory: &world.directory,
        cancelled: &cancelled,
        budget: RUN_BUDGET,
    }
    .save(
        &mut retry,
        || Ok(Busy::default()),
        |_| Ok(json!({"written": 0, "skipped": [{"taskPath": task, "reason": "busy"}]})),
    )
    .unwrap();
    assert_eq!((report.saved, report.refused_tasks), (0, 1));
    assert_eq!(retry.len(), 1);
}
