use super::super::{
    channel::on_task, close::Target, coordinator::StartWatch, idle_audience, permission::Caller,
    tests::assist, Binding, InputHold, Role,
};
use super::set_aside;
use crate::pi_rpc_ops::{
    live_process::register_session_handle, ownership::Ownership, update_pi_rpc_shell_context,
    PiRpcShellContextInput, RpcGlobalState,
};
use crate::test_support::{env_guard, task_world::TaskWorld, IsolatedWorkspaceRootGuard};
use pivan_domain::task_authority::EarlierWorker;
use serde_json::{json, Value};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
};

const TASK: &str = "epics/E0001-demo/T0001-one";

struct World {
    workspace: PathBuf,
    task: PathBuf,
    state: RpcGlobalState,
    channel: Arc<Mutex<crate::task_start::Channel>>,
    children: Vec<Child>,
    claims: u32,
    _isolated: IsolatedWorkspaceRootGuard,
    _root: tempfile::TempDir,
}

impl World {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let isolated = IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
        for name in ["README.md", "AGENTS.md"] {
            fs::write(workspace.join(name), "Fixture").unwrap();
        }
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        let task = TaskWorld::new(&workspace).task("E0001-demo", "T0001-one", "🟡 In progress");
        for directory in ["runtime", ".test-bin", "sessions"] {
            fs::create_dir(workspace.join(directory)).unwrap();
        }
        fs::write(
            workspace.join("runtime/task-start-protocol.json"),
            br#"{"taskStart":1}"#,
        )
        .unwrap();
        let verifier = workspace.join(".test-bin/pivan-harness");
        fs::write(&verifier, "#!/usr/bin/env python3\nimport json,sys\nr=json.load(sys.stdin)\nprint(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result={'digest':'a'*64},effects=[],error=None)))\n").unwrap();
        fs::set_permissions(&verifier, fs::Permissions::from_mode(0o755)).unwrap();
        let channel = crate::task_start::Channel::provision(
            &workspace.join("start"),
            &workspace,
            "caller",
            None,
            None,
            &workspace.join("runtime"),
        )
        .unwrap()
        .unwrap();
        let mut world = Self {
            workspace,
            task,
            state: RpcGlobalState::new(),
            channel: Arc::new(Mutex::new(channel)),
            children: Vec::new(),
            claims: 0,
            _isolated: isolated,
            _root: root,
        };
        world.coordinator();
        world.worker("original", "old");
        world.reopen("original", "old");
        world
    }

    fn transcript(&self, run: &str) -> String {
        self.workspace
            .join(format!(
                "sessions/kanban__workflow-{run}__attempt-1__E0001-demo__epic.md__T0001-one.jsonl"
            ))
            .to_str()
            .unwrap()
            .to_owned()
    }

    fn task_text(&self) -> &str {
        self.task.to_str().unwrap()
    }

    fn binding(&self) -> Binding {
        Binding {
            workspace: self.workspace.to_str().unwrap().into(),
            transcript: "/caller.jsonl".into(),
            store: self.workspace.join("store.json"),
        }
    }

    fn register(&mut self, sid: &str, command: &mut Command) {
        let mut child = command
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
    }

    fn coordinator(&mut self) {
        self.register("caller", &mut Command::new("/bin/cat"));
        let binding = self.binding();
        let channel = self.channel.clone();
        self.on("caller", |handle| {
            handle.task_watch.binding = Some(binding);
            handle.start_channel = Some(channel);
            assist(handle, "caller");
        });
        super::super::channel::subscribe(&self.binding(), TASK).unwrap();
    }

    fn owner(&self, sid: &str) -> Arc<Ownership> {
        Ownership::acquire(&self.workspace.join("locks"), sid).unwrap()
    }

    fn worker(&mut self, sid: &str, run: &str) {
        let transcript = self.transcript(run);
        let owner = self.owner(sid);
        owner.transcript(transcript.as_ref()).unwrap();
        owner.task(&self.task).unwrap();
        let mut command = Command::new("/bin/cat");
        owner.inherit(&mut command).unwrap();
        self.register(sid, &mut command);
        let binding = Binding {
            transcript,
            ..self.binding()
        };
        let task = self.task_text().to_owned();
        let shell_context = self.workspace.join(format!("{sid}.sh"));
        self.on(sid, |handle| {
            handle.task_watch.binding = Some(binding);
            handle.task_path = Some(task);
            handle.ownership = Some(owner);
            handle.shell_context_path = Some(shell_context);
        });
    }

    fn board(&self, sid: &str, run: &str, substate: &str, run_state: &str) {
        fs::write(
            self.task.join("kanban.json"),
            json!({"currentLane":"Coding", "substate":substate, "scheduler":{
                "runState":run_state, "piSession":sid, "piSessionPath":self.transcript(run)}})
            .to_string(),
        )
        .unwrap();
    }

    fn reopen(&self, sid: &str, run: &str) {
        self.board(sid, run, "Reopened", "idle");
    }

    fn on<T>(
        &self,
        sid: &str,
        effect: impl FnOnce(&mut crate::pi_rpc_ops::PiRpcSessionHandle) -> T,
    ) -> T {
        effect(self.state.0.lock().unwrap().get_mut(sid).unwrap())
    }

    fn task_of(&self, sid: &str) -> Option<String> {
        self.on(sid, |handle| handle.task_path.clone())
    }

    fn claim(&mut self) -> (String, Value) {
        self.claims += 1;
        let id = format!("{:064}", self.claims);
        let grant = self.on("caller", |handle| {
            handle.task_watch.assistant().unwrap().grant_id.clone()
        });
        let request = json!({"taskStart":1, "id":id, "coordinatorGrantId":grant,
            "target":self.task, "action":"start", "snapshot":[],
            "targetIdentity":crate::task_successor::directory_identity(&self.task).unwrap()});
        let mut channel = self.channel.lock().unwrap();
        fs::write(
            channel.directory.join(format!("request-{id}.json")),
            request.to_string(),
        )
        .unwrap();
        drop(channel);
        let watch = StartWatch::for_channel(&self.state, "caller", &self.channel).unwrap();
        channel = self.channel.lock().unwrap();
        let outcome = channel
            .operation_with_watch(
                &self.workspace,
                "claim",
                Some(&id),
                None,
                Some(&watch),
                |_| Ok(()),
            )
            .unwrap();
        (id, outcome)
    }

    fn earlier(&self, id: &str) -> EarlierWorker {
        self.channel
            .lock()
            .unwrap()
            .earlier_worker(id, self.task_text())
            .unwrap()
    }

    fn set_aside(&self, earlier: &EarlierWorker) -> Result<(), String> {
        set_aside(&self.state.0, earlier, self.task_text())
    }

    fn lock_is_free(&self) -> bool {
        self.owner("probe").task(&self.task).is_ok()
    }

    fn observe(&self, sid: &str, value: Value) {
        self.on(sid, |handle| {
            handle.notification.observe(&value);
            handle
                .recovery
                .lock()
                .unwrap()
                .observe_with_measurement(value, 200, None);
        });
    }

    fn target(&self) -> Result<String, String> {
        let handles = self.state.0.lock().unwrap();
        on_task(
            &handles,
            &self.binding(),
            TASK,
            Some(Role::Implementation),
            None,
            |_| true,
        )
        .map(str::to_owned)
    }
}

