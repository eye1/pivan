use super::events::{self, EventLoopEmitter, PendingFileEditMap, ToolCallAccumulator};
use super::measurement_storage::elapsed_ms;
use super::wire::terminal_error_message_from_stderr_line;
use super::{
    connection_recovery, measurement, measurement_storage, ownership, recovery, task_watch,
    PiRpcSessionHandle,
};
use crate::workspace_ops::current_workspace_root;
use pivan_application::pi_live::{self, EventSink, LiveStream, StreamItem};
use pivan_domain::pi_live::PiRpcEvent;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::ChildStdin;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, Runtime};

pub(super) struct NativeInstallation<R: Runtime> {
    pub(super) read_cwd: PathBuf,
    pub(super) tool_boundary_guard:
        Arc<Mutex<crate::tool_boundary_guard::SessionToolBoundaryGuard>>,
    pub(super) recovery: recovery::Shared,
    pub(super) child: std::process::Child,
    pub(super) ownership: Option<Arc<ownership::Ownership>>,
    pub(super) app_handle: AppHandle<R>,
    pub(super) state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    pub(super) numeric_id: u32,
    pub(super) shell_context_path: Option<PathBuf>,
    pub(super) session_id: String,
    pub(super) session_prompt: Option<String>,
    pub(super) pipes: Option<(
        Option<ChildStdin>,
        std::process::ChildStdout,
        std::process::ChildStderr,
    )>,
}

impl<R: Runtime> pi_live::ProcessInstallation for NativeInstallation<R> {
    fn capture(&mut self) -> Result<(), String> {
        let stdin = self
            .child
            .stdin
            .take()
            .ok_or("Failed to capture pi stdin")?;
        let stdout = self
            .child
            .stdout
            .take()
            .ok_or("Failed to capture pi stdout")?;
        let stderr = self
            .child
            .stderr
            .take()
            .ok_or("Failed to capture pi stderr")?;
        self.pipes = Some((Some(stdin), stdout, stderr));
        Ok(())
    }

    fn register(&mut self) -> Result<(), String> {
        let stdin = self
            .pipes
            .as_mut()
            .and_then(|pipes| pipes.0.take())
            .ok_or("Failed to capture pi stdin")?;
        register_session_handle(
            &self.session_id,
            &self.state,
            stdin,
            self.child.id(),
            self.shell_context_path.take(),
        )?;
        if let Some(handle) = self
            .state
            .lock()
            .map_err(|error| error.to_string())?
            .get_mut(&self.session_id)
        {
            handle.ownership = self.ownership.clone();
            handle.recovery = self.recovery.clone();
            handle.tool_boundary_guard = Some(self.tool_boundary_guard.clone());
        }
        Ok(())
    }

    fn stop(&mut self) {
        stop_child(&mut self.child);
    }

    fn start_workers(self) {
        let Self {
            mut child,
            app_handle,
            state,
            numeric_id,
            session_id,
            session_prompt,
            pipes,
            ownership,
            recovery,
            read_cwd,
            ..
        } = self;
        let Some((_, stdout, stderr)) = pipes else {
            return;
        };
        let mut emitter = EventLoopEmitter::new(app_handle, session_id.clone(), numeric_id);
        emitter.recovery = recovery;
        emitter.read_cwd = Some(read_cwd);
        let state_clone = state.clone();
        let stderr_emitter = emitter.clone();
        let initial_prompt_emitter = emitter.clone();

        std::thread::spawn(move || {
            run_stderr_event_loop(BufReader::new(stderr), stderr_emitter);
        });

        std::thread::spawn(move || {
            let _ownership = ownership;
            run_stdout_event_loop(&mut child, stdout, emitter, state_clone);
        });

        if let Some(prompt) = session_prompt {
            spawn_initial_prompt_sender(&session_id, &prompt, state, initial_prompt_emitter);
        }
    }
}

