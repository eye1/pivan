use super::wire::{
    is_skipped_event, jsonl_record_without_delimiter, map_raw_event, map_response_event,
};
use super::{
    connection_recovery, current_workspace_root, delegation, live_process::NativeLiveStream,
    model_refresh,
};
use pivan_application::pi_live::StreamItem;
use serde_json::Value as JsonValue;
use std::{io::Read, path::Path};
use tauri::Runtime;

impl<R: Runtime, B: Read, C: FnMut() -> u64> NativeLiveStream<'_, R, B, C> {
    pub(super) fn read_next(&mut self) -> Result<StreamItem, String> {
        self.line.clear();
        match self.reader.read_line(&mut self.line) {
            Ok((0, _)) => Ok(StreamItem::Eof),
            Ok((_, received_ms)) => {
                if let Ok(mut value) = serde_json::from_str::<JsonValue>(&self.line) {
                    #[cfg(debug_assertions)]
                    if value.get("type").and_then(JsonValue::as_str)
                        == Some("pivan_connection_recovery_fixture_hint")
                    {
                        let code = value
                            .get("code")
                            .and_then(JsonValue::as_u64)
                            .and_then(|code| u32::try_from(code).ok())
                            .ok_or("Invalid fixture connection hint")?;
                        connection_recovery::fixture_hint(
                            &self.emitter.app,
                            code,
                            &current_workspace_root()?,
                        )?;
                        return Ok(StreamItem::Skip);
                    }
                    if let Some(item) = model_refresh::intercept(&value, |prompt| {
                        self.state
                            .lock()
                            .map_err(|error| error.to_string())?
                            .get_mut(&self.emitter.sid)
                            .filter(|handle| handle.child_pid == self.child.id())
                            .ok_or("Model reload target is no longer live")?
                            .write_stdin(&prompt.to_string())
                    }) {
                        return Ok(item);
                    }
                    self.measurements.observe_at(&value, received_ms);
                    if value.get("type").and_then(JsonValue::as_str) == Some("response")
                        && value.get("command").and_then(JsonValue::as_str) == Some("get_entries")
                        && value
                            .get("id")
                            .and_then(JsonValue::as_str)
                            .is_some_and(|id| id.starts_with("pivan-recovery-"))
                    {
                        let recovery = self.state.lock().ok().and_then(|sessions| {
                            sessions
                                .get(&self.emitter.sid)
                                .map(|handle| handle.recovery.clone())
                        });
                        if let Some(recovery) = recovery {
                            self.measurements.with_current_snapshot(|snapshot| {
                                if let Ok(mut recovery) = recovery.lock() {
                                    recovery.observe_with_measurement(
                                        value,
                                        self.line.len(),
                                        snapshot,
                                    );
                                }
                            });
                            return Ok(StreamItem::Skip);
                        }
                    }
                    if let Some(item) = self.process_state_and_delegation(&mut value)? {
                        return Ok(item);
                    }
                    if value.get("command").and_then(JsonValue::as_str) == Some("clear_queue")
                        || value.get("type").and_then(JsonValue::as_str) == Some("queue_update")
                    {
                        return Ok(decoded_stream_item(&value.to_string()));
                    }
                }
                Ok(decoded_stream_item(&self.line))
            }
            Err(error) => Err(error.to_string()),
        }
    }

    fn process_state_and_delegation(
        &mut self,
        value: &mut JsonValue,
    ) -> Result<Option<StreamItem>, String> {
        let is_state_response =
            value.get("command").and_then(JsonValue::as_str) == Some("get_state");
        let mut state_response = None;
        let mut settled = None;
        if let Ok(mut sessions) = self.state.lock() {
            if let Some(handle) = sessions.get_mut(&self.emitter.sid) {
                if let (Some((generation, succeeded)), Some(channel)) =
                    (handle.delegation.settled(value), &handle.start_channel)
                {
                    settled = Some(succeeded.then(|| (generation, channel.clone())));
                }
                if value.get("type").and_then(JsonValue::as_str) == Some("response")
                    && value.get("command").and_then(JsonValue::as_str) == Some("get_state")
                    && value.get("success").and_then(JsonValue::as_bool) == Some(true)
                {
                    if let (Some(owner), Some(path)) = (
                        &handle.ownership,
                        value
                            .pointer("/data/sessionFile")
                            .and_then(JsonValue::as_str),
                    ) {
                        owner.transcript(Path::new(path))?;
                    }
                }
                handle.observe_task_watch(&self.emitter, value);
                if is_state_response {
                    state_response = map_response_event(value);
                }
                handle.notification.observe(value);
                if let Ok(mut recovery) = handle.recovery.lock() {
                    let skip =
                        recovery.observe_with_measurement(value.clone(), self.line.len(), None);
                    connection_recovery::publish_state(
                        &self.emitter.app,
                        &self.emitter.sid,
                        &mut recovery.connection,
                    );
                    if skip {
                        return Ok(Some(StreamItem::Skip));
                    }
                    if let Some(event) = &mut state_response {
                        recovery.project_grouping(event);
                    }
                }
            }
        }
        if matches!(
            value["type"].as_str(),
            Some("response" | "message_start" | "queue_update")
        ) {
            super::task_watch::schedule(&self.state, &self.emitter, &self.emitter.sid);
        }
        if let Some(event) = state_response.or_else(|| {
            is_state_response
                .then(|| map_response_event(value))
                .flatten()
        }) {
            return Ok(Some(StreamItem::Event(event)));
        }
        if let Some(renewal) = settled {
            if let Some((generation, channel)) = renewal {
                if let Err(error) = current_workspace_root().and_then(|workspace| {
                    delegation::renew(
                        &self.state,
                        &self.emitter.sid,
                        generation,
                        channel,
                        &workspace,
                    )
                }) {
                    eprintln!("[creator delegation] renewal unavailable: {error}");
                }
            }
            let result = super::task_watch::attach(&self.state, &self.emitter).and_then(|()| {
                let mut sessions = self
                    .state
                    .lock()
                    .map_err(|error| format!("Task session registry unavailable: {error}"))?;
                if let Some(handle) = sessions.get_mut(&self.emitter.sid) {
                    handle.probe_watch_identity()?;
                }
                Ok(())
            });
            if let Err(error) = result {
                super::task_watch::diagnostic(&self.emitter, &self.emitter.sid, error);
            }
        }
        Ok(None)
    }
}

pub(super) fn decoded_stream_item(line: &str) -> StreamItem {
    if jsonl_record_without_delimiter(line).is_empty() {
        return StreamItem::Skip;
    }
    let event = map_raw_event(line);
    if is_skipped_event(&event) {
        StreamItem::Skip
    } else {
        StreamItem::Event(event)
    }
}
