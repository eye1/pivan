use super::super::{
    channel::Route,
    close, creator, creator_ready,
    duty::{attach, evaluate, list, Reconsidered, Work},
    operator,
    permission::Caller,
    route_idle, Binding, PiRpcSessionHandle, Queued,
};
use super::*;
use crate::{
    duty,
    pi_rpc_ops::{
        live_process::register_session_handle, recovery::LiveRecovery, PiRpcShellContextInput,
    },
    task_created::Channel,
    test_support::{env_guard, IsolatedWorkspaceRootGuard},
};
use pivan_application::pi_live::Settlement;
use pivan_domain::{
    pi_history::PiSessionDisplayType,
    pi_live::task_watch::{care::Care, delivery::deliverable, turn::Input, IdleEvent},
};
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::test::{mock_builder, mock_context, noop_assets};

const EPIC: &str = "E0001";
const FIRST: &str = "epics/E0001-demo/T0001-first";
const NEXT: &str = "epics/E0001-demo/T0002-next";

struct World {
    root: tempfile::TempDir,
    _isolated: IsolatedWorkspaceRootGuard,
    workspace: PathBuf,
    name: String,
    handles: Arc<Mutex<Handles>>,
    slots: Arc<duty::Slots>,
    children: Vec<Child>,
}

impl World {
    fn new(duty_on: bool) -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let isolated = IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
        fs::create_dir_all(workspace.join("epics/E0001-demo")).unwrap();
        fs::create_dir_all(store::path().unwrap().parent().unwrap()).unwrap();
        let name = workspace.to_str().unwrap().to_owned();
        duty::open_workspace(&name).unwrap();
        if !duty_on {
            duty::set_enabled(Some(&name), false).unwrap();
        }
        std::thread::sleep(std::time::Duration::from_millis(2));
        Self {
            root,
            _isolated: isolated,
            workspace,
            name,
            handles: Arc::default(),
            slots: Arc::default(),
            children: Vec::new(),
        }
    }

    fn open(&mut self, sid: &str, role: PiSessionDisplayType) -> String {
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        register_session_handle(
            sid,
            &self.handles,
            child.stdin.take().unwrap(),
            child.id(),
            None,
        )
        .unwrap();
        self.children.push(child);
        let channel = (role == PiSessionDisplayType::Creator).then(|| {
            Channel::provision(
                &self.root.path().join("publication"),
                &self.workspace.join("sessions"),
                &self.workspace,
                "guided-create-task-fixture",
                None,
            )
            .unwrap()
            .unwrap()
        });
        let transcript = channel.as_ref().map_or_else(
            || self.workspace.join(format!("{sid}.jsonl")),
            |channel| channel.session_path.clone(),
        );
        let transcript = transcript.to_str().unwrap().to_owned();
        let mut recovery = LiveRecovery::new(
            self.name.clone(),
            1,
            Some(PiRpcShellContextInput {
                epic_id: Some(EPIC.into()),
                ..Default::default()
            }),
        );
        recovery.capture_launch_display(Some(role), None);
        self.on(sid, |handle| {
            handle.recovery = Arc::new(Mutex::new(recovery));
            handle
                .task_watch
                .configure(sid, &self.workspace, &transcript)
                .unwrap();
            handle.task_watch.display_type = Some(role);
            handle.task_created_channel = channel.map(|channel| Arc::new(Mutex::new(channel)));
        });
        transcript
    }

    fn planner(&mut self, assistant: Option<&str>, autostart: bool) -> String {
        let transcript = self.open("planner", PiSessionDisplayType::Creator);
        creator::configure(
            &self.handles.lock().unwrap(),
            &self.workspace,
            "planner",
            assistant,
            autostart,
        )
        .unwrap();
        transcript
    }

    fn on<T>(&self, sid: &str, effect: impl FnOnce(&mut PiRpcSessionHandle) -> T) -> T {
        effect(self.handles.lock().unwrap().get_mut(sid).unwrap())
    }

    fn close_tab(&self, sid: &str) {
        let handle = self.handles.lock().unwrap().remove(sid);
        drop(handle);
    }

    fn settle(&self, reply: &str) {
        let pid = self.on("planner", |handle| {
            let message = json!({"role":"assistant", "content":[{"type":"text", "text":reply}]});
            for value in [
                json!({"type":"agent_start"}),
                json!({"type":"message_end", "message":message}),
            ] {
                handle.task_watch.turn.observe(&value, Input::Direct);
            }
            handle.child_pid
        });
        route_idle(&self.handles, "planner", pid, Settlement::Normal).unwrap();
    }

    fn queued(&self, sid: &str) -> Vec<IdleEvent> {
        self.on(sid, |handle| {
            handle
                .task_watch
                .queued
                .iter()
                .filter_map(|entry| match entry {
                    Queued::Event(event) => Some(event.as_ref().clone()),
                    Queued::Message { .. } | Queued::Notice(_) => None,
                })
                .collect()
        })
    }

    fn notices(&self, sid: &str) -> Vec<String> {
        self.on(sid, |handle| {
            handle
                .task_watch
                .queued
                .iter()
                .filter_map(|entry| match entry {
                    Queued::Notice(text) => Some(text.clone()),
                    Queued::Message { .. } | Queued::Event(_) => None,
                })
                .collect()
        })
    }

    fn inbox(&self, watcher: &str) -> Vec<IdleEvent> {
        store::read(&store::path().unwrap(), &self.name, |w| {
            w.pending(watcher).to_vec()
        })
        .unwrap()
    }

    fn watcher(&self, planner: &str) -> Option<String> {
        store::read(&store::path().unwrap(), &self.name, |w| {
            w.care(planner).map(|(_, watcher)| watcher.to_owned())
        })
        .unwrap()
    }

    fn evaluate(&self) -> Reconsidered {
        evaluate(
            &mut self.handles.lock().unwrap(),
            &self.slots,
            &store::path().unwrap(),
            &self.name,
            EPIC,
            Work {
                items: Vec::new(),
                runs: Vec::new(),
            },
        )
    }

    fn duty(&mut self, sid: &str) -> String {
        assert!(self.slots.request(&self.name, EPIC));
        let lease = self.slots.admit(&self.name, EPIC).unwrap();
        let transcript = self.open(sid, PiSessionDisplayType::Duty);
        let fresh = Work {
            items: Vec::new(),
            runs: Vec::new(),
        };
        attach(&mut self.handles.lock().unwrap(), sid, lease, Some(fresh));
        transcript
    }

    fn publish(&self, planner: &str, task: &str, marker: &str) {
        let folder = self.workspace.join(task);
        fs::create_dir_all(&folder).unwrap();
        fs::write(
            folder.join("checklist.md"),
            format!("## Status: 🟡 Not started\n**Task creation state:** {marker}\n"),
        )
        .unwrap();
        fs::write(
            folder.join("kanban.json"),
            br#"{"schemaVersion":1,"scheduler":null}"#,
        )
        .unwrap();
        let identity = crate::task_successor::directory_identity(&folder).unwrap();
        store::update(&store::path().unwrap(), &self.name, |w| {
            w.bind_creator(planner, task, &identity)
        })
        .unwrap();
        self.on("planner", |handle| {
            handle.task_path = Some(folder.to_str().unwrap().into());
        });
    }

    fn binding(&self, sid: &str) -> Binding {
        self.on(sid, |handle| handle.task_watch.binding().unwrap().clone())
    }

    fn message(&self, sid: &str, task: Option<&str>, request: Option<&str>) -> Result<(), String> {
        let binding = self.binding(sid);
        let handles = self.handles.lock().unwrap();
        let caller = Caller::sending(handles.get(sid))?;
        caller
            .message_target(&handles, &binding, task, request, None)
            .map(drop)
    }

    fn close(&self, sid: &str, task: Option<&str>, request: Option<&str>) -> Result<(), String> {
        let binding = self.binding(sid);
        let mut handles = self.handles.lock().unwrap();
        let offer = close::prepare(
            &mut handles,
            sid,
            &binding,
            close::Target::Helper {
                task: task.map(str::to_owned),
                creator_request_id: request.map(str::to_owned),
                role: task.map(|_| super::super::Role::Planning),
            },
        );
        handles.get_mut("planner").unwrap().task_watch.pending_close = None;
        offer.map(drop)
    }

    fn request(&self, planner: &str) -> String {
        store::read(&store::path().unwrap(), &self.name, |w| {
            w.creator_request(planner).unwrap().to_owned()
        })
        .unwrap()
    }
}

