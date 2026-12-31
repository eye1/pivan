use super::*;
use crate::pi_rpc_ops::{live_process::register_session_handle, RpcGlobalState};
use crate::test_support::{env_guard, task_world::TaskWorld, IsolatedWorkspaceRootGuard};
use pivan_domain::duty::runs::FailedRun;
use pivan_domain::pi_history::PiSessionDisplayType;
use std::path::PathBuf;
use std::{
    fs,
    process::{Child, Command, Stdio},
    sync::Arc,
};
use tauri::test::{mock_builder, mock_context, noop_assets};

#[path = "duty_autostart_tests.rs"]
mod autostart;

const EPIC: &str = "E0001";

const TASK: &str = "epics/E0001-demo/T0001-one";

struct World {
    _root: tempfile::TempDir,
    _isolated: IsolatedWorkspaceRootGuard,
    workspace: PathBuf,
    name: String,
    state: RpcGlobalState,
    slots: Arc<duty::Slots>,
    app: tauri::App<tauri::test::MockRuntime>,
    children: Vec<Child>,
}

impl World {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        fs::write(workspace.join("README.md"), "Fixture").unwrap();
        fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        TaskWorld::new(&workspace).task("E0001-demo", "T0001-one", "✅ Done");
        let isolated = IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
        let name = workspace.to_str().unwrap().to_owned();
        duty::cutoff(&name);
        let world = Self {
            _root: root,
            _isolated: isolated,
            workspace,
            name,
            state: RpcGlobalState::new(),
            slots: Default::default(),
            app: mock_builder().build(mock_context(noop_assets())).unwrap(),
            children: Vec::new(),
        };
        world.status("✅ Done");
        world
    }

    fn status(&self, status: &str) {
        self.status_at(status, chrono::Utc::now().timestamp_millis() + 5000);
    }

    fn status_at(&self, status: &str, at: i64) {
        let closed = chrono::DateTime::from_timestamp_millis(at).unwrap();
        fs::write(
            self.workspace.join(TASK).join("checklist.md"),
            format!(
                "## Status: {status}\n**Closed at:** {}\n",
                closed.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
            ),
        )
        .unwrap();
    }

    fn store(&self) -> PathBuf {
        self.workspace.join("store.json")
    }

    fn session(&mut self, sid: &str, task: bool) {
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        register_session_handle(
            sid,
            &self.state.0,
            child.stdin.take().unwrap(),
            child.id(),
            None,
        )
        .unwrap();
        self.children.push(child);
        let binding = Binding {
            workspace: self.name.clone(),
            transcript: format!("/{sid}.jsonl"),
            store: self.store(),
        };
        let path = self.workspace.join(TASK);
        self.on(sid, |handle| {
            handle.task_watch.binding = Some(binding);
            if task {
                handle.task_path = Some(path.to_str().unwrap().into());
            }
        });
    }

    fn on<T>(&self, sid: &str, effect: impl FnOnce(&mut PiRpcSessionHandle) -> T) -> T {
        effect(self.state.0.lock().unwrap().get_mut(sid).unwrap())
    }

    fn handles(&self) -> std::sync::MutexGuard<'_, Handles> {
        self.state.0.lock().unwrap()
    }

    fn evaluate(&self) -> Reconsidered {
        let since = duty::cutoff(&self.name);
        let items = work::open_items(&self.workspace, EPIC, since);
        evaluate(
            &mut self.handles(),
            &self.slots,
            &self.store(),
            &self.name,
            EPIC,
            Work {
                items,
                runs: Vec::new(),
            },
        )
    }

    fn evaluate_runs(&self, runs: Vec<RunItem>) -> Reconsidered {
        evaluate(
            &mut self.handles(),
            &self.slots,
            &self.store(),
            &self.name,
            EPIC,
            Work {
                items: Vec::new(),
                runs,
            },
        )
    }

    fn duty(&mut self) {
        assert!(matches!(self.evaluate(), Reconsidered::Requested));
        let lease = self.slots.admit(&self.name, EPIC).unwrap();
        self.session("duty", false);
        self.put_on_duty("duty", lease);
    }

    fn put_on_duty(&self, sid: &str, lease: duty::Lease) {
        self.on(sid, |handle| {
            super::super::tests::assist(handle, sid);
            handle.task_watch.display_type = Some(PiSessionDisplayType::Duty);
        });
        let since = duty::cutoff(&self.name);
        let fresh = Work {
            items: work::open_items(&self.workspace, EPIC, since),
            runs: Vec::new(),
        };
        attach(&mut self.handles(), sid, lease, Some(fresh));
    }

    fn watches(&self, sid: &str, task: &str) -> bool {
        store::read(&self.store(), &self.name, |watches| {
            watches.contains(task, &format!("/{sid}.jsonl"))
        })
        .unwrap()
    }

    fn coordinator(&mut self) {
        self.session("coordinator", false);
    }

    fn enable_coordinator(&self) {
        self.on("coordinator", |handle| {
            super::super::tests::assist(handle, "coordinator");
        });
    }

    fn watch(&self, sid: &str) {
        store::update(&self.store(), &self.name, |watches| {
            watches.subscribe(TASK, &format!("/{sid}.jsonl"))
        })
        .unwrap();
    }
}

