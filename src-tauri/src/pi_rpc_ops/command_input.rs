use super::{commands, pi_live, JsonValue, Path, PiRpcSessionHandle};
use pivan_domain::pi_live::{model_refresh, task_watch::coordinator_notice::GrantEnd};

impl PiRpcSessionHandle {
    pub(crate) fn send_raw(&mut self, json: &str) -> Result<(), String> {
        let val: JsonValue =
            serde_json::from_str(json).map_err(|e| format!("Invalid JSON: {e}"))?;
        let cmd_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if cmd_type == model_refresh::REQUEST {
            return self.write_stdin(&model_refresh::probe(&val)?.to_string());
        }
        if matches!(cmd_type, "switch_session" | "resume_session") {
            if let Some(owner) = &self.ownership {
                owner.transcript(Path::new(
                    val.get("sessionPath")
                        .and_then(JsonValue::as_str)
                        .unwrap_or(""),
                ))?;
            }
        }
        let was_busy = self.notification.busy;
        self.notification.command(&val);
        let identity = commands::identity_wire_kind(cmd_type);
        let ended = identity.is_some() && self.task_watch.clear_operator_grant();
        if cmd_type == "abort" {
            self.task_watch.revoke_operator(GrantEnd::Stop);
        }
        let change = ended.then(|| {
            let reason = if cmd_type == "resume_session" {
                GrantEnd::Reopened
            } else {
                GrantEnd::ConversationChanged
            };
            (val.get("id").cloned(), reason)
        });
        let result = pi_live::send(
            commands::intent(cmd_type),
            &mut NativeCommand {
                handle: self,
                json,
                value: val,
                was_busy,
            },
        );
        if result.is_err() && ended {
            self.task_watch.announce_grant_end(GrantEnd::Ended);
        }
        result?;
        if let Some(kind) = identity {
            if let Some((id, reason)) = change {
                self.task_watch.defer_identity_grant_end(kind, id, reason);
            }
            self.task_watch.leaving(matches!(kind, "fork" | "clone"));
            self.delegation.sent(kind);
        }
        Ok(())
    }
}

struct NativeCommand<'a> {
    handle: &'a mut PiRpcSessionHandle,
    json: &'a str,
    value: JsonValue,
    was_busy: bool,
}

impl pi_live::CommandChannel for NativeCommand<'_> {
    fn cancel_successor(&mut self) -> Result<(), String> {
        self.handle.cancel_successor()
    }
    fn invalidate_start(&mut self) -> Result<(), String> {
        if let Some(channel) = &self.handle.start_channel {
            channel
                .lock()
                .map_err(|error| error.to_string())?
                .invalidate();
        }
        Ok(())
    }
    fn invalidate_creation(&mut self) -> Result<(), String> {
        self.handle.guided_images = None;
        self.handle.prompt_images = Default::default();
        if let Some(channel) = &self.handle.task_created_channel {
            channel
                .lock()
                .map_err(|error| error.to_string())?
                .invalidate()?;
        }
        Ok(())
    }
    fn write(&mut self) -> Result<(), String> {
        let encoded = commands::encode(self.json, &self.value)?;
        if let Ok(mut recovery) = self.handle.recovery.lock() {
            recovery.command(&self.value);
        }
        if let Some(kind) = self
            .value
            .get("type")
            .and_then(JsonValue::as_str)
            .and_then(commands::identity_wire_kind)
        {
            self.handle
                .chat_files
                .begin_reset(kind, self.value.get("id").cloned());
        }
        self.handle
            .write_run_input(&self.value, &encoded, self.was_busy)
            .inspect_err(|_| {
                if let Ok(mut recovery) = self.handle.recovery.lock() {
                    recovery.work_write_failed(&self.value);
                }
            })
    }
}