pub(super) fn register_session_handle(
    session_id: &str,
    state: &Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    stdin: ChildStdin,
    child_pid: u32,
    shell_context_path: Option<PathBuf>,
) -> Result<(), String> {
    let mut sessions = state
        .lock()
        .map_err(|error| format!("Lock error: {error}"))?;
    if sessions.contains_key(session_id) {
        return Err(format!("RPC session {session_id} is already registered"));
    }
    sessions.insert(
        session_id.to_string(),
        PiRpcSessionHandle {
            tool_boundary_guard: None,
            recovery: Default::default(),
            stdin,
            child_pid,
            ownership: None,
            shell_context_path,
            task_created_channel: None,
            resource_lease: None,
            successor_channel: None,
            start_channel: None,
            delegation: Default::default(),
            task_path: None,
            notification: Default::default(),
            task_watch: Default::default(),
            guided_images: None,
            prompt_images: Default::default(),
            chat_files: Default::default(),
        },
    );
    Ok(())
}

pub(super) fn run_stderr_event_loop<R: Runtime>(
    stderr: impl BufRead,
    emitter: EventLoopEmitter<R>,
) {
    let mut reader = stderr;
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                if let Some(message) = terminal_error_message_from_stderr_line(&line) {
                    emitter.handle_progress("stderr_error".into(), message);
                }
            }
        }
    }
}

pub(super) fn run_stdout_event_loop<R: Runtime>(
    child: &mut std::process::Child,
    stdout: impl Read,
    emitter: EventLoopEmitter<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
) {
    let measurement_clock = std::time::Instant::now();
    let measurement_emitter = emitter.clone();
    let measurements = measurement_storage::StoredMeasurements::new(
        emitter
            .app
            .path()
            .app_data_dir()
            .ok()
            .map(|root| root.join("response-measurements/v1")),
        current_workspace_root().ok(),
        measurement_clock,
        move |measurement| {
            measurement_emitter.emit(
                "pi-rpc:progress",
                events::PiRpcEventPayload {
                    session_id: measurement_emitter.sid.clone(),
                    event_type: Some("response_measurement".into()),
                    measurement: Some(measurement),
                    ..Default::default()
                },
            )
        },
    );
    pi_live::run(&mut NativeLiveStream {
        child,
        reader: measurement::ReceiptReader::new(stdout, move || elapsed_ms(measurement_clock)),
        emitter,
        state,
        line: String::new(),
        measurements,
        tool_call_acc: HashMap::new(),
        pending_file_edits: HashMap::new(),
    });
}

pub(super) struct NativeLiveStream<'a, R: Runtime, B: Read, C: FnMut() -> u64> {
    pub(super) child: &'a mut std::process::Child,
    pub(super) reader: measurement::ReceiptReader<B, C>,
    pub(super) emitter: EventLoopEmitter<R>,
    pub(super) state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    pub(super) line: String,
    pub(super) measurements: measurement_storage::StoredMeasurements,
    pub(super) tool_call_acc: ToolCallAccumulator,
    pub(super) pending_file_edits: PendingFileEditMap,
}

impl<R: Runtime, B: Read, C: FnMut() -> u64> EventSink for NativeLiveStream<'_, R, B, C> {
    fn publish(&mut self, event: PiRpcEvent) {
        let mut grant_end = None;
        if let PiRpcEvent::Response {
            id,
            command,
            success,
            data,
            ..
        } = &event
        {
            if let Ok(mut sessions) = self.state.lock() {
                if let Some(handle) = sessions
                    .get_mut(&self.emitter.sid)
                    .filter(|handle| handle.child_pid == self.child.id())
                {
                    handle
                        .chat_files
                        .observe(command, id.as_ref(), *success, data);
                    let changed = *success
                        && data.get("cancelled").and_then(serde_json::Value::as_bool) != Some(true);
                    grant_end =
                        handle
                            .task_watch
                            .finish_identity_grant_end(command, id.as_ref(), changed);
                }
            }
        }
        self.emitter
            .handle_event(event, &mut self.tool_call_acc, &mut self.pending_file_edits);
        if let Some(reason) = grant_end {
            super::task_watch::diagnostic(&self.emitter, &self.emitter.sid, reason.notice().into());
        }
    }
    fn status(&mut self, status: &str) {
        self.emitter.emit_status(status);
    }
}