impl Drop for World {
    fn drop(&mut self) {
        self.handles().clear();
        for child in &mut self.children {
            assert!(child.wait().unwrap().success());
        }
    }
}

fn notices(world: &World) -> usize {
    world.on("duty", |handle| {
        handle
            .task_watch
            .queued
            .iter()
            .filter(|queued| matches!(queued, Queued::Notice(_)))
            .count()
    })
}

#[test]
fn duty_stays_open_between_rounds_and_hears_each_finish_once() {
    let _env = env_guard();
    let mut world = World::new();
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
    let lease = world.slots.admit(&world.name, EPIC).unwrap();
    assert!(world.slots.admit(&world.name, EPIC).is_err());
    assert!(matches!(world.evaluate(), Reconsidered::Nothing));
    drop(lease);
    let first_finish = duty::cutoff(&world.name) + 1000;
    world.status_at("✅ Done", first_finish);
    world.duty();
    let same_session = |notified| match world.evaluate() {
        Reconsidered::Live {
            session_id,
            notified: actual,
        } => {
            assert_eq!(session_id, "duty");
            assert_eq!(actual, notified);
        }
        Reconsidered::Nothing | Reconsidered::Requested => {
            panic!("expected the existing Duty session")
        }
    };
    same_session(false);
    assert_eq!(notices(&world), 0);

    let trace = world.workspace.join(TASK).join("trace.md");
    let decided = "### 2026-12-24 13:15 — Review decided\n\n- Kept.\n";
    fs::write(&trace, decided).unwrap();
    let listed = list(
        &mut world.handles(),
        "duty",
        &world.store(),
        Default::default(),
    )
    .unwrap();
    assert_eq!(listed["items"], json!([]));
    assert_eq!(listed["failedRuns"], json!([]));
    same_session(false);
    assert_eq!(notices(&world), 0);

    TaskWorld::new(&world.workspace).task("E0001-demo", "T0002-two", "✅ Done");
    let closed = chrono::Utc::now() + chrono::Duration::seconds(5);
    fs::write(
        world
            .workspace
            .join("epics/E0001-demo/T0002-two/checklist.md"),
        format!(
            "## Status: ✅ Done\n**Closed at:** {}\n",
            closed.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
        ),
    )
    .unwrap();
    same_session(true);
    same_session(false);
    assert_eq!(notices(&world), 1);

    world.status("🟡 In progress");
    fs::write(
        &trace,
        format!("{decided}\n### 2026-12-24 13:16 — task reopened\n"),
    )
    .unwrap();
    same_session(false);
    world.status_at("✅ Done", first_finish + 1000);
    same_session(true);
    same_session(false);
    assert_eq!(notices(&world), 2);

    drop(world.handles().remove("duty"));
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
}

#[test]
fn only_an_assistant_that_is_not_on_duty_takes_a_task_away() {
    let _env = env_guard();
    for kind in [PiSessionDisplayType::Epic, PiSessionDisplayType::Duty] {
        let mut world = World::new();
        world.coordinator();
        world.watch("coordinator");
        assert!(matches!(world.evaluate(), Reconsidered::Requested));
        world.enable_coordinator();
        world.on("coordinator", |handle| {
            handle.task_watch.display_type = Some(kind);
        });
        assert!(matches!(world.evaluate(), Reconsidered::Nothing));
    }
}

