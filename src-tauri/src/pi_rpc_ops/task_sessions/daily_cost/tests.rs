use super::epics;
use super::pass::{self, Progress};
use super::reader::{Listed, Outcome, Reader};
use super::store::Store;
use super::{DailyCost, Snapshot, Target};
use pivan_domain::task::session_details::{CostType, SessionCost};
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, SystemTime};
use tempfile::TempDir;

const WORKER: &str = "kanban__workflow-1__attempt-1__E0001-epic__epic.md__T0001-thing.jsonl";

fn header(id: &str) -> String {
    format!("{{\"type\":\"session\",\"id\":\"{id}\",\"timestamp\":\"2026-03-01T12:00:00Z\"}}\n")
}

fn reply(day: u32, cost: f64) -> String {
    format!(
        "{{\"type\":\"message\",\"timestamp\":\"2026-03-{day:02}T12:00:00Z\",\"message\":{{\
         \"role\":\"assistant\",\"provider\":\"p\",\"model\":\"m\",\
         \"usage\":{{\"cost\":{{\"total\":{cost}}}}}}}}}\n"
    )
}

struct Fixture {
    root: TempDir,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("workspace")).unwrap();
        fs::create_dir_all(root.path().join("sessions/this")).unwrap();
        Self { root }
    }

    fn path(&self, relative: &str) -> PathBuf {
        self.root.path().canonicalize().unwrap().join(relative)
    }

    fn target(&self) -> Target {
        Target {
            workspace: self.path("workspace"),
            sessions_root: self.path("sessions"),
            directory: self.path("sessions/this"),
            store_directory: self.path("store"),
            records_root: self.path("records"),
        }
    }

    fn session(&self, name: &str) -> PathBuf {
        self.path("sessions/this").join(name)
    }

    fn write(&self, name: &str, text: &str, age_days: u64) -> PathBuf {
        let path = self.session(name);
        fs::write(&path, text).unwrap();
        set_age(&path, age_days);
        path
    }

    fn append(&self, name: &str, text: &str) {
        let mut file = OpenOptions::new()
            .append(true)
            .open(self.session(name))
            .unwrap();
        file.write_all(text.as_bytes()).unwrap();
    }

    fn run(&self) -> Progress {
        pass::run(&self.target(), &|_| None, &mut || false, &mut |_| {})
    }

    fn store(&self) -> Store {
        let target = self.target();
        Store::new(&target.store_directory, &target.workspace)
    }

    fn progress(&self) -> Progress {
        let records = epics::read(&self.path("workspace"), &self.path("records"));
        Progress::of(&self.store().peek(), &records)
    }

    fn task(&self, folder: &str, planner: &str) {
        let task = self.path("workspace/epics").join(folder);
        fs::create_dir_all(&task).unwrap();
        let record = serde_json::json!({"plannerSessionPath": planner});
        fs::write(task.join("kanban.json"), record.to_string()).unwrap();
    }

    fn session_record(&self, file: &str, header_id: &str, generation: u64, epic: &str) {
        let directory = self.path("records");
        fs::create_dir_all(&directory).unwrap();
        let record = serde_json::json!({
            "schemaVersion": 2,
            "identity": {
                "transcript": self.session(file),
                "workspace": self.path("workspace"),
                "headerId": header_id,
                "inode": generation,
            },
            "generation": generation,
            "epicId": epic,
        });
        let name = format!("{file}-{generation}.json");
        fs::write(directory.join(name), record.to_string()).unwrap();
    }

    fn record(&self, name: &str) -> SessionCost {
        self.store().peek().files[name].clone()
    }
}

fn set_age(path: &Path, days: u64) {
    let when = SystemTime::now() - Duration::from_secs(days * 86_400 + 60);
    let file = OpenOptions::new().write(true).open(path).unwrap();
    file.set_modified(when).unwrap();
}