impl<R: Runtime, B: Read, C: FnMut() -> u64> LiveStream for NativeLiveStream<'_, R, B, C> {
    fn next(&mut self) -> Result<StreamItem, String> {
        self.read_next()
    }

    fn eof_failure(&mut self) -> Option<String> {
        let identity = self
            .state
            .lock()
            .ok()?
            .get(&self.emitter.sid)?
            .recovery
            .clone();
        let interrupted = identity
            .lock()
            .is_ok_and(|live| live.connection.interrupted());
        let exit = self.child.try_wait().ok().flatten();
        if !interrupted && exit.is_some_and(|status| status.success()) {
            return None;
        }
        let reason = exit
            .map(|status| format!("Pi RPC process exited: {status}"))
            .unwrap_or_else(|| "Pi RPC output closed unexpectedly".to_string());
        Some(if interrupted {
            format!("{reason}. {}", connection_recovery::FALLBACK)
        } else {
            reason
        })
    }

    fn settle_start(&mut self, cancelled: bool) -> Result<(), String> {
        if self
            .state
            .lock()
            .map_err(|e| e.to_string())?
            .get(&self.emitter.sid)
            .is_some_and(|h| h.notification.notification_turn || h.task_watch.event_only())
        {
            return Ok(());
        }
        let channel = self.state.lock().ok().and_then(|sessions| {
            sessions
                .get(&self.emitter.sid)
                .and_then(|handle| handle.start_channel.clone())
        });
        if let Some(channel) = channel {
            channel
                .lock()
                .map_err(|error| error.to_string())?
                .settle(cancelled)?;
        }
        if !cancelled {
            self.begin_auto_continue();
        }
        Ok(())
    }

    fn settle_successor(&mut self, cancelled: bool) -> Result<(), String> {
        if let Some(handle) = self
            .state
            .lock()
            .map_err(|e| e.to_string())?
            .get_mut(&self.emitter.sid)
        {
            let event_only =
                handle.notification.notification_turn || handle.task_watch.event_only();
            if handle.notification.notification_turn || handle.task_watch.injected_turn() {
                handle.notification.notification_turn = false;
                handle.notification.busy = false;
                if let Ok(mut recovery) = handle.recovery.lock() {
                    recovery.auto_continue.take_ready();
                }
            }
            if event_only {
                return Ok(());
            }
        }
        let channel = self.state.lock().ok().and_then(|sessions| {
            sessions
                .get(&self.emitter.sid)
                .and_then(|handle| handle.successor_channel.clone())
        });
        if let Some(channel) = channel {
            crate::task_successor::settle(&channel, Some(&self.emitter.sid), cancelled)?;
        }
        Ok(())
    }

    fn settled(&mut self, outcome: pi_live::Settlement) {
        self.settle_task_watch(outcome);
    }

    fn remove_session(&mut self) {
        remove_session_handle(&self.state, &self.emitter.sid);
    }
    fn stop_process(&mut self) {
        stop_child(self.child);
    }
}

pub(super) fn remove_session_handle(
    state: &Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    session_id: &str,
) {
    if let Ok(mut sessions) = state.lock() {
        sessions.remove(session_id);
    }
}

pub(super) fn stop_child(child: &mut std::process::Child) {
    crate::child_process::reap(child, true, "pi-rpc").ok();
}

#[cfg(unix)]
pub(super) fn signal_child_process(pid: u32) {
    let _ = unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) };
}

#[cfg(not(unix))]
pub(super) fn signal_child_process(_pid: u32) {}

fn spawn_initial_prompt_sender<R: Runtime>(
    session_id: &str,
    prompt: &str,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    emitter: EventLoopEmitter<R>,
) {
    let sid = session_id.to_string();
    let prompt_owned = prompt.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        if let Ok(mut sessions) = state.lock() {
            if let Some(handle) = sessions.get_mut(&sid) {
                handle.task_watch.startup_input_sent();
                if let Err(error) = handle.send_prompt(&prompt_owned, &[]) {
                    emitter.handle_error(format!("Failed to send initial prompt: {error}"), false);
                }
            }
        }
        task_watch::schedule(&state, &emitter, &sid);
    });
}