#[test]
fn duty_watches_what_it_is_handed_and_still_lists_it() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    assert!(world.watches("duty", TASK));
    let listed = |world: &World| {
        let store = world.store();
        list(&mut world.handles(), "duty", &store, Default::default()).unwrap()
    };
    assert_eq!(listed(&world)["items"][0]["task"], TASK);

    let unsubscribe = |world: &World| {
        store::update(&world.store(), &world.name, |watches| {
            Ok(watches.unsubscribe(TASK, "/duty.jsonl"))
        })
        .unwrap()
    };
    assert!(unsubscribe(&world));
    listed(&world);
    assert!(world.watches("duty", TASK));
}

#[test]
fn a_resumed_duty_hears_of_open_work_in_a_notice() {
    let _env = env_guard();
    let mut world = World::new();
    let lease = world.slots.resume(&world.name, EPIC).unwrap();
    world.session("duty", false);
    world.on("duty", |handle| {
        super::super::tests::assist(handle, "duty");
        handle.task_watch.display_type = Some(PiSessionDisplayType::Duty);
    });
    attach(&mut world.handles(), "duty", lease, None);
    assert_eq!(notices(&world), 0);
    assert!(!world.watches("duty", TASK));

    assert!(matches!(
        world.evaluate(),
        Reconsidered::Live { notified: true, .. }
    ));
    assert_eq!(notices(&world), 1);
    assert!(world.watches("duty", TASK));
}

#[test]
fn a_task_finished_while_the_app_was_closed_is_requested_at_start() {
    let _env = env_guard();
    let world = World::new();
    let other = "epics/E0002-other/T0001-one";
    TaskWorld::new(&world.workspace).task("E0002-other", "T0001-one", "✅ Done");
    fs::copy(
        world.workspace.join(TASK).join("checklist.md"),
        world.workspace.join(other).join("checklist.md"),
    )
    .unwrap();
    super::handle_trigger(world.app.handle(), &world.state.0, Trigger::AllEpics);
    assert_eq!(duty::slots().requested(&world.name), [EPIC, "E0002"]);
}

#[test]
fn lists_open_items_with_their_sessions() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.session("worker", true);
    let store = world.store();
    let listed = list(&mut world.handles(), "duty", &store, Default::default()).unwrap();
    assert_eq!(listed["epic"], EPIC);
    assert_eq!(listed["items"][0]["task"], TASK);
    assert_eq!(listed["items"][0]["reviewDecided"], false);
    assert_eq!(
        listed["items"][0]["sessions"],
        json!([{"sessionId":"worker","role":"implementation"}])
    );
    assert!(list(&mut world.handles(), "worker", &store, Default::default()).is_err());
}

fn failed_run(run_id: u64) -> FailedRun {
    FailedRun {
        run_id,
        attempt: 1,
        repository: "example/source".into(),
        repository_id: 9,
        branch: "main".into(),
        workflow_id: 42,
        workflow: "CI".into(),
        workflow_path: ".github/workflows/ci.yaml".into(),
        event: "push".into(),
        revision: "a".repeat(40),
        url: format!("https://github.com/example/source/actions/runs/{run_id}"),
        failed_at: (chrono::Utc::now() + chrono::Duration::seconds(5))
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    }
}

fn run_item(run_id: u64, task: Option<String>) -> RunItem {
    RunItem {
        run: failed_run(run_id),
        task,
    }
}

