use super::super::permission::{check_spawn, snapshot};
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
        duty::open_workspace(&name).unwrap();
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
        let closed = chrono::Utc::now() + chrono::Duration::seconds(5);
        fs::write(
            self.workspace.join(TASK).join("checklist.md"),
            format!(
                "## Status: {status}\n**Closed at:** {}\n",
                closed.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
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
        let since = duty::on_since(&self.name).unwrap();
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
        let since = duty::on_since(&self.name).unwrap();
        let items = work::open_items(&self.workspace, EPIC, since);
        attach(&mut self.handles(), "duty", lease, items, Vec::new());
    }

    fn switch(&self, on: bool) {
        duty::set_enabled(Some(&self.name), on).unwrap();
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

    fn check(&self, action: &str) -> Result<(), String> {
        snapshot(&self.handles(), "duty")
            .unwrap()
            .check_start(action, self.workspace.join(TASK).to_str().unwrap())
    }

    fn leave(&self, leave: &[&str]) -> Result<(), String> {
        let leave: Vec<_> = leave.iter().map(|task| (*task).to_owned()).collect();
        check_leave(&self.handles(), "duty", &leave, &[])
    }

    fn close(&self, role: &str) -> Result<(), String> {
        let binding = self.on("duty", |handle| {
            handle.task_watch.binding().unwrap().clone()
        });
        let target = serde_json::from_value(json!(role)).unwrap();
        super::super::close::prepare(
            &mut self.handles(),
            "duty",
            &binding,
            super::super::close::Target {
                task: Some(TASK.into()),
                creator_request_id: None,
                role: Some(target),
            },
        )
        .map(drop)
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
fn one_duty_session_per_epic_hears_of_each_new_item_once() {
    let _env = env_guard();
    let mut world = World::new();
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
    let lease = world.slots.admit(&world.name, EPIC).unwrap();
    assert!(world.slots.admit(&world.name, EPIC).is_err());
    assert!(matches!(world.evaluate(), Reconsidered::Nothing));
    drop(lease);
    world.duty();
    for _ in 0..2 {
        assert!(matches!(world.evaluate(), Reconsidered::Live { .. }));
    }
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
    assert!(matches!(
        world.evaluate(),
        Reconsidered::Live { notified: true, .. }
    ));
    assert!(matches!(
        world.evaluate(),
        Reconsidered::Live {
            notified: false,
            ..
        }
    ));
    assert_eq!(notices(&world), 1);
    world.on("duty", |handle| handle.task_watch.leaving(false));
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
}

#[test]
fn only_a_live_epic_assistant_takes_a_task_away() {
    let _env = env_guard();
    let mut world = World::new();
    world.coordinator();
    world.watch("coordinator");
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
    world.enable_coordinator();
    assert!(matches!(world.evaluate(), Reconsidered::Nothing));
    world.on("coordinator", |handle| {
        handle.task_watch.display_type = None;
    });
    world.duty();
    world.check("review").unwrap();
    world.enable_coordinator();
    assert!(world.check("review").unwrap_err().contains("coordinator"));
}

#[test]
fn duty_replaces_the_worker_of_a_task_it_reopened_and_cannot_close_one() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.session("worker", true);
    world.originate("duty");
    let task = world.workspace.join(TASK);
    let replaced = |world: &World| {
        crate::task_start::CoordinatorAuthority::earlier_worker(
            &world.watch_of("duty"),
            task.to_str().unwrap(),
        )
        .map(|earlier| earlier.session_id)
    };
    assert_eq!(replaced(&world), None);
    world.status("🟡 In progress");
    fs::write(
        task.join("kanban.json"),
        br#"{"substate":"Reopened","scheduler":{"runState":"idle"}}"#,
    )
    .unwrap();
    world.check("start").unwrap();
    assert_eq!(replaced(&world).as_deref(), Some("worker"));
    assert_eq!(
        world.close("implementation").unwrap_err(),
        "A duty session closes only its reviewers and creators"
    );
}

#[test]
fn switch_off_and_stop_end_the_permission_and_switching_on_restores_only_an_unstopped_session() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    let authority = |world: &World| world.on("duty", |handle| handle.task_watch.authority());
    assert_eq!(authority(&world).unwrap().session_id, "duty");
    world.check("review").unwrap();
    assert!(world.check("start").is_err());
    assert!(world.check("resume").is_err());
    world.switch(false);
    assert!(authority(&world).is_none());
    assert!(world.check("review").is_err());
    world.switch(true);
    assert!(authority(&world).is_some());
    world.status("🟡 In progress");
    world.check("start").unwrap();
    assert!(world.check("review").is_err());
    world.on("duty", |handle| {
        handle.task_watch.stop_duty();
    });
    assert!(authority(&world).is_none());
    assert!(world.check("start").is_err());
    assert!(world.leave(&[]).unwrap_err().contains("operator"));
    world.switch(false);
    world.switch(true);
    assert!(authority(&world).is_none());
}

#[test]
fn closes_only_the_idle_helpers_it_started() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.session("worker", true);
    world.session("reviewer", true);
    world.on("reviewer", |handle| {
        handle.task_watch.display_type = Some(PiSessionDisplayType::Reviewer)
    });
    assert!(world.close("review").unwrap_err().contains("closes only"));
    record_started(&mut world.handles(), "duty", "reviewer");
    record_started(&mut world.handles(), "duty", "worker");
    assert!(world
        .close("implementation")
        .unwrap_err()
        .contains("closes only"));
    world.on("reviewer", |handle| handle.notification.question = true);
    assert!(world
        .close("review")
        .unwrap_err()
        .contains("pending question"));
    world.on("reviewer", |handle| handle.notification.question = false);
    world.close("review").unwrap();
}

