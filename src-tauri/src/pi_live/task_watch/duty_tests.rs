use super::*;
use crate::pi_rpc_ops::{live_process::register_session_handle, RpcGlobalState};
use crate::test_support::{env_guard, task_world::TaskWorld, IsolatedWorkspaceRootGuard};
use pivan_domain::duty::runs::FailedRun;
use pivan_domain::pi_live::task_watch::coordinator_notice::GrantEnd;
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
        duty::set_switch(&name, EPIC, true).unwrap();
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
        let since = duty::on_since(&self.name, EPIC).unwrap();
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
            false,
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
            false,
        )
    }

    fn duty(&mut self) {
        assert!(matches!(self.evaluate(), Reconsidered::Requested));
        let lease = self.slots.admit(&self.name, EPIC).unwrap();
        self.session("duty", false);
        let since = duty::on_since(&self.name, EPIC).unwrap();
        let items = work::open_items(&self.workspace, EPIC, since);
        attach(&mut self.handles(), "duty", lease, items, Vec::new());
    }

    fn coordinator(&mut self) {
        self.session("coordinator", false);
        let control = super::super::coordinator::Control::new(
            self.app.handle().clone(),
            "coordinator".into(),
        );
        self.on("coordinator", |handle| {
            handle.task_watch.coordinator = Some(control);
        });
    }

    fn enable_coordinator(&self) {
        use super::super::coordinator::view_or_set;
        let view = view_or_set("coordinator", None, &self.state)
            .unwrap()
            .unwrap();
        let change = serde_json::from_value(
            json!({"enabled":true,"revision":serde_json::to_value(view).unwrap()["revision"]}),
        )
        .unwrap();
        view_or_set("coordinator", Some(change), &self.state).unwrap();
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
    assert!(matches!(world.evaluate(), Reconsidered::Starting));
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
    world.on("duty", |handle| handle.task_watch.leaving());
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
}

#[test]
fn only_a_coordinator_with_its_mode_on_takes_a_task_away() {
    let _env = env_guard();
    let mut world = World::new();
    world.coordinator();
    world.watch("coordinator");
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
    world.enable_coordinator();
    assert!(matches!(world.evaluate(), Reconsidered::Nothing));
    world.on("coordinator", |handle| {
        handle.task_watch.clear_operator_grant();
    });
    world.duty();
    world.check("review").unwrap();
    world.enable_coordinator();
    assert!(world.check("review").unwrap_err().contains("coordinator"));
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
    duty::set_switch(&world.name, EPIC, false).unwrap();
    assert!(authority(&world).is_none());
    assert!(world.check("review").is_err());
    duty::set_switch(&world.name, EPIC, true).unwrap();
    assert!(authority(&world).is_some());
    world.status("🟡 In progress");
    world.check("start").unwrap();
    assert!(world.check("review").is_err());
    world.on("duty", |handle| {
        handle.task_watch.revoke_operator(GrantEnd::Stop);
    });
    assert!(authority(&world).is_none());
    assert!(world.check("start").is_err());
    assert!(world.leave(&[]).unwrap_err().contains("operator"));
    duty::set_switch(&world.name, EPIC, false).unwrap();
    duty::set_switch(&world.name, EPIC, true).unwrap();
    assert!(authority(&world).is_none());
}

#[test]
fn closes_only_its_helpers_and_the_idle_original_worker_of_an_item() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.session("worker", true);
    world.session("reviewer", true);
    world.on("reviewer", |handle| handle.task_watch.reviewer = true);
    assert!(world.close("review").unwrap_err().contains("closes only"));
    record_started(&mut world.handles(), "duty", "reviewer");
    world.on("worker", |handle| handle.notification.question = true);
    assert!(world
        .close("implementation")
        .unwrap_err()
        .contains("pending question"));
    world.on("worker", |handle| handle.notification.question = false);
    world.close("implementation").unwrap();
    world.close("review").unwrap();
    world.status("🟡 In progress");
    world.on("worker", |handle| handle.task_watch.pending_close = None);
    assert!(world
        .close("implementation")
        .unwrap_err()
        .contains("closes only"));
}

#[test]
fn closes_itself_only_when_nothing_is_left_and_no_helper_is_open() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    assert!(world.leave(&[]).unwrap_err().contains("T0001-one"));
    world.leave(&["T0001-one"]).unwrap();
    world.session("reviewer", true);
    world.on("reviewer", |handle| handle.task_watch.reviewer = true);
    record_started(&mut world.handles(), "duty", "reviewer");
    assert!(world
        .leave(&["T0001-one"])
        .unwrap_err()
        .contains("reviewer"));
    drop(world.handles().remove("reviewer"));
    duty::set_switch(&world.name, EPIC, false).unwrap();
    world.leave(&[]).unwrap();
    drop(world.handles().remove("duty"));
    assert!(world.slots.request(&world.name, EPIC, false));
}

#[test]
fn a_task_finished_while_the_app_was_closed_is_requested_at_start() {
    let _env = env_guard();
    let world = World::new();
    super::handle_trigger(world.app.handle(), &world.state.0, Trigger::AllEpics);
    assert_eq!(
        duty::slots().requested(&world.name),
        [(EPIC.to_owned(), false)]
    );
    duty::set_switch(&world.name, EPIC, false).unwrap();
    assert!(duty::slots().requested(&world.name).is_empty());
}

#[test]
fn lists_open_items_with_their_sessions() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.session("worker", true);
    let store = world.store();
    let listed = list(&mut world.handles(), "duty", &store, Ok(Vec::new())).unwrap();
    assert_eq!(listed["epic"], EPIC);
    assert_eq!(listed["on"], true);
    assert_eq!(listed["items"][0]["task"], TASK);
    assert_eq!(listed["items"][0]["reviewDecided"], false);
    assert_eq!(
        listed["items"][0]["sessions"],
        json!([{"sessionId":"worker","role":"implementation"}])
    );
    assert!(list(&mut world.handles(), "worker", &store, Ok(Vec::new())).is_err());
}

#[test]
fn messages_only_sessions_it_started_and_rechecks_a_start_at_spawn() {
    let _env = env_guard();
    let mut world = World::new();
    world.duty();
    world.session("reviewer", true);
    world.on("reviewer", |handle| handle.task_watch.reviewer = true);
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
    duty::set_switch(&world.name, EPIC, false).unwrap();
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
    duty::set_switch(&world.name, EPIC, false).unwrap();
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
        handle.task_watch.clear_operator_grant();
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
fn unreadable_run_facts_surface_on_start_now_and_retry_at_the_next_check() {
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
    let start_now = reconsider(world.app.handle(), &world.state.0, &world.name, EPIC, true);

    fs::remove_file(broken).unwrap();
    if let Some(retry) = observe() {
        handle(retry);
    }
    let requested = duty::slots().requested(&world.name);
    let repeated = observe().is_some();
    duty::set_switch(&world.name, EPIC, false).unwrap();
    assert_eq!(
        (
            start_now
                .as_ref()
                .is_err_and(|error| error.contains("broken catalog fixture")),
            requested,
            repeated
        ),
        (true, vec![(EPIC.to_owned(), false)], false),
        "Start now returned {start_now:?}"
    );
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
    assert_eq!(
        duty::slots().requested(&world.name),
        [(EPIC.to_owned(), false)]
    );
    duty::set_switch(&world.name, EPIC, false).unwrap();
}