fn install_declined_run_fixture(world: &World) {
    let helper = world.workspace.join(".test-bin/pivan-harness");
    fs::create_dir_all(helper.parent().unwrap()).unwrap();
    fs::write(
        &helper,
        r###"#!/usr/bin/env python3
import json, sys
from pathlib import Path
request = json.load(sys.stdin)
workspace = Path.cwd()
task = workspace / "epics/E0001-demo/T0002-repair"
effects = []
if request["operation"] == "remote-ci.run-facts":
    query = json.loads(request["payload"]["query"])
    owner = {"taskPath": str(task), "open": True} if task.is_dir() else None
    result = {"epics": {epic: {"repositories": ["example/source"]} for epic in query["epics"]},
              "runs": [{**run, "repair": owner, "declined": None if owner else "One-off"}
                       for run in query["runs"]]}
elif request["operation"] == "remote-ci.repair-inspect":
    epics = [{"path": str(workspace / "epics/E0001-demo"), "label": "E0001-demo"}]
    result = {"runId": 100, "attempt": 1, "headSha": "a" * 40, "scope": "protected-run-v2",
              "selection": "complete-run", "epics": epics, "availableEpics": epics,
              "destinationDiagnostics": [],
              "failures": [{"jobId": 7, "name": "tests", "jobUrl": "canonical", "conclusion": "failure"}]}
else:
    assert request["operation"] == "remote-ci.repair-create", request["operation"]
    task.mkdir()
    (task / "checklist.md").write_text("## Status: \U0001F7E1 Not started\n")
    result = {"key": "a" * 64, "taskPath": str(task), "publication": {"state": "published"},
              "start": {"state": "not-requested"}, "nextAction": "Start it"}
    effects = ["exact-task-publication"]
print(json.dumps({"version": 1, "id": request["id"], "operation": request["operation"],
                  "ok": True, "result": result, "effects": effects, "error": None}))
"###,
    )
    .unwrap();
    fs::set_permissions(&helper, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
}

#[test]
fn a_declined_run_is_no_open_work_but_a_requested_repair_takes_it() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    install_declined_run_fixture(&world);
    crate::duty::runs::test_support::remember(&world.name, vec![failed_run(100)]);
    assert!(runs::items(&world.name, EPIC).0.is_empty());
    assert_eq!(
        json!(runs::decisions(&world.name).unwrap()),
        json!([{"repository": "example/source", "runId": 100, "attempt": 1, "reason": "One-off"}]),
    );

    let decide =
        |run_id, action| decide_run(world.app.handle(), &world.state.0, "duty", run_id, action);
    let refused = |run_id, action| decide(run_id, action).unwrap_err();
    assert!(refused(100, RunAction::Decline("Again".into())).contains("not an open duty item"));
    assert!(refused(99, RunAction::Repair).contains("not an open duty item"));

    let receipt = decide(100, RunAction::Repair).unwrap();
    let task = world.workspace.join("epics/E0001-demo/T0002-repair");
    assert_eq!(receipt["task"], task.to_str().unwrap());
    assert!(world.watches("duty", "epics/E0001-demo/T0002-repair"));
    assert_eq!(
        json!(runs::decisions(&world.name).unwrap()),
        json!([{"repository": "example/source", "runId": 100, "attempt": 1, "repairTaskPath": task}]),
    );
}

#[test]
fn a_later_failed_run_notifies_once_and_its_repair_task_may_start() {
    let _env = env_guard();
    let mut world = World::new();
    world.status("🟡 Not started");
    assert!(matches!(
        world.evaluate_runs(vec![run_item(100, None)]),
        Reconsidered::Requested
    ));
    let lease = world.slots.admit(&world.name, EPIC).unwrap();
    world.session("duty", false);
    let first = vec![run_item(100, None)];
    let fresh = Work {
        items: Vec::new(),
        runs: first.clone(),
    };
    attach(&mut world.handles(), "duty", lease, Some(fresh));
    world.evaluate_runs(first.clone());
    assert_eq!(notices(&world), 0);
    assert!(!world.watches("duty", TASK));

    let task = world.workspace.join(TASK).to_str().unwrap().to_owned();
    let second = vec![run_item(100, Some(task)), run_item(101, None)];
    for _ in 0..2 {
        world.evaluate_runs(second.clone());
    }
    assert_eq!(notices(&world), 1);
    assert!(world.watches("duty", TASK));
}