#[test]
fn closes_itself_only_when_nothing_is_left_and_no_helper_is_open() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    assert!(world.leave(&[]).unwrap_err().contains("T0001-one"));
    world.leave(&["T0001-one"]).unwrap();
    world.session("reviewer", true);
    world.on("reviewer", |handle| {
        handle.task_watch.display_type = Some(PiSessionDisplayType::Reviewer)
    });
    record_started(&mut world.handles(), "duty", "reviewer");
    assert!(world
        .leave(&["T0001-one"])
        .unwrap_err()
        .contains("reviewer"));
    drop(world.handles().remove("reviewer"));
    world.switch(false);
    world.leave(&[]).unwrap();
    drop(world.handles().remove("duty"));
    assert!(world.slots.request(&world.name, EPIC));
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
    world.switch(false);
    assert!(duty::slots().requested(&world.name).is_empty());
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
    assert_eq!(listed["on"], true);
    assert_eq!(listed["items"][0]["task"], TASK);
    assert_eq!(listed["items"][0]["reviewDecided"], false);
    assert_eq!(
        listed["items"][0]["sessions"],
        json!([{"sessionId":"worker","role":"implementation"}])
    );
    assert!(list(&mut world.handles(), "worker", &store, Default::default()).is_err());
}

#[test]
fn messages_only_sessions_it_started_and_rechecks_a_start_at_spawn() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.session("reviewer", true);
    world.on("reviewer", |handle| {
        handle.task_watch.display_type = Some(PiSessionDisplayType::Reviewer)
    });
    let route = |world: &World| {
        let message: super::super::channel::Message =
            serde_json::from_value(json!({"task":TASK,"role":"review","text":"Look again"}))
                .unwrap();
        let binding = world.on("duty", |handle| {
            handle.task_watch.binding().unwrap().clone()
        });
        message
            .route(&world.handles(), "duty", &binding)
            .map(|route| route.target)
    };
    assert!(route(&world).is_err());
    record_started(&mut world.handles(), "duty", "reviewer");
    assert_eq!(route(&world).unwrap(), "reviewer");
    let task = world.workspace.join(TASK);
    let spawn = |caller: &str| check_spawn(&world.handles(), caller, task.to_str().unwrap(), true);
    spawn("duty").unwrap();
    world.switch(false);
    assert!(spawn("duty").is_err());
    assert!(route(&world).unwrap_err().contains("Duty is off"));
    spawn("reviewer").unwrap();
}

