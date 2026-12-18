use super::RpcGlobalState;
use crate::pi_attachments::drop_files::{DropFiles, StageResult, MAX_DROP_ITEMS};
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};
use tauri::{DragDropEvent, Emitter, Manager, PhysicalPosition, Runtime, Webview, WebviewEvent};

static NEXT_TICKET: AtomicU64 = AtomicU64::new(1);
const EXPIRED: &str = "This file drop is no longer available. Drop the files again.";

#[derive(Default)]
pub(crate) struct SessionDropFiles {
    current: Arc<DropFiles>,
    resets: Vec<(&'static str, Option<Value>)>,
    uncertain_reset: bool,
}

impl SessionDropFiles {
    pub(crate) fn current(&self) -> Result<&Arc<DropFiles>, String> {
        if self.resets.is_empty() && !self.uncertain_reset {
            Ok(&self.current)
        } else {
            Err("The AI session is changing. Try again after it connects.".into())
        }
    }

    pub(crate) fn release(&self, ids: &[String]) -> Result<(), String> {
        self.current.release(ids)
    }

    pub(super) fn begin_reset(&mut self, kind: &'static str, id: Option<Value>) {
        if self.resets.len() < 8 {
            self.resets.push((kind, id));
        } else {
            self.uncertain_reset = true;
        }
    }

    pub(super) fn observe(
        &mut self,
        command: &str,
        id: Option<&Value>,
        success: bool,
        data: &Value,
    ) {
        if let Some(position) = self
            .resets
            .iter()
            .position(|(kind, sent)| *kind == command && sent.as_ref() == id)
        {
            self.resets.remove(position);
            if success && data["cancelled"] != true {
                self.current = Arc::default();
            }
            return;
        }
        self.current
            .observe_reply(command, id.and_then(Value::as_str), success, data);
    }
}

struct Target {
    token: String,
    session_id: String,
    files: Weak<DropFiles>,
}

struct Ticket {
    token: String,
    created: Instant,
    paths: Vec<PathBuf>,
    truncated: bool,
}

#[derive(Default)]
struct Ingress {
    target: Option<Target>,
    ticket: Option<Ticket>,
}

#[derive(Default)]
pub(crate) struct DropIngress(Mutex<Ingress>);

#[derive(Clone, Serialize)]
struct DropNotice {
    ticket: String,
    target: String,
    position: PhysicalPosition<f64>,
}

impl DropIngress {
    pub(crate) fn target(
        &self,
        rpc: &RpcGlobalState,
        token: String,
        session_id: Option<String>,
    ) -> Result<(), String> {
        if token.len() > 64
            || token.is_empty()
            || !token
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        {
            return Err("Invalid drop target".into());
        }
        let mut ingress = self
            .0
            .lock()
            .map_err(|error| format!("Drop target unavailable: {error}"))?;
        if let Some(session_id) = session_id {
            let sessions = rpc
                .0
                .lock()
                .map_err(|error| format!("Drop target unavailable: {error}"))?;
            let files = sessions
                .get(&session_id)
                .ok_or(EXPIRED)?
                .chat_files
                .current()?;
            ingress.target = Some(Target {
                token,
                session_id,
                files: Arc::downgrade(files),
            });
        } else if ingress
            .target
            .as_ref()
            .is_some_and(|target| target.token == token)
        {
            ingress.target = None;
        } else {
            return Ok(());
        }
        ingress.ticket = None;
        Ok(())
    }

    fn record(&self, paths: &[PathBuf], position: PhysicalPosition<f64>) -> Option<DropNotice> {
        let mut ingress = self.0.lock().ok()?;
        let target = ingress.target.as_ref()?.token.clone();
        let ticket = NEXT_TICKET.fetch_add(1, Ordering::Relaxed).to_string();
        ingress.ticket = Some(Ticket {
            token: ticket.clone(),
            created: Instant::now(),
            paths: paths.iter().take(MAX_DROP_ITEMS).cloned().collect(),
            truncated: paths.len() > MAX_DROP_ITEMS,
        });
        Some(DropNotice {
            ticket,
            target,
            position,
        })
    }

    pub(crate) fn claim(
        &self,
        rpc: &RpcGlobalState,
        ticket: &str,
        target: &str,
    ) -> Result<DropClaim, String> {
        let mut ingress = self
            .0
            .lock()
            .map_err(|error| format!("Drop ticket unavailable: {error}"))?;
        if !ingress.ticket.as_ref().is_some_and(|saved| {
            saved.token == ticket && saved.created.elapsed() <= Duration::from_secs(5)
        }) {
            return Err(EXPIRED.into());
        }
        let target = ingress
            .target
            .as_ref()
            .filter(|saved| saved.token == target)
            .ok_or(EXPIRED)?;
        let sessions = rpc
            .0
            .lock()
            .map_err(|error| format!("Drop session unavailable: {error}"))?;
        let handle = sessions.get(&target.session_id).ok_or(EXPIRED)?;
        let files = handle.chat_files.current()?;
        if !Weak::ptr_eq(&target.files, &Arc::downgrade(files)) {
            return Err(EXPIRED.into());
        }
        let strict = handle.strict_tool_boundary();
        let Ticket {
            paths, truncated, ..
        } = ingress.ticket.take().ok_or(EXPIRED)?;
        Ok(DropClaim {
            files: Arc::clone(files),
            paths,
            truncated,
            strict,
        })
    }
}

pub(crate) struct DropClaim {
    files: Arc<DropFiles>,
    paths: Vec<PathBuf>,
    truncated: bool,
    strict: bool,
}

impl DropClaim {
    pub(crate) fn stage(self) -> Result<StageResult, String> {
        self.files.stage(self.paths, self.truncated, self.strict)
    }
}

pub(crate) fn on_webview_event<R: Runtime>(webview: &Webview<R>, event: &WebviewEvent) {
    if webview.label() != "main" {
        return;
    }
    if let WebviewEvent::DragDrop(DragDropEvent::Drop { paths, position }) = event {
        publish_drop(webview, paths, *position);
    }
}

pub(crate) fn publish_drop<R: Runtime>(
    webview: &Webview<R>,
    paths: &[PathBuf],
    position: PhysicalPosition<f64>,
) {
    if let Some(notice) = webview.state::<DropIngress>().record(paths, position) {
        if webview
            .emit_to(
                tauri::EventTarget::webview(webview.label()),
                "pi-chat-drop",
                notice,
            )
            .is_err()
        {
            eprintln!("[chat-drop] Could not notify the composer of a local drop");
        }
    }
}