fn install_run_facts_fixture(world: &World) {
    let helper = world.workspace.join(".test-bin/pivan-harness");
    fs::create_dir_all(helper.parent().unwrap()).unwrap();
    fs::write(
        &helper,
        r#"#!/usr/bin/env python3
import json, sys
from pathlib import Path
request = json.load(sys.stdin)
query = json.loads(request["payload"]["query"])
catalog = {"error": "broken catalog fixture"} if Path(__file__).with_name("broken-catalog").exists() else {"repositories": ["example/source"]}
result = {"epics": {epic: catalog for epic in query["epics"]},
          "runs": [{**run, "repair": None, "declined": None} for run in query["runs"]]}
print(json.dumps({"version": 1, "id": request["id"], "operation": request["operation"],
                  "ok": True, "result": result, "effects": [], "error": None}))
"#,
    )
    .unwrap();
    fs::set_permissions(&helper, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
}

#[test]
fn unreadable_run_facts_are_reported_and_retried_at_the_next_check() {
    let _env = env_guard();
    let world = World::new();
    world.status("🟡 Not started");
    install_run_facts_fixture(&world);
    let broken = world.workspace.join(".test-bin/broken-catalog");
    fs::write(&broken, "").unwrap();
    let failed = failed_run(100);
    let scope = "workflow:42";
    let outcome = json!({"scope": scope, "name": failed.workflow, "path": failed.workflow_path,
        "state": "failed", "revision": failed.revision, "runId": failed.run_id, "attempt": failed.attempt,
        "updatedAt": failed.failed_at, "url": failed.url});
    let branch = json!({"repository": failed.repository, "branch": "main", "current": false,
        "revision": null, "state": "unavailable", "outcomes": {}, "failures": {}, "history": [], "error": null});
    let mut row = branch.clone();
    row.as_object_mut().unwrap().extend(
        json!({"current": true, "state": "failed", "revision": failed.revision,
        "context": {"workflowId": 42, "event": "push", "ref": "main", "pr": null},
        "outcomes": {scope: outcome}, "failures": {scope: outcome}})
        .as_object()
        .unwrap()
        .clone(),
    );
    let context = json!([42, "push", "main", null]).to_string();
    let raw = json!({"schemaVersion": 2, "workspace": world.name, "checkedAt": failed.failed_at,
        "error": null, "selectionIncomplete": false,
        "summary": {"enrolledRepositories": 1, "activeRepositories": 1, "retained": 0, "notConfigured": 0,
            "branches": 1, "attention": 1, "pending": 0, "unavailable": 0},
        "repositories": [{"repository": failed.repository, "providerId": 9, "error": null,
            "contexts": {context: row}, "branches": {"main": branch},
            "eligibility": {"state": "active", "checkedAt": failed.failed_at, "references": []}}]});
    let observe = || runs::observation_trigger(&world.name, &raw);
    let handle = |trigger| super::handle_trigger(world.app.handle(), &world.state.0, trigger);
    handle(observe().expect("new failed run"));
    assert!(duty::slots().requested(&world.name).is_empty());
    let (_, error) = runs::items(&world.name, EPIC);
    assert!(error.is_some_and(|error| error.contains("broken catalog fixture")));

    fs::remove_file(broken).unwrap();
    if let Some(retry) = observe() {
        handle(retry);
    }
    assert_eq!(duty::slots().requested(&world.name), [EPIC]);
    assert!(observe().is_none());
}

#[test]
fn a_new_failed_run_requests_duty_after_the_operator_closes_it() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.status("🟡 Not started");
    install_run_facts_fixture(&world);
    let first = vec![run_item(100, None)];
    list(&mut world.handles(), "duty", &world.store(), (first, None)).unwrap();
    drop(world.handles().remove("duty"));
    assert!(duty::slots().requested(&world.name).is_empty());

    crate::duty::runs::test_support::remember(&world.name, vec![failed_run(100), failed_run(101)]);
    let new = Trigger::RunsFailed {
        workspace: world.name.clone(),
        runs: [failed_run(101).key()].into(),
    };
    super::handle_trigger(world.app.handle(), &world.state.0, new);
    assert_eq!(duty::slots().requested(&world.name), [EPIC]);
}

const WATCHED: &str = "epics/E0001-demo/T0002-watched";
const CREATED: &str = "epics/E0001-demo/T0003-created";
const UNRELATED: &str = "epics/E0001-demo/T0004-unrelated";
const UNCONFIRMED: &str = "epics/E0001-demo/T0005-unconfirmed";
const TASKS: [&str; 4] = [TASK, WATCHED, CREATED, UNRELATED];
const WORKERS: [&str; 4] = ["current", "watched", "created", "unrelated"];
const ACTIONS: [&str; 4] = ["start", "review", "resume", "approve-chain"];
const NOT_LIVE: &str =
    "No live session for that task and role; task-message never starts or reopens a session";
const NOT_ASSISTANT: &str =
    "Only an epic assistant can message other sessions. No message was sent.";
const OUTSIDE: &str = "Task is outside this coordinator's created or subscribed tasks";
const STALE_CHOICES: &str = "This session's conversation changed; nothing was sent";
const ASSISTANTS: [(PiSessionDisplayType, bool); 3] = [
    (PiSessionDisplayType::Epic, false),
    (PiSessionDisplayType::Duty, false),
    (PiSessionDisplayType::Duty, true),
];