#[test]
fn closing_itself_asks_again_only_for_work_it_never_heard_of() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    let told = world.on("duty", |handle| {
        handle.task_watch.duty.as_ref().unwrap().told()
    });
    drop(world.handles().remove("duty"));
    let left = |told| Trigger::SessionLeft {
        workspace: world.name.clone(),
        epic: EPIC.into(),
        told,
        told_runs: Default::default(),
    };
    super::handle_trigger(world.app.handle(), &world.state.0, left(told.clone()));
    assert!(duty::slots().requested(&world.name).is_empty());
    let earlier_finish = told.into_iter().map(|(task, at)| (task, at - 1)).collect();
    super::handle_trigger(world.app.handle(), &world.state.0, left(earlier_finish));
    assert_eq!(duty::slots().requested(&world.name).len(), 1);
    world.switch(false);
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

#[test]
fn a_run_is_told_once_holds_the_session_open_and_its_repair_task_may_start() {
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
    attach(
        &mut world.handles(),
        "duty",
        lease,
        Vec::new(),
        first.clone(),
    );
    world.evaluate_runs(first.clone());
    assert_eq!(notices(&world), 0);
    assert!(world.check("start").is_err());

    let task = world.workspace.join(TASK).to_str().unwrap().to_owned();
    let second = vec![run_item(100, Some(task)), run_item(101, None)];
    for _ in 0..2 {
        world.evaluate_runs(second.clone());
    }
    assert_eq!(notices(&world), 1);
    world.check("start").unwrap();
    assert!(world.check("review").is_err());
    world.coordinator();
    world.enable_coordinator();
    world.watch("coordinator");
    assert!(world.check("start").unwrap_err().contains("coordinator"));
    world.on("coordinator", |handle| {
        handle.task_watch.display_type = None;
    });
    world.status("🟡 In progress");
    assert!(world.check("start").is_err());

    let leave = |leave: &[&str]| {
        let leave: Vec<_> = leave.iter().map(|item| (*item).to_owned()).collect();
        check_leave(&world.handles(), "duty", &leave, &second)
    };
    assert!(leave(&["100"]).unwrap_err().contains("run 101"));
    leave(&["100", "101"]).unwrap();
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
        "error": null, "tasks": [], "selectionIncomplete": false,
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
    world.switch(false);
}

