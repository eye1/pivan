use super::{commands, pi_live, JsonValue, Path, PiRpcSessionHandle};
use pivan_domain::pi_live::model_refresh;

impl PiRpcSessionHandle {
    pub(crate) fn send_raw(&mut self, json: &str) -> Result<(), String> {
        let val: JsonValue =
            serde_json::from_str(json).map_err(|e| format!("Invalid JSON: {e}"))?;
        let cmd_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if self.task_watch.launch_model_pending
            && !cmd_type.starts_with("get_")
            && !matches!(
                cmd_type,
                "set_session_name" | "set_model" | "set_thinking_level"
            )
        {
            return Err("Input is withheld until the requested launch model is confirmed".into());
        }
        if cmd_type == "prompt" {
            self.task_watch.startup_input_sent();
        }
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
        self.notification.command(&val);
        let identity = commands::identity_wire_kind(cmd_type);
        pi_live::send(
            commands::intent(cmd_type),
            &mut NativeCommand {
                handle: self,
                json,
                value: val,
            },
        )?;
        if let Some(kind) = identity {
            self.task_watch.leaving(matches!(kind, "fork" | "clone"));
            self.delegation.sent(kind);
        }
        Ok(())
    }

    /// Writes input that starts work. Connection recovery and work tracking see it
    /// first, whether the operator or Pivan sent it.
    pub(super) fn write_input(&mut self, value: &JsonValue, encoded: &str) -> Result<(), String> {
        if let Ok(mut recovery) = self.recovery.lock() {
            recovery.command(value);
        }
        self.write_stdin(encoded).inspect_err(|_| {
            if let Ok(mut recovery) = self.recovery.lock() {
                recovery.work_write_failed(value);
            }
        })
    }
}

struct NativeCommand<'a> {
    handle: &'a mut PiRpcSessionHandle,
    json: &'a str,
    value: JsonValue,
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
        self.handle.write_input(&self.value, &encoded)
    }
}