fn case_world() -> World {
    let mut world = World::new();
    world.status("🟡 In progress");
    for task in [WATCHED, CREATED, UNRELATED, UNCONFIRMED] {
        TaskWorld::new(&world.workspace).task(
            "E0001-demo",
            task.rsplit('/').next().unwrap(),
            "🟡 In progress",
        );
    }
    world.coordinator();
    for (sid, task) in WORKERS.into_iter().zip(TASKS) {
        world.worker(sid, task);
    }
    world.worker("unconfirmed", UNCONFIRMED);
    world.on("unconfirmed", |handle| handle.task_watch.binding = None);
    store::update(&world.store(), &world.name, |watches| {
        watches.subscribe(WATCHED, "/coordinator.jsonl")?;
        watches.subscribe(UNCONFIRMED, "/coordinator.jsonl")?;
        let identity = crate::task_successor::directory_identity(&world.workspace.join(CREATED))?;
        watches.bind_creator("/coordinator.jsonl", CREATED, &identity)
    })
    .unwrap();
    world.originate("coordinator");
    world
}

impl World {
    fn worker(&mut self, sid: &str, task: &str) {
        self.session(sid, false);
        let path = self.workspace.join(task);
        self.on(sid, |handle| {
            handle.task_path = Some(path.to_str().unwrap().into())
        });
    }

    fn originate(&self, sid: &str) {
        let runtime = self.workspace.join("runtime");
        fs::create_dir_all(&runtime).unwrap();
        fs::write(
            runtime.join("task-start-protocol.json"),
            br#"{"taskStart":1}"#,
        )
        .unwrap();
        let channel = crate::task_start::Channel::provision(
            &self.workspace.join(format!("start-{sid}")),
            &self.workspace,
            sid,
            None,
            None,
            &runtime,
        )
        .unwrap()
        .unwrap();
        self.on(sid, |handle| {
            handle.start_channel = Some(Arc::new(std::sync::Mutex::new(channel)));
        });
    }

    fn become_assistant(&self, sid: &str, kind: PiSessionDisplayType, on_duty: bool) {
        self.on(sid, |handle| {
            super::super::tests::assist(handle, sid);
            handle.task_watch.display_type = Some(kind);
        });
        if on_duty {
            assert!(self.slots.request(&self.name, EPIC));
            let lease = self.slots.admit(&self.name, EPIC).unwrap();
            self.put_on_duty(sid, lease);
            self.on(sid, |handle| handle.task_watch.display_type = Some(kind));
        }
    }

    fn grant_id(&self, sid: &str) -> String {
        self.on(sid, |handle| {
            handle
                .task_watch
                .assistant()
                .map_or_else(|| "no-grant".into(), |grant| grant.grant_id)
        })
    }

    fn confirm(&self, sid: &str, transcript: &std::path::Path) {
        let emitter = super::super::EventLoopEmitter::new(self.app.handle().clone(), sid.into(), 1);
        self.on(sid, |handle| {
            let id = handle.task_watch.identity_probe.clone().unwrap();
            let mut reply = json!({"type":"response", "command":"get_state", "id":id,
                "success":true, "data":{"sessionFile":transcript}});
            handle.observe_task_watch(&emitter, &mut reply);
        });
    }

    fn binding_of(&self, sid: &str) -> Binding {
        self.on(sid, |handle| handle.task_watch.binding().unwrap().clone())
    }

    fn message(&self, sid: &str, value: serde_json::Value) -> Result<String, String> {
        let message: super::super::channel::Message = serde_json::from_value(value).unwrap();
        let binding = self.binding_of(sid);
        message
            .route(&self.handles(), sid, &binding)
            .map(|route| route.target)
    }

    fn plain(&self, sid: &str, task: &str, role: Option<&str>) -> Result<String, String> {
        self.message(sid, json!({"task":task,"role":role,"text":"Direction"}))
    }

    fn switch_to(&self, sid: &str, task: &str, grant: &str) -> Result<(), String> {
        let message: super::super::channel::Message = serde_json::from_value(json!({
            "task":task, "text":"Direction", "coordinatorGrantId":grant,
            "selection":{"thinkingLevel":"high"}
        }))
        .unwrap();
        let binding = self.binding_of(sid);
        let selection = message.selection.as_ref().unwrap();
        super::super::selection::Attempt::reserve(
            &mut self.handles(),
            sid,
            binding,
            &message,
            selection,
        )
        .map(drop)?;
        for handle in self.handles().values_mut() {
            handle.task_watch.input_hold = super::super::InputHold::None;
        }
        Ok(())
    }