impl Drop for World {
    fn drop(&mut self) {
        if let Ok(mut handles) = self.handles.lock() {
            handles.clear();
        }
        for child in &mut self.children {
            drop(child.kill());
            drop(child.wait());
        }
    }
}

#[test]
fn a_dialog_creation_is_looked_after_by_the_assistant_else_duty_while_on() {
    let _env = env_guard();
    for (duty_on, chosen, autostart) in [
        (true, false, false),
        (true, false, true),
        (true, true, false),
        (false, true, true),
        (false, false, false),
        (false, false, true),
    ] {
        let mut world = World::new(duty_on);
        let assistant = world.open("assistant", PiSessionDisplayType::Epic);
        let planner = world.planner(chosen.then_some("assistant"), autostart);
        let expected = if chosen {
            Some(assistant)
        } else {
            duty_on.then(|| Care::duty_watcher(EPIC))
        };
        let case = format!("duty {duty_on}, chosen {chosen}, autostart {autostart}");
        assert_eq!(world.watcher(&planner), expected, "{case}");
        let opens = duty_on && !chosen;
        assert_eq!(
            matches!(world.evaluate(), Reconsidered::Requested),
            opens,
            "{case}"
        );
    }
}

#[test]
fn turns_wait_for_duty_and_reach_it_once_before_and_after_publication() {
    let _env = env_guard();
    let mut world = World::new(true);
    let planner = world.planner(None, true);
    let request = world.request(&planner);
    let placeholder = Care::duty_watcher(EPIC);

    world.settle("First question");
    let waiting = world.inbox(&placeholder);
    assert_eq!(waiting.len(), 1);
    assert_eq!(
        waiting[0].source.creator_request_id.as_deref(),
        Some(request.as_str())
    );

    let duty = world.duty("duty");
    assert_eq!(world.watcher(&planner), Some(duty.clone()));
    assert!(world.inbox(&placeholder).is_empty());
    assert_eq!(
        world.inbox(&duty)[0].payload.last_response,
        "First question"
    );
    assert!(matches!(world.evaluate(), Reconsidered::Live { .. }));
    assert!(world.notices("duty").is_empty());

    world.settle("Second question");
    let live = world.queued("duty");
    assert_eq!(live.len(), 1);
    assert_eq!(live[0].payload.last_response, "Second question");

    world.publish(&planner, FIRST, "creating");
    world.settle("Publishing, one more question");
    let live = world.queued("duty");
    assert_eq!(live.len(), 2);
    assert_eq!(live[1].source.task, FIRST);
    assert!(live[1].source.creator_request_id.is_none());

    world.publish(&planner, FIRST, "finalized");
    world.publish(&planner, FIRST, "finalized");
    world.settle("Created T0001.");
    let ready = world.inbox(&duty);
    let ready: Vec<_> = ready
        .iter()
        .filter(|event| event.payload.ended_with == "plan-ready")
        .collect();
    assert_eq!(ready.len(), 1);
    assert_eq!(
        ready[0].payload.last_response,
        "Plan ready. Autostart: on.\n\nCreated T0001."
    );
    assert_eq!(world.queued("duty").len(), 2);
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    creator_ready::announce(
        app.handle(),
        &world.handles,
        &world.name,
        creator_ready::Scope::Workspace,
    )
    .unwrap();
    assert_eq!(world.inbox(&duty).len(), 1);
}