fn set_mode(path: &Path, mode: u32) {
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

fn total(progress: &Progress) -> f64 {
    progress
        .rows
        .iter()
        .filter_map(|row| row.known_cost_usd)
        .sum()
}

fn read_once(fixture: &Fixture, name: &str, previous: Option<&SessionCost>) -> (SessionCost, u64) {
    let target = fixture.target();
    let path = fixture.session(name);
    let listed = Listed {
        name: name.to_owned(),
        size: fs::metadata(&path).unwrap().len(),
        modified_ns: 1,
        path,
    };
    let mut reader = Reader {
        workspace: &target.workspace,
        sessions_root: &target.sessions_root,
        role: &|_| None,
        bytes_read: 0,
    };
    match reader.read(&listed, previous, &mut || false).unwrap() {
        Outcome::Updated(record) => (*record, reader.bytes_read),
        outcome @ (Outcome::Nothing | Outcome::Stopped) => {
            panic!("expected a record, got {outcome:?}")
        }
    }
}

#[test]
fn an_unchanged_file_is_not_opened_again() {
    let fixture = Fixture::new();
    let path = fixture.write("a.jsonl", &(header("a") + &reply(1, 1.0)), 2);
    assert_eq!(total(&fixture.run()), 1.0);
    set_mode(&path, 0o000);
    let second = fixture.run();
    set_mode(&path, 0o600);
    assert_eq!((total(&second), second.failed_files), (1.0, 0));
}

#[test]
fn reading_on_from_any_cut_equals_reading_the_whole_file() {
    let fixture = Fixture::new();
    let text = header("a") + &reply(1, 1.0) + &reply(2, 2.0) + "\n" + &reply(2, 4.0);
    fixture.write("a.jsonl", &text, 1);
    let whole = read_once(&fixture, "a.jsonl", None).0;
    for cut in header("a").len()..=text.len() {
        let written = text.get(..cut).unwrap();
        fixture.write("a.jsonl", written, 1);
        let part = read_once(&fixture, "a.jsonl", None).0;
        let complete = written.rfind('\n').unwrap() + 1;
        assert_eq!(part.consumed, complete as u64);
        fixture.write("a.jsonl", &text, 1);
        assert_eq!(
            read_once(&fixture, "a.jsonl", Some(&part)).0,
            whole,
            "{cut}"
        );
    }
}

#[test]
fn a_grown_file_is_read_from_where_it_stopped() {
    let fixture = Fixture::new();
    let earlier: String = (0..200).map(|_| reply(1, 0.5)).collect();
    fixture.write("a.jsonl", &(header("a") + &earlier), 1);
    let (first, everything) = read_once(&fixture, "a.jsonl", None);
    let added = reply(2, 1.0);
    fixture.append("a.jsonl", &added);
    let (second, grown) = read_once(&fixture, "a.jsonl", Some(&first));
    let overhead = header("a").len() + 2 * 4096;
    assert!(grown <= (overhead + added.len()) as u64, "{grown}");
    assert!(everything > 2 * grown);
    assert_eq!(second.consumed, first.consumed + added.len() as u64);
}

#[test]
fn a_rewritten_or_shrunk_file_replaces_its_record() {
    let fixture = Fixture::new();
    fixture.write(
        "a.jsonl",
        &(header("a") + &reply(1, 1.0) + &reply(1, 2.0)),
        3,
    );
    assert_eq!(total(&fixture.run()), 3.0);
    let rewritten = header("a") + &reply(1, 5.0) + &reply(1, 2.0) + &reply(1, 1.0);
    fixture.write("a.jsonl", &rewritten, 2);
    assert_eq!(total(&fixture.run()), 8.0);
    fixture.write("a.jsonl", &(header("a") + &reply(1, 7.0)), 1);
    assert_eq!(total(&fixture.run()), 7.0);
}

#[test]
fn a_deleted_file_keeps_its_cost() {
    let fixture = Fixture::new();
    let path = fixture.write("a.jsonl", &(header("a") + &reply(1, 1.0)), 1);
    fixture.run();
    fs::remove_file(path).unwrap();
    assert_eq!(total(&fixture.run()), 1.0);
}

#[test]
fn a_file_deleted_after_listing_is_not_reported_as_unreadable() {
    let fixture = Fixture::new();
    let target = fixture.target();
    let mut reader = Reader {
        workspace: &target.workspace,
        sessions_root: &target.sessions_root,
        role: &|_| None,
        bytes_read: 0,
    };
    let gone = Listed {
        name: "gone.jsonl".into(),
        path: fixture.session("gone.jsonl"),
        size: 1,
        modified_ns: 1,
    };
    let outcome = reader.read(&gone, None, &mut || false).unwrap();
    assert!(matches!(outcome, Outcome::Nothing), "{outcome:?}");
}

#[test]
fn an_unreadable_or_malformed_file_keeps_its_record_and_blocks_nothing() {
    let fixture = Fixture::new();
    fixture.write("bad.jsonl", &(header("b") + &reply(1, 1.0)), 2);
    fixture.run();
    fixture.append("bad.jsonl", "not json\n");
    fixture.write("good.jsonl", &(header("g") + &reply(1, 2.0)), 3);
    let locked = fixture.write("locked.jsonl", &(header("l") + &reply(1, 4.0)), 1);
    set_mode(&locked, 0o000);
    let progress = fixture.run();
    assert_eq!((total(&progress), progress.failed_files), (3.0, 2));
    assert_eq!(progress.complete_from, None);
    set_mode(&locked, 0o600);
    let retried = fixture.run();
    assert_eq!((total(&retried), retried.failed_files), (7.0, 1));
}

#[test]
fn an_interrupted_fill_continues_and_names_the_date_it_is_complete_from() {
    let fixture = Fixture::new();
    fixture.write("new.jsonl", &(header("n") + &reply(1, 1.0)), 1);
    fixture.write("old.jsonl", &(header("o") + &reply(1, 2.0)), 40);
    let mut checks = 0;
    let stopped = pass::run(
        &fixture.target(),
        &|_| None,
        &mut || {
            checks += 1;
            checks > 1
        },
        &mut |_| {},
    );
    assert_eq!(total(&stopped), 1.0);
    let old_day = chrono::Local::now().date_naive() - chrono::Days::new(40);
    let from = stopped.complete_from.unwrap();
    let parsed: chrono::NaiveDate = from.parse().unwrap();
    assert!((parsed - old_day).num_days().abs() <= 1, "{from} {old_day}");
    assert_eq!(fixture.store().peek().complete_from(), Some(from));
    let finished = fixture.run();
    assert_eq!((total(&finished), finished.complete_from), (3.0, None));
}

#[test]
fn a_damaged_or_unknown_cache_is_set_aside() {
    let fixture = Fixture::new();
    fixture.write("a.jsonl", &(header("a") + &reply(1, 1.0)), 1);
    fixture.run();
    let cache = fs::read_dir(fixture.path("store"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|ext| ext == "json"))
        .unwrap();
    let damaged = br#"{"version":9,"files":{}}"#;
    fs::write(&cache, damaged).unwrap();
    assert_eq!(total(&fixture.run()), 1.0);
    let aside = fs::read_dir(fixture.path("store"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.to_string_lossy().contains("set-aside"))
        .unwrap();
    assert_eq!(fs::read(aside).unwrap(), damaged);
}

#[test]
fn a_second_process_shows_saved_data_without_writing() {
    let fixture = Fixture::new();
    fixture.write("a.jsonl", &(header("a") + &reply(1, 1.0)), 2);
    fixture.run();
    let _held = fixture.store().lease().unwrap().unwrap();
    fixture.write("b.jsonl", &(header("b") + &reply(1, 2.0)), 1);
    assert_eq!(total(&fixture.run()), 1.0);
    assert_eq!(fixture.store().peek().files.len(), 1);
}

#[test]
fn a_reopened_task_counts_later_replies_as_follow_up_and_waits_for_a_readable_record() {
    let fixture = Fixture::new();
    let task = fixture.path("workspace/epics/E0001-epic/T0001-thing");
    fs::create_dir_all(&task).unwrap();
    fs::write(task.join("kanban.json"), "{").unwrap();
    fixture.write(WORKER, &(header("w") + &reply(1, 1.0) + &reply(3, 2.0)), 1);
    let waiting = fixture.run();
    assert_eq!((waiting.rows.len(), waiting.failed_files), (0, 1));
    fs::write(
        task.join("kanban.json"),
        r#"{"transitions":[
            {"at":"2026-03-02T00:00:00Z","fromLane":"Done","toLane":"Coding"}]}"#,
    )
    .unwrap();
    let kinds: Vec<_> = fixture.run().rows.iter().map(|row| row.kind).collect();
    assert_eq!(kinds, [CostType::Implementation, CostType::FollowUp]);
}

