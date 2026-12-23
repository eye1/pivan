use super::*;
use crate::{
    pi_rpc_ops::{live_process::register_session_handle, recovery::LiveRecovery, RpcGlobalState},
    test_support::{env_guard, IsolatedWorkspaceRootGuard},
};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::{
    test::{mock_builder, mock_context, noop_assets},
    Listener, Manager,
};

#[test]
fn an_epic_assistant_attaches_its_epic_once_and_reports_only_a_saved_result() {
    let _env = env_guard();
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let _workspace = IsolatedWorkspaceRootGuard::set(&workspace, &workspace);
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
    let state = app.state::<RpcGlobalState>();
    let emitted = Arc::new(Mutex::new(Vec::<Value>::new()));
    let seen = emitted.clone();
    app.listen("pi-rpc:session-epic", move |event| {
        seen.lock()
            .unwrap()
            .push(serde_json::from_str(event.payload()).unwrap());
    });
    let mut children = Vec::new();
    let mut open = |sid: &str, role: Option<PiSessionDisplayType>, written_late: bool| {
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let context = workspace.join(format!("{sid}.sh"));
        register_session_handle(
            sid,
            &state.0,
            child.stdin.take().unwrap(),
            child.id(),
            Some(context),
        )
        .unwrap();
        children.push(child);
        let transcript = workspace.join(format!("{sid}.jsonl"));
        let header = json!({"type":"session", "id":sid, "cwd":workspace});
        if !written_late {
            fs::write(&transcript, format!("{header}\n")).unwrap();
        }
        let mut recovery = LiveRecovery::new(workspace.to_str().unwrap().into(), 1, None);
        recovery.capture_launch_display(role, None);
        recovery.command(&json!({"type":"get_state", "id":"start"}));
        recovery.observe_with_measurement(
            json!({"type":"response", "command":"get_state", "id":"start", "success":true,
                "data":{"sessionFile":transcript}}),
            0,
            None,
        );
        if written_late {
            fs::write(&transcript, format!("{header}\n")).unwrap();
        }
        state.0.lock().unwrap().get_mut(sid).unwrap().recovery = Arc::new(Mutex::new(recovery));
        Binding {
            workspace: workspace.to_str().unwrap().into(),
            transcript: transcript.to_str().unwrap().into(),
            store: workspace.join("store.json"),
        }
    };
    let attach_epic = |sid: &str, binding: &Binding, epic: &str| {
        attach(
            &state.0,
            &EventLoopEmitter::new(app.handle().clone(), sid.into(), 1),
            binding,
            epic,
        )
    };
    let saved = |binding: &Binding| {
        let saved = read_saved(binding).unwrap().unwrap();
        (saved.display_type, saved.epic_id)
    };
    let attached = |epic: &str| (Some(PiSessionDisplayType::Epic), Some(epic.to_owned()));

    let fresh = open("fresh", Some(PiSessionDisplayType::Epic), true);
    let receipt = attach_epic("fresh", &fresh, "E0001").unwrap();
    assert_eq!(
        receipt,
        json!({"status":"ok", "epicId":"E0001", "epicPath":workspace.join("epics/E0001-demo")})
    );
    assert_eq!(saved(&fresh), attached("E0001"));
    assert!(fs::read_to_string(workspace.join("fresh.sh"))
        .unwrap()
        .contains("E0001-demo"));
    assert_eq!(
        emitted.lock().unwrap().as_slice(),
        [json!({"sessionId":"fresh", "epicId":"E0001"})]
    );
    assert_eq!(attach_epic("fresh", &fresh, "E0001").unwrap(), receipt);
    let moved = attach_epic("fresh", &fresh, "E0002").unwrap_err();
    assert!(moved.contains("already the assistant of E0001"), "{moved}");

    let first_run = open("resumed", Some(PiSessionDisplayType::Epic), false);
    state.0.lock().unwrap().remove("resumed");
    let resumed = open("resumed", None, false);
    assert_eq!(saved(&first_run), (Some(PiSessionDisplayType::Epic), None));
    assert!(attach_epic("resumed", &resumed, "E0009").is_err());
    attach_epic("resumed", &resumed, "E0002").unwrap();
    assert_eq!(saved(&resumed), attached("E0002"));

    let other = open("plain", Some(PiSessionDisplayType::Other), false);
    assert!(attach_epic("plain", &other, "E0001").is_err());
    assert_eq!(saved(&other), (Some(PiSessionDisplayType::Other), None));

    let blocked = open("blocked", Some(PiSessionDisplayType::Epic), false);
    let groups = crate::pi_history::pi_agent_dir().join("pivan-session-groups");
    let writable = fs::metadata(&groups).unwrap().permissions();
    fs::set_permissions(&groups, fs::Permissions::from_mode(0o500)).unwrap();
    let refused = attach_epic("blocked", &blocked, "E0001");
    fs::set_permissions(&groups, writable).unwrap();
    assert!(refused.unwrap_err().contains("could not save"));
    assert_eq!(saved(&blocked), (Some(PiSessionDisplayType::Epic), None));
    assert_eq!(emitted.lock().unwrap().len(), 3);

    state.0.lock().unwrap().clear();
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
}
