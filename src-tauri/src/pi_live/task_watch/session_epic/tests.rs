use super::*;
use crate::{
    pi_rpc_ops::{live_process::register_session_handle, recovery::LiveRecovery, RpcGlobalState},
    test_support::{env_guard, IsolatedWorkspaceRootGuard},
};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::{
    test::{mock_builder, mock_context, noop_assets, MockRuntime},
    Listener, Manager,
};

struct Fixture {
    app: tauri::App<MockRuntime>,
    workspace: PathBuf,
    emitted: Arc<Mutex<Vec<Value>>>,
    children: Vec<Child>,
}

impl Fixture {
    fn new(workspace: PathBuf) -> Self {
        for directory in ["epics/E0001-demo", "epics/E0002-other", ".agents/skills"] {
            fs::create_dir_all(workspace.join(directory)).unwrap();
        }
        for marker in ["README.md", "AGENTS.md"] {
            fs::write(workspace.join(marker), "Fixture").unwrap();
        }
        let app = mock_builder()
            .manage(RpcGlobalState::new())
            .build(mock_context(noop_assets()))
            .unwrap();
        let emitted = Arc::new(Mutex::new(Vec::new()));
        let seen = emitted.clone();
        app.listen("pi-rpc:session-epic", move |event| {
            seen.lock()
                .unwrap()
                .push(serde_json::from_str(event.payload()).unwrap());
        });
        Self {
            app,
            workspace,
            emitted,
            children: Vec::new(),
        }
    }

    fn open(
        &mut self,
        sid: &str,
        role: Option<PiSessionDisplayType>,
        written_late: bool,
    ) -> Binding {
        let state = self.app.state::<RpcGlobalState>();
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        register_session_handle(
            sid,
            &state.0,
            child.stdin.take().unwrap(),
            child.id(),
            Some(self.workspace.join(format!("{sid}.sh"))),
        )
        .unwrap();
        self.children.push(child);
        let transcript = self.workspace.join(format!("{sid}.jsonl"));
        let header = json!({"type":"session", "id":sid, "cwd":self.workspace});
        let write = || fs::write(&transcript, format!("{header}\n")).unwrap();
        if !written_late {
            write();
        }
        let workspace = self.workspace.to_str().unwrap();
        let mut recovery = LiveRecovery::new(workspace.into(), 1, None);
        recovery.capture_launch_display(role, None);
        recovery.command(&json!({"type":"get_state", "id":"start"}));
        recovery.observe_with_measurement(
            json!({"type":"response", "command":"get_state", "id":"start", "success":true,
                "data":{"sessionFile":transcript}}),
            0,
            None,
        );
        if written_late {
            write();
        }
        state.0.lock().unwrap().get_mut(sid).unwrap().recovery = Arc::new(Mutex::new(recovery));
        Binding {
            workspace: workspace.into(),
            transcript: transcript.to_str().unwrap().into(),
            store: self.workspace.join("store.json"),
        }
    }

    fn attach(&self, sid: &str, binding: &Binding, epic: &str) -> Result<Value, String> {
        attach(
            &self.app.state::<RpcGlobalState>().0,
            &EventLoopEmitter::new(self.app.handle().clone(), sid.into(), 1),
            binding,
            epic,
        )
    }

    fn assign(&self, sid: &str, epic: &str) {
        let state = self.app.state::<RpcGlobalState>();
        let mut handles = state.0.lock().unwrap();
        let mut recovery = handles.get_mut(sid).unwrap().recovery.lock().unwrap();
        recovery.update_grouping_context(Some(PiRpcShellContextInput {
            epic_id: Some(epic.into()),
            ..Default::default()
        }));
    }

    fn close(self) {
        self.app.state::<RpcGlobalState>().0.lock().unwrap().clear();
        for mut child in self.children {
            assert!(child.wait().unwrap().success());
        }
    }
}

fn saved(binding: &Binding) -> (Option<PiSessionDisplayType>, Option<String>) {
    let saved = read_saved(binding).unwrap().unwrap();
    (saved.display_type, saved.epic_id)
}

fn epic_assistant(epic: Option<&str>) -> (Option<PiSessionDisplayType>, Option<String>) {
    (Some(PiSessionDisplayType::Epic), epic.map(str::to_owned))
}