#[test]
fn a_saved_role_is_not_forgotten() {
    use pivan_domain::pi_history::PiSessionDisplayType as Role;
    let fixture = Fixture::new();
    fixture.write("a.jsonl", &(header("a") + &reply(1, 1.0)), 2);
    let kind = |role: Option<Role>| {
        pass::run(&fixture.target(), &|_| role, &mut || false, &mut |_| {}).rows[0].kind
    };
    assert_eq!(kind(Some(Role::Epic)), CostType::EpicAssistant);
    fixture.append("a.jsonl", &reply(1, 1.0));
    assert_eq!(kind(None), CostType::EpicAssistant);
    assert_eq!(fixture.record("a.jsonl").role, Some(Role::Epic));
}

#[test]
fn a_request_returns_saved_data_at_once_and_publishes_the_finished_update() {
    let fixture = Fixture::new();
    fixture.write("a.jsonl", &(header("a") + &reply(1, 1.0)), 1);
    let (send, receive) = mpsc::channel::<Snapshot>();
    let cost = DailyCost::default();
    let first = cost
        .request(
            fixture.target(),
            Box::new(move |snapshot| send.send(snapshot.clone()).unwrap()),
            Box::new(|| true),
        )
        .unwrap();
    assert!(first.updating && first.days.is_empty());
    let finished = receive.iter().find(|snapshot| !snapshot.updating).unwrap();
    assert!(finished.revision > first.revision);
    assert_eq!(finished.days.len(), 1);
}