#[test]
fn a_live_duty_is_told_of_a_new_planner_once_and_not_of_its_start_again() {
    let _env = env_guard();
    let mut world = World::new(true);
    let duty = world.duty("duty");
    let planner = world.planner(None, true);

    assert!(matches!(
        world.evaluate(),
        Reconsidered::Live { notified: true, .. }
    ));
    let notices = world.notices("duty");
    assert_eq!(notices.len(), 1);
    assert!(notices[0].contains(&world.request(&planner)), "{notices:?}");
    assert_eq!(world.watcher(&planner), Some(duty));
    world.evaluate();
    assert_eq!(world.notices("duty").len(), 1);

    world.publish(&planner, FIRST, "finalized");
    world.settle("Created T0001.");
    world.evaluate();
    assert_eq!(world.notices("duty").len(), 1);
    let listed = list(
        &mut world.handles.lock().unwrap(),
        "duty",
        &store::path().unwrap(),
        (Vec::new(), None),
    )
    .unwrap();
    assert_eq!(listed["toStart"][0]["task"], json!(FIRST));
    let binding = world.binding("duty");
    let planners = planners(&world.handles.lock().unwrap(), &binding).unwrap();
    assert_eq!(planners.len(), 1);
    assert_eq!(planners[0]["sessionId"], json!("planner"));
    assert_eq!(planners[0]["tasks"], json!([FIRST]));
}