    fn close_on(&self, sid: &str, task: &str, role: Option<&str>) -> Result<(), String> {
        let binding = self.binding_of(sid);
        let role = serde_json::from_value(json!(role)).unwrap();
        super::super::close::prepare(
            &mut self.handles(),
            sid,
            &binding,
            super::super::close::Target::Helper {
                task: Some(task.into()),
                creator_request_id: None,
                role,
            },
        )
        .map(drop)?;
        for handle in self.handles().values_mut() {
            handle.task_watch.pending_close = None;
        }
        Ok(())
    }

    fn watch_of(&self, sid: &str) -> super::super::coordinator::StartWatch {
        let origin = self.on(sid, |handle| handle.start_channel.clone().unwrap());
        super::super::coordinator::StartWatch::for_channel(&self.state, sid, &origin).unwrap()
    }

    fn authorize(&self, sid: &str, action: &str, task: &str) -> Result<(), String> {
        self.grant_for(sid, action, task).map(drop)
    }

    fn grant_for(
        &self,
        sid: &str,
        action: &str,
        task: &str,
    ) -> Result<pivan_domain::task_authority::CoordinatorGrant, String> {
        let request = serde_json::from_value(json!({
            "taskStart":1, "id":"a".repeat(64), "coordinatorGrantId":self.grant_id(sid),
            "target":self.workspace.join(task), "targetIdentity":"unused",
            "action":action, "snapshot":[]
        }))
        .unwrap();
        crate::task_start::CoordinatorAuthority::authorize(&self.watch_of(sid), &request)
    }

    fn assert_every_action_refuses(
        &self,
        sid: &str,
        message: &str,
        close: &str,
        [start, resume]: [&str; 2],
    ) {
        for (worker, task) in WORKERS.into_iter().zip(TASKS) {
            assert_eq!(
                self.plain(sid, task, None).unwrap_err(),
                message,
                "{worker}"
            );
            let grant = self.grant_id(sid);
            assert_eq!(
                self.switch_to(sid, task, &grant).unwrap_err(),
                message,
                "{worker}"
            );
            assert_eq!(
                self.close_on(sid, task, None).unwrap_err(),
                close,
                "{worker}"
            );
            for action in ACTIONS {
                assert_eq!(
                    self.authorize(sid, action, task).unwrap_err(),
                    if action == "resume" { resume } else { start },
                    "{action} {worker}"
                );
            }
        }
    }

    fn assert_assistant_reaches_what_it_watches_or_created(&self, sid: &str) {
        let grant = self.grant_id(sid);
        for (worker, task) in WORKERS.into_iter().zip(TASKS) {
            let in_scope = [WATCHED, CREATED].contains(&task);
            let expected = if in_scope {
                Ok(())
            } else {
                Err(OUTSIDE.to_owned())
            };
            assert_eq!(
                self.plain(sid, task, None),
                expected.clone().map(|()| worker.to_owned()),
                "{worker}"
            );
            assert_eq!(self.switch_to(sid, task, &grant), expected, "{worker}");
            assert_eq!(
                self.switch_to(sid, task, "stale").unwrap_err(),
                STALE_CHOICES
            );
            assert_eq!(self.close_on(sid, task, None), expected, "{worker}");
            let started = if in_scope {
                Ok(())
            } else {
                Err(format!(
                    "Task {task} is outside this coordinator's created or subscribed tasks"
                ))
            };
            for action in ACTIONS {
                assert_eq!(
                    self.authorize(sid, action, task),
                    started,
                    "{action} {worker}"
                );
            }
        }
        assert_eq!(self.plain(sid, UNCONFIRMED, None).unwrap_err(), NOT_LIVE);
        assert_eq!(
            self.close_on(sid, UNCONFIRMED, None).unwrap_err(),
            "No live session for that task and role"
        );
        let watch = self.watch_of(sid);
        let path = self.workspace.join(UNCONFIRMED);
        let owner =
            crate::task_start::CoordinatorAuthority::live_owner(&watch, path.to_str().unwrap());
        assert_eq!(
            owner.map(|owner| owner.session_id).as_deref(),
            Some("unconfirmed")
        );
    }
}

