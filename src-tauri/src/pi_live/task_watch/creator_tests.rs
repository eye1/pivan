use super::*;
use crate::{
    pi_rpc_ops::{
        live_process::register_session_handle, recovery::LiveRecovery, PiRpcShellContextInput,
    },
    task_created::Channel,
    test_support::{env_guard, IsolatedWorkspaceRootGuard},
};
use std::{
    fs,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::test::{mock_builder, mock_context, noop_assets};

const FIRST: &str = "epics/E0001-demo/T0001-first";
const NEXT: &str = "epics/E0001-demo/T0002-next";

struct World {
    root: tempfile::TempDir,
    _isolated: IsolatedWorkspaceRootGuard,
    workspace: PathBuf,
    handles: Arc<Mutex<Handles>>,
    children: Vec<Child>,
}

impl World {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let isolated = IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
        fs::create_dir_all(store::path().unwrap().parent().unwrap()).unwrap();
        Self {
            root,
            _isolated: isolated,
            workspace,
            handles: Arc::new(Mutex::new(HashMap::new())),
            children: Vec::new(),
        }
    }

    fn open(&mut self, sid: &str, role: PiSessionDisplayType, epic: &str) -> String {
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
        let transcript = transcript.to_str().unwrap();
        let mut recovery = LiveRecovery::new(
            self.workspace.to_str().unwrap().into(),
            1,
            Some(PiRpcShellContextInput {
                epic_id: Some(epic.into()),
                ..Default::default()
            }),
        );
        recovery.capture_launch_display(Some(role), None);
        let mut handles = self.handles.lock().unwrap();
        let handle = handles.get_mut(sid).unwrap();
        handle.recovery = Arc::new(Mutex::new(recovery));
        handle
            .task_watch
            .configure(sid, &self.workspace, transcript)
            .unwrap();
        handle.task_watch.display_type = Some(role);
        handle.task_created_channel = channel.map(|channel| Arc::new(Mutex::new(channel)));
        transcript.into()
    }

    fn packet(&self, task: &str, marker: &str) {
        let path = self.workspace.join(task);
        fs::create_dir_all(&path).unwrap();
        fs::write(
            path.join("checklist.md"),
            format!("## Status: 🟡 Not started\n**Task creation state:** {marker}\n"),
        )
        .unwrap();
    }

    fn bind(&self, creator: &str, task: &str) {
        let identity =
            crate::task_successor::directory_identity(&self.workspace.join(task)).unwrap();
        store::update(
            &store::path().unwrap(),
            self.workspace.to_str().unwrap(),
            |w| w.bind_creator(creator, task, &identity),
        )
        .unwrap();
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
fn a_manual_assignee_owns_all_tickets_and_gets_only_finalized_plans_even_after_close() {
    let _env = env_guard();
    for role in [PiSessionDisplayType::Epic, PiSessionDisplayType::Duty] {
        check_manual_assignee(role);
    }
}

fn check_manual_assignee(role: PiSessionDisplayType) {
    let mut world = World::new();
    let planner = world.open("planner", PiSessionDisplayType::Creator, "E0001");
    let assistant = world.open("assistant", role, "E0001");
    let store = store::path().unwrap();
    let root = world.workspace.to_str().unwrap();
    let warning = configure(
        &world.handles.lock().unwrap(),
        &world.workspace,
        "planner",
        Some("assistant"),
        true,
    )
    .unwrap();
    assert!(warning.is_none());
    for task in [FIRST, NEXT] {
        world.packet(task, "creating");
        world.bind(&planner, task);
    }
    store::read(&store, root, |w| {
        assert_eq!(w.creator_requests(&assistant).count(), 0);
        assert!(w.contains(FIRST, &assistant) && w.contains(NEXT, &assistant));
        assert_eq!(w.pending_ready().count(), 2);
    })
    .unwrap();
    world.handles.lock().unwrap().remove("assistant");
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let announce = || {
        super::super::creator_ready::announce(
            app.handle(),
            &world.handles,
            root,
            super::super::creator_ready::Scope::Workspace,
        )
        .unwrap()
    };
    let pending = || store::read(&store, root, |w| store::available(w, root, &assistant)).unwrap();
    announce();
    assert!(pending().is_empty());
    world.packet(FIRST, "finalized");
    announce();
    let first = pending();
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].source.task, FIRST);
    assert_eq!(first[0].source.session_id, "planner");
    assert!(first[0].source.creator_request_id.is_none());
    assert!(first[0].payload.last_response.contains("Autostart: on"));
    world.packet(NEXT, "finalized");
    announce();
    announce();
    let both = pending();
    assert_eq!(both.len(), 2);
    assert_eq!(both[0].id, first[0].id);
    assert_eq!(both[1].source.task, NEXT);
    store::read(&store, root, |w| {
        assert_eq!(w.pending_ready().count(), 0);
    })
    .unwrap();
}

#[test]
fn a_closed_or_foreign_assistant_falls_back_without_giving_it_a_watch() {
    let _env = env_guard();
    for same_epic in [true, false] {
        let mut world = World::new();
        let planner = world.open("planner", PiSessionDisplayType::Creator, "E0001");
        let assistant = world.open(
            "assistant",
            PiSessionDisplayType::Epic,
            if same_epic { "E0001" } else { "E0002" },
        );
        if same_epic {
            world.handles.lock().unwrap().remove("assistant");
        }
        let warning = configure(
            &world.handles.lock().unwrap(),
            &world.workspace,
            "planner",
            Some("assistant"),
            false,
        )
        .unwrap();
        assert_eq!(warning, Some(UNAVAILABLE_ASSISTANT));
        world.packet(FIRST, "finalized");
        world.bind(&planner, FIRST);
        store::read(
            &store::path().unwrap(),
            world.workspace.to_str().unwrap(),
            |w| {
                assert!(!w.contains(FIRST, &assistant));
                assert_eq!(w.care(&planner).unwrap().1, Care::duty_watcher("E0001"));
                assert!(w.publication(FIRST).unwrap().opted_in_at.is_none());
            },
        )
        .unwrap();
    }
}