#[test]
fn a_run_left_open_does_not_start_another_session_until_a_new_one_fails() {
    let _env = env_guard();
    let world = World::new();
    world.status("🟡 Not started");
    install_run_facts_fixture(&world);
    crate::duty::runs::test_support::remember(&world.name, vec![failed_run(100)]);
    let left = || Trigger::SessionLeft {
        workspace: world.name.clone(),
        epic: EPIC.into(),
        told: Default::default(),
        told_runs: [failed_run(100).key()].into(),
    };
    super::handle_trigger(world.app.handle(), &world.state.0, left());
    assert!(duty::slots().requested(&world.name).is_empty());

    crate::duty::runs::test_support::remember(&world.name, vec![failed_run(100), failed_run(101)]);
    let new = Trigger::RunsFailed {
        workspace: world.name.clone(),
        runs: [failed_run(101).key()].into(),
    };
    super::handle_trigger(world.app.handle(), &world.state.0, new);
    assert_eq!(duty::slots().requested(&world.name), [EPIC]);
    world.switch(false);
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
const DUTY_OFF: &str =
    "Duty is off for this epic or this session was stopped. No message was sent.";
const OUTSIDE: &str = "Task is outside this coordinator's created or subscribed tasks";
const STALE_CHOICES: &str = "This session's conversation changed; nothing was sent";
const DUTY_CLOSES: &str = "A duty session closes only its reviewers and creators";

fn case_world() -> World {
    let mut world = World::new();
    for task in [WATCHED, CREATED, UNRELATED, UNCONFIRMED] {
        TaskWorld::new(&world.workspace).task(
            "E0001-demo",
            task.rsplit('/').next().unwrap(),
            "🟡 In progress",
        );
    }
    world.duty();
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
    for sid in ["coordinator", "duty"] {
        world.originate(sid);
    }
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

    fn grant_id(&self, sid: &str) -> String {
        self.on(sid, |handle| {
            match (&handle.task_watch.duty, handle.task_watch.authority()) {
                (Some(duty), _) => duty.grant.grant_id.clone(),
                (None, Some(grant)) => grant.grant_id,
                (None, None) => "no-grant".into(),
            }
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
            super::super::close::Target {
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
        let request = serde_json::from_value(json!({
            "taskStart":1, "id":"a".repeat(64), "coordinatorGrantId":self.grant_id(sid),
            "target":self.workspace.join(task), "targetIdentity":"unused",
            "action":action, "snapshot":[]
        }))
        .unwrap();
        crate::task_start::CoordinatorAuthority::authorize(&self.watch_of(sid), &request).map(drop)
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
}

#[test]
fn case_table_coordinator() {
    let _env = env_guard();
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
    assert_eq!(
        world
            .message(sid, json!({"task":TASK,"text":" "}))
            .unwrap_err(),
        NOT_ASSISTANT
    );
    world.enable_coordinator();
    let grant = world.grant_id(sid);
    for (worker, task) in WORKERS.into_iter().zip(TASKS) {
        let in_scope = [WATCHED, CREATED].contains(&task);
        let expected = if in_scope {
            Ok(())
        } else {
            Err(OUTSIDE.to_owned())
        };
        assert_eq!(
            world.plain(sid, task, None),
            expected.clone().map(|()| worker.to_owned()),
            "{worker}"
        );
        assert_eq!(world.switch_to(sid, task, &grant), expected, "{worker}");
        assert_eq!(
            world.switch_to(sid, task, "stale").unwrap_err(),
            STALE_CHOICES
        );
        assert_eq!(world.close_on(sid, task, None), expected, "{worker}");
        let started = if in_scope {
            Ok(())
        } else {
            Err(format!(
                "Task {task} is outside this coordinator's created or subscribed tasks"
            ))
        };
        for action in ACTIONS {
            assert_eq!(
                world.authorize(sid, action, task),
                started,
                "{action} {worker}"
            );
        }
    }
    assert_eq!(world.plain(sid, UNCONFIRMED, None).unwrap_err(), NOT_LIVE);
    assert_eq!(
        world.close_on(sid, UNCONFIRMED, None).unwrap_err(),
        "No live session for that task and role"
    );
    let watch = world.watch_of(sid);
    let path = world.workspace.join(UNCONFIRMED);
    let owner = crate::task_start::CoordinatorAuthority::live_owner(&watch, path.to_str().unwrap());
    assert_eq!(
        owner.map(|owner| owner.session_id).as_deref(),
        Some("unconfirmed")
    );
}

#[test]
fn case_table_duty() {
    let _env = env_guard();
    let world = case_world();
    let sid = "duty";
    record_started(&mut world.handles(), sid, "watched");
    let grant = world.grant_id(sid);
    for (worker, task) in WORKERS.into_iter().zip(TASKS) {
        let started = if worker == "watched" {
            Ok(worker.to_owned())
        } else {
            Err(NOT_LIVE.to_owned())
        };
        assert_eq!(world.plain(sid, task, None), started, "{worker}");
        assert_eq!(
            world.switch_to(sid, task, &grant),
            started.map(drop),
            "{worker}"
        );
        assert_eq!(
            world.close_on(sid, task, None).unwrap_err(),
            DUTY_CLOSES,
            "{worker}"
        );
        let refused = "A duty session may only review an open item or start a task it reopened";
        for action in ["resume", "approve-chain"] {
            assert_eq!(world.authorize(sid, action, task).unwrap_err(), refused);
        }
        let review = if task == TASK {
            Ok(())
        } else {
            Err("Only a current duty item can be reviewed".to_owned())
        };
        assert_eq!(world.authorize(sid, "review", task), review, "{worker}");
        assert_eq!(
            world.authorize(sid, "start", task).unwrap_err(),
            "Only a task this duty session reopened can be started"
        );
    }
    assert_eq!(
        world.switch_to(sid, WATCHED, "stale").unwrap_err(),
        STALE_CHOICES
    );
    assert_eq!(world.plain(sid, UNCONFIRMED, None).unwrap_err(), NOT_LIVE);
}

#[test]
fn case_table_duty_off_and_stopped() {
    let _env = env_guard();
    let world = case_world();
    let sid = "duty";
    record_started(&mut world.handles(), sid, "watched");
    let refuses = || {
        world.assert_every_action_refuses(
            sid,
            DUTY_OFF,
            "Duty is off for this epic or this session was stopped. Nothing was closed.",
            ["Duty is off or this session was stopped"; 2],
        );
    };
    world.switch(false);
    refuses();
    world.switch(true);
    world.on(sid, |handle| {
        handle.task_watch.stop_duty();
    });
    refuses();
}

#[test]
fn case_table_two_live_sessions_on_one_task() {
    let _env = env_guard();
    let mut world = case_world();
    world.worker("second", WATCHED);
    world.enable_coordinator();
    let (coordinator, duty) = ("coordinator", "duty");
    let unnamed = "More than one live session; specify --role planning, implementation or review";
    let named = "More than one live session has that role; close the duplicate before messaging";
    let role = Some("implementation");
    assert_eq!(
        world.plain(coordinator, WATCHED, None).unwrap_err(),
        unnamed
    );
    assert_eq!(world.plain(coordinator, WATCHED, role).unwrap_err(), named);
    assert_eq!(
        world.close_on(coordinator, WATCHED, None).unwrap_err(),
        unnamed
    );
    assert_eq!(
        world.close_on(coordinator, WATCHED, role).unwrap_err(),
        "More than one live session has that role"
    );
    assert_eq!(world.close_on(duty, WATCHED, None).unwrap_err(), unnamed);
    assert_eq!(world.close_on(duty, WATCHED, role).unwrap_err(), named);
    assert_eq!(
        world.close_on(duty, UNCONFIRMED, None).unwrap_err(),
        NOT_LIVE
    );
    record_started(&mut world.handles(), duty, "second");
    assert_eq!(world.plain(duty, WATCHED, None).unwrap(), "second");
}

#[test]
fn every_other_session_type_is_refused() {
    use PiSessionDisplayType::{Creator, Duty, Other, Reviewer, Task};
    let _env = env_guard();
    let world = case_world();
    let sid = "coordinator";
    for kind in [
        None,
        Some(Other),
        Some(Task),
        Some(Creator),
        Some(Reviewer),
        Some(Duty),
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
    let world = case_world();
    let sid = "coordinator";
    world.enable_coordinator();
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
        assert!(handle.task_watch.authority().is_none(), "not yet confirmed");
        handle.probe_watch_identity().unwrap();
    });
    world.confirm(sid, &fork);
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

#[test]
fn only_a_duty_session_has_a_header_state_and_it_is_told_when_it_changes() {
    let _env = env_guard();
    let world = case_world();
    let state_of =
        |sid: &str| serde_json::to_value(session_state(sid, &world.state).unwrap()).unwrap();
    let changes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let seen = changes.clone();
    world.on("duty", |handle| {
        handle.task_watch.duty_changed = Some(Box::new(move || {
            seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }));
    });
    world.enable_coordinator();
    assert_eq!(state_of("coordinator"), json!(null));
    assert_eq!(state_of("duty"), json!({"on":true, "stopped":false}));
    world.switch(false);
    assert_eq!(state_of("duty"), json!({"on":false, "stopped":false}));
    world.on("duty", |handle| handle.send_abort().unwrap());
    assert_eq!(state_of("duty"), json!({"on":false, "stopped":true}));
    assert_eq!(changes.load(std::sync::atomic::Ordering::SeqCst), 1);
    world.on("duty", |handle| handle.task_watch.leaving(false));
    assert_eq!(state_of("duty"), json!(null));
    assert_eq!(changes.load(std::sync::atomic::Ordering::SeqCst), 2);
}