#[test]
fn case_table_assistants() {
    let _env = env_guard();
    for (kind, on_duty) in ASSISTANTS {
        let world = case_world();
        let sid = "coordinator";
        world.assert_every_action_refuses(
            sid,
            NOT_ASSISTANT,
            "Only an epic assistant can close other sessions.",
            [
                "Only an epic assistant can do this without `--operator-message` naming the task.",
                "Only an epic assistant can use `--resume`; otherwise use the task's Resume control.",
            ],
        );
        world.become_assistant(sid, kind, on_duty);
        assert_eq!(
            world.grant_for(sid, "start", WATCHED).unwrap().duty,
            kind == PiSessionDisplayType::Duty
        );
        world.assert_assistant_reaches_what_it_watches_or_created(sid);
    }
}

#[test]
fn case_table_two_live_sessions_on_one_task() {
    let _env = env_guard();
    for (kind, on_duty) in ASSISTANTS {
        let mut world = case_world();
        world.worker("second", WATCHED);
        let sid = "coordinator";
        world.become_assistant(sid, kind, on_duty);
        let unnamed =
            "More than one live session; specify --role planning, implementation, review or friction";
        let named =
            "More than one live session has that role; close the duplicate before messaging";
        let role = Some("implementation");
        assert_eq!(world.plain(sid, WATCHED, None).unwrap_err(), unnamed);
        assert_eq!(world.plain(sid, WATCHED, role).unwrap_err(), named);
        assert_eq!(world.close_on(sid, WATCHED, None).unwrap_err(), unnamed);
        assert_eq!(
            world.close_on(sid, WATCHED, role).unwrap_err(),
            "More than one live session has that role"
        );
    }
}

#[test]
fn every_other_session_type_is_refused() {
    use PiSessionDisplayType::{Creator, Friction, Other, Reviewer, Task};
    let _env = env_guard();
    let world = case_world();
    let sid = "coordinator";
    for kind in [
        None,
        Some(Other),
        Some(Task),
        Some(Creator),
        Some(Reviewer),
        Some(Friction),
    ] {
        world.enable_coordinator();
        world.on(sid, |handle| handle.task_watch.display_type = kind);
        world.assert_every_action_refuses(
            sid,
            NOT_ASSISTANT,
            "Only an epic assistant can close other sessions.",
            [
                "Only an epic assistant can do this without `--operator-message` naming the task.",
                "Only an epic assistant can use `--resume`; otherwise use the task's Resume control.",
            ],
        );
    }
}

#[test]
fn stop_keeps_the_permission_and_a_forked_conversation_gets_its_own() {
    let _env = env_guard();
    for (kind, on_duty) in ASSISTANTS {
        let world = case_world();
        let sid = "coordinator";
        world.become_assistant(sid, kind, on_duty);
        let before = world.grant_id(sid);
        world.on(sid, |handle| handle.send_abort().unwrap());
        assert_eq!(world.grant_id(sid), before);
        assert_eq!(world.plain(sid, WATCHED, None).unwrap(), "watched");
        world.authorize(sid, "resume", WATCHED).unwrap();

        let fork = world.workspace.join("fork.jsonl");
        world.on(sid, |handle| {
            handle
                .send_raw(r#"{"type":"fork","entryId":"e1"}"#)
                .unwrap();
            assert!(handle.task_watch.assistant().is_none(), "not yet confirmed");
            assert!(handle.task_watch.duty.is_none());
            handle.probe_watch_identity().unwrap();
        });
        world.confirm(sid, &fork);
        if kind == PiSessionDisplayType::Duty {
            world.on(sid, |handle| handle.task_watch.display_type = Some(kind));
        }
        let after = world.grant_id(sid);
        assert_ne!(after, before);
        assert_eq!(
            world.switch_to(sid, WATCHED, &before).unwrap_err(),
            STALE_CHOICES
        );
        assert_eq!(world.plain(sid, WATCHED, None).unwrap_err(), OUTSIDE);
        store::update(&world.store(), &world.name, |watches| {
            watches.subscribe(WATCHED, fork.to_str().unwrap())
        })
        .unwrap();
        for action in ACTIONS {
            world.authorize(sid, action, WATCHED).unwrap();
        }
        assert_eq!(world.switch_to(sid, WATCHED, &after), Ok(()));
        assert_eq!(world.close_on(sid, WATCHED, None), Ok(()));
    }
}