impl Drop for World {
    fn drop(&mut self) {
        self.state.0.lock().unwrap().clear();
        for child in &mut self.children {
            child.wait().unwrap();
        }
    }
}

#[test]
fn a_reopened_task_with_an_idle_original_gets_a_second_worker() {
    let _env = env_guard();
    let mut world = World::new();
    let (id, outcome) = world.claim();
    assert_eq!(outcome["status"], "claimed", "{outcome}");
    assert_eq!(
        world.task_of("original").as_deref(),
        Some(world.task_text())
    );
    assert!(!world.lock_is_free());

    world.set_aside(&world.earlier(&id)).unwrap();
    assert_eq!(world.task_of("original"), None);
    assert!(world
        .owner("probe")
        .transcript(world.transcript("old").as_ref())
        .is_err());
    assert!(world.lock_is_free());

    world.worker("second", "new");
    assert!(!world.lock_is_free());
    assert_eq!(world.target().unwrap(), "second");
    let audience = |sid: &str| {
        let handles = world.state.0.lock().unwrap();
        let binding = handles[sid].task_watch.binding().unwrap();
        idle_audience(&handles[sid], binding, Role::Implementation, None)
            .unwrap()
            .map(|audience| audience.subscribers)
    };
    assert_eq!(audience("original"), None);
    assert_eq!(
        audience("second"),
        Some(std::collections::BTreeSet::from([
            "/caller.jsonl".to_owned()
        ]))
    );
}

#[test]
fn a_start_that_fails_after_the_original_was_set_aside_can_be_repeated() {
    let _env = env_guard();
    let mut world = World::new();
    let (id, _) = world.claim();
    world.set_aside(&world.earlier(&id)).unwrap();
    world.board("kanban-task-failed", "failed", "Failed", "failed");
    assert_eq!(world.claim().1["status"], "claimed");
}