#[test]
fn a_task_that_could_not_start_when_its_plan_arrived_is_announced_later() {
    let _env = env_guard();
    let mut world = World::new(true);
    world.duty("duty");
    let planner = world.planner(None, true);
    world.evaluate();
    world.publish(&planner, FIRST, "finalized");
    let lock = world.workspace.join(FIRST).join(".lock");
    fs::write(&lock, "held").unwrap();
    world.settle("Created T0001.");
    world.evaluate();
    assert_eq!(world.notices("duty").len(), 1);

    fs::remove_file(lock).unwrap();
    world.evaluate();

    let notices = world.notices("duty");
    assert_eq!(notices.len(), 2);
    assert!(notices[1].contains("New tasks to start"), "{notices:?}");
}

#[test]
fn duty_takes_over_a_closed_assistant_or_duty_tab_and_keeps_what_it_watches() {
    let _env = env_guard();
    let mut world = World::new(true);
    let assistant = world.open("assistant", PiSessionDisplayType::Epic);
    let planner = world.planner(Some("assistant"), false);
    world.settle("Question for the assistant");
    assert_eq!(world.queued("assistant").len(), 1);

    world.publish(&planner, FIRST, "creating");
    world.close_tab("assistant");
    world.settle("Question after the assistant closed");
    let placeholder = Care::duty_watcher(EPIC);
    assert_eq!(world.watcher(&planner), Some(placeholder.clone()));
    assert_eq!(world.inbox(&placeholder).len(), 1);
    assert!(world
        .inbox(&assistant)
        .iter()
        .all(|event| event.payload.last_response != "Question after the assistant closed"));
    assert!(matches!(world.evaluate(), Reconsidered::Requested));

    world.slots.withdraw(&world.name, EPIC);
    let first = world.duty("duty");
    assert_eq!(world.watcher(&planner), Some(first));
    world.on("duty", |handle| {
        handle.task_watch.queued.clear();
        handle.send_abort().unwrap();
    });
    world.settle("Question after Stop");
    assert_eq!(world.queued("duty").len(), 1);
    world.message("duty", Some(FIRST), None).unwrap();

    world.close_tab("duty");
    world.settle("Question after the Duty tab closed");
    assert_eq!(world.watcher(&planner), Some(placeholder.clone()));
    let second = world.duty("second");
    assert_eq!(world.watcher(&planner), Some(second.clone()));
    assert_eq!(
        world.inbox(&second).last().unwrap().payload.last_response,
        "Question after the Duty tab closed"
    );

    world.on("second", |handle| handle.task_watch.queued.clear());
    duty::set_enabled(Some(&world.name), false).unwrap();
    world.settle("Question with Duty off");
    assert_eq!(world.queued("second").len(), 1);
    world.message("second", Some(FIRST), None).unwrap();
}