fn cache_path(fixture: &Fixture) -> PathBuf {
    fs::read_dir(fixture.path("store"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|ext| ext == "lock"))
        .unwrap()
        .with_extension("json")
}

fn version_1_record(id: &str, usd: f64) -> String {
    format!(
        "\"{id}.jsonl\":{{\"headerId\":\"{id}\",\"size\":1,\"modifiedNs\":1,\"consumed\":0,\
         \"fingerprint\":\"\",\"role\":\"epic\",\"state\":{{\"modelReply\":true}},\
         \"days\":{{\"2026-03-01\":{{\"usd\":{usd}}}}}}}"
    )
}

fn models(progress: &Progress) -> Vec<(Option<&str>, f64)> {
    progress
        .rows
        .iter()
        .map(|row| (row.model.as_deref(), row.known_cost_usd.unwrap_or_default()))
        .collect()
}

#[test]
fn a_version_1_file_is_kept_converted_and_read_again_across_a_quit() {
    let fixture = Fixture::new();
    fixture.write("new.jsonl", &(header("new") + &reply(1, 1.0)), 1);
    fixture.write("old.jsonl", &(header("old") + &reply(1, 2.0)), 40);
    let saved = format!(
        "{{\"version\":1,\"files\":{{{},{},{}}}}}",
        version_1_record("new", 1.0),
        version_1_record("old", 2.0),
        version_1_record("gone", 4.0),
    );
    let store = fixture.store();
    fixture.run();
    let path = cache_path(&fixture);
    fs::write(&path, &saved).unwrap();
    assert_eq!(models(&fixture.progress()), [(None, 7.0)]);

    let mut checks = 0;
    let stopped = pass::run(
        &fixture.target(),
        &|_| None,
        &mut || {
            checks += 1;
            checks > 1
        },
        &mut |_| {},
    );
    assert_eq!(models(&stopped), [(None, 6.0), (Some("p/m"), 1.0)]);
    assert!(stopped.reading_models);
    assert_eq!(stopped.complete_from, None);
    assert!(store.peek().models_pending);

    let finished = fixture.run();
    assert_eq!(models(&finished), [(None, 4.0), (Some("p/m"), 3.0)]);
    assert!(!finished.reading_models);
    assert!(finished
        .rows
        .iter()
        .all(|row| row.kind == CostType::EpicAssistant));
    assert_eq!(
        fs::read_to_string(path.with_extension("version-1")).unwrap(),
        saved
    );
    assert_eq!(total(&fixture.run()), 7.0);
}