#[test]
fn an_original_that_is_not_settled_keeps_the_task() {
    let _env = env_guard();
    type Unsettle = fn(&World);
    let cases: [(&str, Unsettle); 3] = [
        ("mid-turn", |w| {
            w.observe("original", json!({"type":"agent_start"}))
        }),
        ("question", |w| {
            w.observe(
                "original",
                json!({"type":"extension_ui_request", "id":"q", "method":"confirm"}),
            )
        }),
        ("queued input", |w| {
            w.on("original", |handle| {
                handle.task_watch.input_hold = InputHold::InitialPrompt
            })
        }),
    ];
    for (name, unsettle) in cases {
        let mut world = World::new();
        unsettle(&world);
        let (_, outcome) = world.claim();
        assert_eq!(outcome["status"], "live-session", "{name}");
        assert_eq!(outcome["sessionId"], "original", "{name}");
        assert_eq!(
            world.task_of("original").as_deref(),
            Some(world.task_text()),
            "{name}"
        );
        assert!(!world.lock_is_free(), "{name}");
    }

    let mut world = World::new();
    let (id, _) = world.claim();
    let earlier = world.earlier(&id);
    world.observe("original", json!({"type":"agent_start"}));
    assert!(world
        .set_aside(&earlier)
        .unwrap_err()
        .contains("no longer idle"));
    assert_eq!(
        world.task_of("original").as_deref(),
        Some(world.task_text())
    );
    assert!(!world.lock_is_free());
}

#[test]
fn two_starts_at_once_admit_one_worker() {
    let _env = env_guard();
    let mut world = World::new();
    let (first, _) = world.claim();
    let (second, _) = world.claim();
    let owners = [world.owner("first"), world.owner("second")];
    for id in [first, second] {
        world.set_aside(&world.earlier(&id)).unwrap();
    }
    assert!(owners[0].task(&world.task).is_ok());
    assert!(owners[1].task(&world.task).is_err());
}

#[test]
fn a_replaced_conversation_does_not_take_the_task_back() {
    let _env = env_guard();
    let mut world = World::new();
    let (id, _) = world.claim();
    world.set_aside(&world.earlier(&id)).unwrap();
    world.board("second", "new", "Running", "running");
    let context = PiRpcShellContextInput {
        task_path: Some(world.task_text().to_owned()),
        ..Default::default()
    };
    update_pi_rpc_shell_context("original", Some(context.clone()), &world.state.0).unwrap();
    assert_eq!(world.task_of("original"), None);
    assert!(world.lock_is_free());

    world.board("original", "old", "Running", "running");
    update_pi_rpc_shell_context("original", Some(context), &world.state.0).unwrap();
    assert_eq!(
        world.task_of("original").as_deref(),
        Some(world.task_text())
    );
    assert!(!world.lock_is_free());
}

#[test]
fn close_replaced_finds_the_original_both_after_handoff_and_after_resume() {
    let _env = env_guard();
    let mut world = World::new();
    let (id, _) = world.claim();
    world.set_aside(&world.earlier(&id)).unwrap();
    world.worker("second", "new");
    world.board("second", "new", "Running", "running");
    let target = Target::Replaced {
        task: TASK.into(),
        transcript: None,
    };
    let close_target = |world: &World| {
        let handles = world.state.0.lock().unwrap();
        Caller::of(&handles["caller"])
            .unwrap()
            .close_target(&handles, &world.binding(), &target)
            .map(str::to_owned)
    };
    assert_eq!(close_target(&world).unwrap(), "original");

    drop(world.state.0.lock().unwrap().remove("original").unwrap());
    world.children[1].wait().unwrap();
    assert!(close_target(&world)
        .unwrap_err()
        .contains("No live replaced worker"));
    let owner = world.owner("restored");
    let transcript = world.transcript("old");
    owner
        .transcript(PathBuf::from(&transcript).as_path())
        .unwrap();
    let mut command = Command::new("/bin/cat");
    owner.inherit(&mut command).unwrap();
    world.register("restored", &mut command);
    let shell_context = world.workspace.join("restored.sh");
    let binding = Binding {
        transcript,
        ..world.binding()
    };
    world.on("restored", |handle| {
        handle.task_watch.binding = Some(binding);
        handle.shell_context_path = Some(shell_context);
        handle.ownership = Some(owner);
    });
    update_pi_rpc_shell_context(
        "restored",
        Some(PiRpcShellContextInput {
            task_path: Some(world.task_text().to_owned()),
            ..Default::default()
        }),
        &world.state.0,
    )
    .unwrap();
    assert_eq!(close_target(&world).unwrap(), "restored");
    assert_eq!(world.task_of("restored"), None);
    assert_eq!(world.task_of("second").as_deref(), Some(world.task_text()));
}

#[test]
fn a_second_round_replaces_the_second_worker() {
    let _env = env_guard();
    let mut world = World::new();
    let (id, _) = world.claim();
    world.set_aside(&world.earlier(&id)).unwrap();
    world.worker("second", "new");
    world.reopen("second", "new");
    let (id, outcome) = world.claim();
    assert_eq!(outcome["status"], "claimed", "{outcome}");
    let earlier = world.earlier(&id);
    assert_eq!(earlier.session_id, "second");
    world.set_aside(&earlier).unwrap();
    world.worker("third", "newest");
    assert_eq!(world.target().unwrap(), "third");
}
