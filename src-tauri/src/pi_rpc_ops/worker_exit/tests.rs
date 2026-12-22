use super::{
    super::live_process::{register_session_handle, run_stdout_event_loop, stop_child},
    track_work,
};
use crate::{
    keep_awake::tests::TestHold,
    pi_rpc_ops::{events::EventLoopEmitter, recovery, RpcGlobalState},
};
use pivan_domain::keep_awake::Notice;
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, BufReader, Read},
    process::{Child, Command, Stdio},
    sync::mpsc,
    time::Duration,
};
use tauri::{
    test::{mock_app, MockRuntime},
    Manager,
};

struct Fixture {
    app: tauri::App<MockRuntime>,
    recovery: recovery::Shared,
    hold: TestHold,
    child: Child,
}

impl Fixture {
    fn new(mut child: Child) -> Self {
        let (hold, service) = TestHold::new();
        let app = mock_app();
        app.manage(service);
        app.manage(RpcGlobalState::new());
        let state = app.state::<RpcGlobalState>();
        let pid = child.id();
        register_session_handle("rpc", &state.0, child.stdin.take().unwrap(), pid, None).unwrap();
        let recovery = state.0.lock().unwrap()["rpc"].recovery.clone();
        track_work(&child, &recovery, app.handle());
        Self {
            app,
            recovery,
            hold,
            child,
        }
    }

    fn cat() -> Self {
        Self::new(
            Command::new("/bin/cat")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .spawn()
                .unwrap(),
        )
    }

    fn send(&mut self, value: Value) {
        self.app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .get_mut("rpc")
            .unwrap()
            .send_raw(&value.to_string())
            .unwrap();
        self.hold.acquired();
    }

    fn event(&self, value: Value) {
        self.recovery
            .lock()
            .unwrap()
            .observe_with_measurement(value, 0, None);
    }

    fn stdout(&mut self, reader: impl Read) {
        let state = self.app.state::<RpcGlobalState>();
        let mut emitter = EventLoopEmitter::new(self.app.handle().clone(), "rpc".into(), 1);
        emitter.recovery = self.recovery.clone();
        run_stdout_event_loop(&mut self.child, reader, emitter, state.0.clone());
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        stop_child(&mut self.child);
    }
}

#[test]
fn rejected_prompt_and_direct_bash_response_end_the_hold_without_agent_settlement() {
    for (command, result, notice) in [
        ("prompt", false, Notice::Stopped),
        ("bash", true, Notice::Finished),
    ] {
        let mut fixture = Fixture::cat();
        fixture.send(json!({"type": command, "id": "request"}));
        fixture.event(
            json!({"type": "response", "command": command, "id": "request", "success": result}),
        );
        fixture.hold.ended(notice);
    }
}

#[test]
fn a_failed_input_write_ends_the_hold_while_the_worker_is_still_alive() {
    let child = Command::new("/bin/sh")
        .args(["-c", "exec 0<&-; printf 'ready\\n'; exec /bin/sleep 30"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut fixture = Fixture::new(child);
    let mut stdout = BufReader::new(fixture.child.stdout.take().unwrap());
    let mut ready = String::new();
    stdout.read_line(&mut ready).unwrap();
    assert_eq!(ready, "ready\n");
    let result = fixture
        .app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .get_mut("rpc")
        .unwrap()
        .send_raw(&json!({"type":"prompt", "id":"broken-pipe", "message":"fixture"}).to_string());
    assert!(result.unwrap_err().contains("Failed to write to pi stdin"));
    assert!(fixture.child.try_wait().unwrap().is_none());
    fixture.hold.acquired();
    fixture.hold.ended(Notice::Stopped);
}

#[test]
fn explicit_stop_and_close_end_the_hold() {
    let mut fixture = Fixture::cat();
    fixture.send(json!({"type": "prompt"}));
    fixture.event(json!({"type": "response", "command": "prompt", "success": true, "data": {"disposition": "started"}}));
    fixture.event(json!({"type": "agent_start"}));
    fixture.event(json!({"type": "agent_settled", "aborted": true}));
    fixture.hold.ended(Notice::Stopped);

    let mut fixture = Fixture::cat();
    fixture.send(json!({"type": "prompt"}));
    crate::transport::pi_rpc::pi_rpc_close_session_inner(
        "rpc".into(),
        fixture.app.handle().clone(),
        fixture.app.state(),
    )
    .unwrap();
    fixture.hold.ended(Notice::Stopped);
}

#[test]
fn a_dialog_or_questionnaire_wins_over_the_active_turn() {
    for question in [
        json!({"type":"ui_prompt_start"}),
        json!({"type":"message_end", "message":{"role":"assistant", "content":[{"type":"text", "text":"```json\n{\"type\":\"pivan-questionnaire\"}\n```"}]}}),
    ] {
        let mut fixture = Fixture::cat();
        fixture.send(json!({"type": "prompt"}));
        fixture.event(json!({"type": "response", "command": "prompt", "success": true, "data": {"disposition": "started"}}));
        fixture.event(json!({"type": "agent_start"}));
        fixture.event(question);
        fixture.hold.ended(Notice::Waiting(1));
    }
}

#[test]
fn output_eof_and_read_failure_end_the_hold() {
    struct FailedRead;
    impl Read for FailedRead {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::Error::other("fixture read failure"))
        }
    }
    for reader in [Box::new(io::empty()) as Box<dyn Read>, Box::new(FailedRead)] {
        let mut fixture = Fixture::cat();
        fixture.send(json!({"type": "prompt"}));
        fixture.stdout(reader);
        assert!(fixture
            .app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .is_empty());
        fixture.hold.ended(Notice::Stopped);
    }
}

#[test]
fn worker_exit_ends_the_hold_even_while_a_descendant_keeps_stdout_open() {
    let child = Command::new("/bin/sh")
        .args([
            "-c",
            "exec 3<&0; /bin/cat <&3 & printf 'ready\\n'; exec /bin/sleep 30",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut fixture = Fixture::new(child);
    let mut stdout = BufReader::new(fixture.child.stdout.take().unwrap());
    let mut ready = String::new();
    stdout.read_line(&mut ready).unwrap();
    assert_eq!(ready, "ready\n");
    fixture.send(json!({"type": "prompt"}));
    fixture.child.kill().unwrap();
    fixture.child.wait().unwrap();
    let (done, eof) = mpsc::channel();
    let reader = std::thread::spawn(move || done.send(stdout.read_to_end(&mut Vec::new())).ok());
    fixture.hold.ended(Notice::Stopped);
    assert!(matches!(
        eof.recv_timeout(Duration::from_millis(100)),
        Err(mpsc::RecvTimeoutError::Timeout)
    ));
    fixture
        .app
        .state::<RpcGlobalState>()
        .0
        .lock()
        .unwrap()
        .remove("rpc");
    eof.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
    reader.join().unwrap();
}