#[test]
fn a_failed_re_read_keeps_the_old_figures() {
    let fixture = Fixture::new();
    fixture.write("bad.jsonl", &(header("bad") + "not json\n"), 1);
    fixture.run();
    let saved = format!(
        "{{\"version\":1,\"files\":{{{}}}}}",
        version_1_record("bad", 5.0)
    );
    fs::write(cache_path(&fixture), saved).unwrap();
    let progress = fixture.run();
    assert_eq!(models(&progress), [(None, 5.0)]);
    assert_eq!((progress.failed_files, progress.reading_models), (1, false));
}

fn by_epic(progress: &Progress) -> Vec<(Option<&str>, f64)> {
    let mut sums = BTreeMap::<Option<&str>, f64>::new();
    for row in &progress.rows {
        *sums.entry(row.epic_id.as_deref()).or_default() += row.known_cost_usd.unwrap_or_default();
    }
    sums.into_iter().collect()
}

#[test]
fn epics_come_from_the_task_that_names_a_planner_then_from_its_saved_record() {
    let fixture = Fixture::new();
    let published = "guided-create-origin-published.jsonl";
    let preset = "guided-create-origin-preset.jsonl";
    for (name, id, usd) in [
        (published, "published", 1.0),
        (preset, "preset", 2.0),
        ("assistant.jsonl", "assistant", 4.0),
        ("replaced.jsonl", "new-header", 8.0),
    ] {
        fixture.write(name, &(header(id) + &reply(1, usd)), 1);
    }
    let elsewhere = format!("/another/Mac/sessions/{published}");
    fixture.task("E0002-later/T0002-thing", &elsewhere);
    fixture.task("E0001-broken/T0001-thing", "");
    fs::write(
        fixture.path("workspace/epics/E0001-broken/T0001-thing/kanban.json"),
        "{",
    )
    .unwrap();
    fixture.session_record(published, "published", 1, "E0009");
    fixture.session_record(preset, "preset", 1, "E0003");
    fixture.session_record("assistant.jsonl", "assistant", 2, "E0005");
    fixture.session_record("assistant.jsonl", "assistant", 1, "E0004");
    fixture.session_record("replaced.jsonl", "old-header", 1, "E0006");
    fs::write(fixture.path("records/damaged.json"), "{").unwrap();
    let expected = [
        (None, 8.0),
        (Some("E0002"), 1.0),
        (Some("E0003"), 2.0),
        (Some("E0005"), 4.0),
    ];
    let read = fixture.run();
    assert_eq!((by_epic(&read), read.failed_files), (expected.to_vec(), 0));

    for name in [published, preset, "assistant.jsonl", "replaced.jsonl"] {
        fs::remove_file(fixture.session(name)).unwrap();
    }
    assert_eq!(by_epic(&fixture.run()), expected);
    let _held = fixture.store().lease().unwrap().unwrap();
    assert_eq!(by_epic(&fixture.run()), expected);
}

#[test]
fn the_first_answer_already_has_epics() {
    let fixture = Fixture::new();
    fixture.write("a.jsonl", &(header("a") + &reply(1, 1.0)), 1);
    fixture.run();
    fixture.session_record("a.jsonl", "a", 1, "E0005");
    let first = DailyCost::default()
        .request(fixture.target(), Box::new(|_| {}), Box::new(|| true))
        .unwrap();
    let epics: Vec<_> = first
        .days
        .iter()
        .map(|row| row.epic_id.as_deref())
        .collect();
    assert_eq!(epics, [Some("E0005")]);
}