#[test]
fn an_epic_assistant_attaches_its_epic_once_and_reports_only_a_saved_result() {
    let _env = env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    let mut fixture = Fixture::new(workspace.clone());

    let fresh = fixture.open("fresh", Some(PiSessionDisplayType::Epic), true);
    let receipt = fixture.attach("fresh", &fresh, "E0001").unwrap();
    assert_eq!(
        receipt,
        json!({"status":"ok", "epicId":"E0001", "epicPath":workspace.join("epics/E0001-demo")})
    );
    assert_eq!(saved(&fresh), epic_assistant(Some("E0001")));
    assert!(fs::read_to_string(workspace.join("fresh.sh"))
        .unwrap()
        .contains("E0001-demo"));
    assert_eq!(
        fixture.emitted.lock().unwrap().as_slice(),
        [json!({"sessionId":"fresh", "epicId":"E0001"})]
    );
    assert_eq!(fixture.attach("fresh", &fresh, "E0001").unwrap(), receipt);
    let moved = fixture.attach("fresh", &fresh, "E0002").unwrap_err();
    assert!(moved.contains("already the assistant of E0001"), "{moved}");

    let first_run = fixture.open("resumed", Some(PiSessionDisplayType::Epic), false);
    assert_eq!(saved(&first_run), epic_assistant(None));
    fixture
        .app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .remove("resumed");
    let resumed = fixture.open("resumed", None, false);
    assert!(fixture.attach("resumed", &resumed, "E0009").is_err());
    fixture.attach("resumed", &resumed, "E0002").unwrap();
    assert_eq!(saved(&resumed), epic_assistant(Some("E0002")));

    let other = fixture.open("plain", Some(PiSessionDisplayType::Other), false);
    assert!(fixture.attach("plain", &other, "E0001").is_err());
    assert_eq!(saved(&other), (Some(PiSessionDisplayType::Other), None));

    let blocked = fixture.open("blocked", Some(PiSessionDisplayType::Epic), false);
    let groups = crate::pi_history::pi_agent_dir().join("pivan-session-groups");
    let writable = fs::metadata(&groups).unwrap().permissions();
    fs::set_permissions(&groups, fs::Permissions::from_mode(0o500)).unwrap();
    let refused = fixture.attach("blocked", &blocked, "E0001");
    fs::set_permissions(&groups, writable).unwrap();
    assert!(refused.unwrap_err().contains("could not save"));
    assert_eq!(saved(&blocked), epic_assistant(None));
    assert_eq!(fixture.emitted.lock().unwrap().len(), 3);
    fixture.close();
}

#[test]
fn brief_links_belong_to_a_duty_session_or_saved_epic_assistant_and_refusals_change_nothing() {
    let _env = env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
    let mut fixture = Fixture::new(workspace.clone());
    let epic = workspace.join("epics/E0001-demo");
    let directory = epic.join("briefs");
    let make = |path: PathBuf| {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "# Fixture brief").unwrap();
        path
    };
    let first = make(directory.join("first.md"));
    let second = make(directory.join("second.md"));
    let foreign = make(workspace.join("epics/E0002-other/briefs/other.md"));
    let nested = make(directory.join("nested/draft.md"));
    let text = make(directory.join("not-markdown.txt"));
    let alias = directory.join("escape.md");
    std::os::unix::fs::symlink(&foreign, &alias).unwrap();
    let link = |binding: &Binding, file: &Path| {
        pi_session_grouping::link_brief(Path::new(&binding.transcript), &workspace, file, false)
    };
    let projected = |binding: &Binding| {
        pi_session_grouping::linked_brief_path(Path::new(&binding.transcript), &workspace)
    };
    let a = fixture.open("a", Some(PiSessionDisplayType::Epic), false);
    let b = fixture.open("b", Some(PiSessionDisplayType::Epic), false);
    let plain = fixture.open("plain", Some(PiSessionDisplayType::Other), false);
    assert!(link(&plain, &first).unwrap_err().contains("epic assistant"));
    assert!(link(&a, &first).unwrap_err().contains("session-epic"));
    fixture.attach("a", &a, "E0001").unwrap();
    fixture.attach("b", &b, "E0001").unwrap();
    assert_eq!(link(&a, &first).unwrap(), Some(first.clone()));
    assert_eq!(projected(&b), None);
    for (path, message) in [
        (directory.join("missing.md"), "existing file"),
        (nested, "directly inside"),
        (foreign, "directly inside"),
        (alias, "directly inside"),
        (text, "directly inside"),
    ] {
        assert!(link(&a, &path).unwrap_err().contains(message));
        assert_eq!(projected(&a), Some(first.clone()));
    }
    assert_eq!(link(&b, &first).unwrap(), Some(first.clone()));
    assert_eq!(link(&a, &second).unwrap(), Some(second.clone()));
    assert_eq!(link(&a, &second).unwrap(), Some(second.clone()));
    assert_eq!(projected(&a), Some(second.clone()));
    assert_eq!(projected(&b), Some(first.clone()));
    fs::remove_file(&second).unwrap();
    assert_eq!(projected(&a), Some(second));

    let duty = fixture.open("duty", Some(PiSessionDisplayType::Duty), false);
    fixture.assign("duty", "E0001");
    let page = make(directory.join("duty.md"));
    let on_duty = |file: &Path| {
        pi_session_grouping::link_brief(Path::new(&duty.transcript), &workspace, file, true)
    };
    assert!(link(&duty, &page).unwrap_err().contains("duty session"));
    assert_eq!(projected(&duty), None);
    assert!(
        on_duty(&workspace.join("epics/E0002-other/briefs/other.md"))
            .unwrap_err()
            .contains("directly inside")
    );
    assert_eq!(on_duty(&page).unwrap(), Some(page.clone()));
    assert_eq!(projected(&duty), Some(page));
    assert!(pi_session_grouping::link_brief(
        Path::new(&plain.transcript),
        &workspace,
        &first,
        true
    )
    .unwrap_err()
    .contains("duty session"));
    let renamed = workspace.join("epics/E0001-renamed");
    fs::rename(epic, &renamed).unwrap();
    assert_eq!(projected(&b), Some(renamed.join("briefs/first.md")));
    fixture.close();
}
