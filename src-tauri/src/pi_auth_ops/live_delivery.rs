use super::{PiAuthRunningOperation, PI_AUTH_EVENT_NAME};
use pivan_application::pi_auth::Events;
use serde_json::Value as JsonValue;
use std::io::Write;
use tauri::{AppHandle, Emitter, Runtime};

impl PiAuthRunningOperation {
    pub(super) fn cancel_helper(&self) {
        if let Ok(mut stdin) = self.stdin.lock() {
            let sent = stdin.write_all(b"{\"kind\":\"cancel\"}\n");
            let flushed = stdin.flush();
            if let Err(error) = sent.and(flushed) {
                if error.kind() != std::io::ErrorKind::BrokenPipe {
                    eprintln!(
                        "[pi-auth] Could not send cancel request: {:?}",
                        error.kind()
                    );
                }
            }
        }
        if let Ok(mut child) = self.child.lock() {
            crate::child_process::stop(&mut child, "pi-auth").ok();
        }
    }
}

pub(super) struct TauriAuthEvents<R: Runtime>(pub(super) AppHandle<R>);
impl<R: Runtime> Events for TauriAuthEvents<R> {
    fn emit(&self, operation_id: &str, event: JsonValue) {
        if self
            .0
            .emit(
                PI_AUTH_EVENT_NAME,
                serde_json::json!({ "operationId": operation_id, "event": event }),
            )
            .is_err()
        {
            eprintln!("[pi-auth] Could not emit authentication event");
        }
    }
}