#[test]
fn a_resumed_duty_takes_planners_over_and_hears_of_them_in_a_notice() {
    let _env = env_guard();
    let mut world = World::new(true);
    let planner = world.planner(None, false);
    world.settle("A question while Duty was closed");
    assert!(world.slots.request(&world.name, EPIC));
    let lease = world.slots.resume(&world.name, EPIC).unwrap();
    let duty = world.open("duty", PiSessionDisplayType::Duty);

    attach(&mut world.handles.lock().unwrap(), "duty", lease, None);
    assert_eq!(world.watcher(&planner), Some(duty));
    assert!(world.notices("duty").is_empty());
    world.evaluate();

    let notices = world.notices("duty");
    assert_eq!(notices.len(), 1);
    assert!(notices[0].contains(&world.request(&planner)), "{notices:?}");
}

#[test]
fn closing_an_idle_duty_tab_does_not_reopen_it_until_the_planner_speaks() {
    let _env = env_guard();
    let mut world = World::new(true);
    world.duty("duty");
    world.planner(None, false);
    world.evaluate();

    world.close_tab("duty");
    assert!(matches!(world.evaluate(), Reconsidered::Nothing));

    world.settle("A new question");
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
}

#[test]
fn turns_taken_at_launch_wait_for_the_duty_sessions_initial_prompt() {
    let _env = env_guard();
    let mut world = World::new(true);
    world.planner(None, false);
    world.settle("A question before Duty is ready");
    world.duty("duty");
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = super::super::EventLoopEmitter::new(app.handle().clone(), "duty".into(), 1);
    let flush = || {
        super::super::schedule(&world.handles, &emitter, "duty");
        std::thread::sleep(std::time::Duration::from_millis(400));
    };
    world.on("duty", |handle| {
        handle.task_watch.input_hold = super::super::InputHold::InitialPrompt;
    });
    flush();
    assert!(world.on("duty", |handle| handle.task_watch.delivery.is_none()));

    world.on("duty", |handle| {
        handle
            .send_raw(r#"{"type":"prompt","message":"You are the duty session"}"#)
            .unwrap();
        handle.notification.busy = false;
    });
    flush();
    assert!(world.on("duty", |handle| handle.task_watch.delivery.is_some()));
}

#[test]
fn a_restarted_planner_is_still_looked_after() {
    let _env = env_guard();
    let mut world = World::new(true);
    let planner = world.planner(None, false);
    world.publish(&planner, FIRST, "creating");
    world.on("planner", |handle| handle.task_created_channel = None);

    world.settle("Question after restart");

    let waiting = world.inbox(&Care::duty_watcher(EPIC));
    assert_eq!(waiting.len(), 1);
    assert_eq!(waiting[0].source.task, FIRST);
    assert!(matches!(world.evaluate(), Reconsidered::Requested));
}

#[test]
fn watchers_message_and_close_only_the_planners_they_look_after() {
    let _env = env_guard();
    let mut world = World::new(true);
    world.duty("duty");
    world.open("assistant", PiSessionDisplayType::Epic);
    let planner = world.planner(None, false);
    world.evaluate();
    let request = world.request(&planner);

    world.message("duty", None, Some(&request)).unwrap();
    world.close("duty", None, Some(&request)).unwrap();
    assert!(world.message("assistant", None, Some(&request)).is_err());
    assert!(world.close("assistant", None, Some(&request)).is_err());
    world.publish(&planner, FIRST, "finalized");
    world.message("duty", Some(FIRST), None).unwrap();
    world.close("duty", Some(FIRST), None).unwrap();
    world.on("planner", |handle| handle.notification.question = true);
    assert!(world.close("duty", Some(FIRST), None).is_err());
    world.on("planner", |handle| handle.notification.question = false);

    let other = world.open("other", PiSessionDisplayType::Creator);
    world.on("other", |handle| {
        handle.task_path = Some(world.workspace.join(NEXT).to_str().unwrap().into());
    });
    fs::create_dir_all(world.workspace.join(NEXT)).unwrap();
    assert_eq!(world.watcher(&other), None);
    assert!(world.message("duty", Some(NEXT), None).is_err());
    assert!(world.close("duty", Some(NEXT), None).is_err());
}

fn answer(world: &World, request: &str) -> Result<Value, String> {
    let binding = world.binding("duty");
    let mut handles = world.handles.lock().unwrap();
    let caller = Caller::sending(handles.get("duty"))?;
    let (target, key, reference) =
        caller.message_target(&handles, &binding, None, Some(request), None)?;
    let route = Route {
        target: target.to_owned(),
        key,
        reference,
        duty: true,
    };
    operator::queue_message(
        &mut handles,
        "duty",
        &route,
        "Questionnaire answers:".into(),
    )
}

fn hear(world: &World) {
    let events = world.queued("duty");
    world.on("duty", |handle| {
        handle.task_watch.operator.heard(events.iter());
        handle.task_watch.queued.clear();
    });
}

fn waiting_answers(world: &World) -> (usize, bool) {
    world.on("planner", |handle| {
        let queued = &handle.task_watch.queued;
        (queued.len(), deliverable(queued, true))
    })
}

#[test]
fn the_operators_input_beats_a_watchers_answer() {
    let _env = env_guard();
    let mut world = World::new(true);
    world.duty("duty");
    let planner = world.planner(None, false);
    world.evaluate();
    let request = world.request(&planner);
    world.settle("First question");
    hear(&world);

    world.on("planner", |handle| handle.task_watch.operator.unsent = true);
    assert_eq!(answer(&world, &request).unwrap()["delivery"], "held");
    assert_eq!(waiting_answers(&world), (1, false));
    let waiting = |world: &World| world.on("planner", |h| operator::waiting(&h.task_watch));
    let (by, text) = waiting(&world).unwrap();
    assert_eq!(by, "duty");
    assert!(text.starts_with("Questionnaire answers:"), "{text}");
    world.on("planner", |h| operator::take_waiting(&mut h.task_watch));
    assert_eq!(waiting_answers(&world), (1, true));
    assert_eq!(waiting(&world), None);

    world.on("planner", |handle| handle.task_watch.queued.clear());
    assert_eq!(answer(&world, &request).unwrap()["delivery"], "held");
    operator::sent(&mut world.handles.lock().unwrap(), "planner");
    assert_eq!(waiting_answers(&world), (0, false));
    assert!(world.notices("duty")[0].contains("was not delivered"));
    assert!(answer(&world, &request).unwrap_err().contains("own input"));

    world.settle("Second question");
    assert!(answer(&world, &request).is_err());
    hear(&world);
    world.on("planner", |handle| {
        handle.task_watch.operator.unsent = false
    });
    assert_eq!(answer(&world, &request).unwrap()["delivery"], "queued");

    world.on("duty", |handle| handle.task_watch.queued.clear());
    operator::closing(&mut world.handles.lock().unwrap(), "planner");
    assert!(world.notices("duty")[0].contains("that tab closed"));
}

#[test]
fn a_chosen_assistant_messages_and_closes_its_planner_before_publication() {
    let _env = env_guard();
    let mut world = World::new(false);
    world.open("assistant", PiSessionDisplayType::Epic);
    let planner = world.planner(Some("assistant"), false);
    let request = world.request(&planner);

    world.settle("Question");
    let heard: Vec<Value> = world
        .queued("assistant")
        .iter()
        .map(|event| json!(event.source.creator_request_id))
        .collect();
    assert_eq!(heard, [json!(request)]);
    world.on("assistant", |handle| handle.task_watch.queued.clear());

    world.message("assistant", None, Some(&request)).unwrap();
    world.close("assistant", None, Some(&request)).unwrap();
}
