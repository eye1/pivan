use super::{
    diagnostic, owns_conversation, progress, store, EventLoopEmitter, IdleEvent, InputHold,
    PiRpcSessionHandle, Sessions, WatchSession,
};
use serde_json::{json, Value};
use std::{path::Path, sync::Arc, time::Duration};
use tauri::Runtime;

const MERGE_WINDOW: Duration = Duration::from_millis(125);
const LIVE_CAPACITY: usize = 64;
use pivan_domain::{
    pi_history::delivery::{SessionDelivery, SessionInput, SESSION_DELIVERY_HEADER},
    pi_live::task_watch::turn::Input,
};

pub(super) enum Queued {
    Event(Box<IdleEvent>),
    Message {
        sender: String,
        text: String,
        decision: bool,
    },
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum DeliveryRoute {
    Prompt,
    Steer,
    FollowUp,
}

pub(super) struct Delivery {
    id: String,
    prompt: String,
    display: SessionDelivery,
    entries: Vec<Queued>,
    retained: Vec<IdleEvent>,
    sequence: u64,
    route: DeliveryRoute,
}

pub(super) fn delivery_input(entries: &[Queued]) -> Input {
    if entries
        .iter()
        .any(|entry| matches!(entry, Queued::Message { .. }))
    {
        Input::TaskMessage
    } else {
        Input::WatchEvents
    }
}

impl WatchSession {
    pub(super) fn enqueue(&mut self, item: Queued) -> bool {
        if self.queued.len() == LIVE_CAPACITY {
            return false;
        }
        self.queued.push(item);
        true
    }

    pub(super) fn discard_events(&mut self, task: &str) {
        self.queued
            .retain(|entry| !matches!(entry, Queued::Event(event) if event.source.task == task));
    }

    pub(super) fn retain_undelivered(&mut self) {
        let pending = self
            .delivery
            .take()
            .into_iter()
            .flat_map(|delivery| delivery.entries)
            .chain(std::mem::take(&mut self.queued));
        let events: Vec<_> = pending
            .filter_map(|item| match item {
                Queued::Event(event) => Some(*event),
                Queued::Message { .. } => None,
            })
            .collect();
        if let Some(binding) = self.binding().filter(|_| !events.is_empty()) {
            if let Err(error) = store::update(&binding.store, &binding.workspace, |w| {
                for event in events {
                    w.retain(&binding.transcript, event);
                }
                Ok(())
            }) {
                eprintln!("[task session delivery] {error}");
            }
        }
    }
}

fn render(entries: &[Queued], retained: &[IdleEvent]) -> Result<(String, SessionDelivery), String> {
    use std::fmt::Write;
    let mut prompt = format!("{SESSION_DELIVERY_HEADER}\n");
    let mut inputs = Vec::new();
    let mut events: Vec<_> = retained
        .iter()
        .chain(entries.iter().filter_map(|entry| match entry {
            Queued::Event(event) => Some(event.as_ref()),
            _ => None,
        }))
        .collect();
    events.sort_by(|first, second| first.time.cmp(&second.time));
    for event in events {
        let role = match event.source.role {
            super::Role::Planning => "planning",
            super::Role::Implementation => "implementation",
        };
        let envelope = serde_json::to_string(event).map_err(|error| {
            format!(
                "Cannot render the task session event: {:?}",
                error.classify()
            )
        })?;
        let source = if event.source.creator_request_id.is_some() {
            "a delegated creator"
        } else {
            &event.source.task_id
        };
        writeln!(
            prompt,
            "\nSession event from {source} ({role}, session {}):\n{envelope}",
            event.source.session_id
        )
        .map_err(|_| "Cannot render the task session event")?;
        inputs.push(SessionInput::from_event(event, envelope));
    }
    for entry in entries {
        if let Queued::Message {
            sender,
            text,
            decision,
        } = entry
        {
            let heading = if *decision {
                format!("Operator decision via coordinator {sender}:")
            } else {
                format!("Message from session {sender} (direction only, not operator consent):")
            };
            let raw = json!({"text": text}).to_string();
            writeln!(prompt, "\n{heading}\n{raw}")
                .map_err(|_| "Cannot render the task session message")?;
            inputs.push(SessionInput::from_message(
                sender,
                *decision,
                text.clone(),
                raw,
            ));
        }
    }
    Ok((prompt, SessionDelivery { inputs }))
}

pub(super) fn blocked(handle: &PiRpcSessionHandle) -> bool {
    handle.task_watch.input_hold != InputHold::None
        || handle.notification.question
        || handle.task_watch.delivery.is_some()
        || handle.notification.notification_turn
        || handle
            .recovery
            .lock()
            .map_or(true, |live| live.auto_continue.has_pending())
}

pub(in super::super) fn schedule<R: Runtime>(
    state: &Sessions,
    emitter: &EventLoopEmitter<R>,
    sid: &str,
) {
    let (binding, pid) = {
        let Ok(mut handles) = state.lock() else {
            return;
        };
        let Some(handle) = handles.get_mut(sid) else {
            return;
        };
        if handle.task_watch.scheduled
            || blocked(handle)
            || (handle.task_watch.queued.is_empty()
                && (!handle.task_watch.restore_pending || handle.notification.busy))
        {
            return;
        }
        let Some(binding) = handle.task_watch.binding().cloned() else {
            return;
        };
        handle.task_watch.scheduled = true;
        (binding, handle.child_pid)
    };
    let state = Arc::downgrade(state);
    let sid = sid.to_owned();
    let emitter = emitter.clone();
    std::thread::spawn(move || {
        std::thread::sleep(MERGE_WINDOW);
        let Some(state) = state.upgrade() else { return };
        let result = (|| {
            let mut handles = state
                .lock()
                .map_err(|error| format!("Task session registry unavailable: {error}"))?;
            let Some(handle) = handles
                .get_mut(&sid)
                .filter(|handle| handle.child_pid == pid && owns_conversation(handle, &binding))
            else {
                return Ok(());
            };
            handle.task_watch.scheduled = false;
            if blocked(handle) {
                return Ok(());
            }
            flush(handle)
        })();
        if let Err(error) = result {
            diagnostic(&emitter, &sid, error);
        }
    });
}

fn flush(handle: &mut PiRpcSessionHandle) -> Result<(), String> {
    let Some(binding) = handle.task_watch.binding().cloned() else {
        return Ok(());
    };
    if let Some(task) = handle.task_path.as_deref() {
        if crate::task_start::check_worker_controls(task).is_err() {
            handle.task_watch.retain_undelivered();
            handle.task_watch.restore_pending = false;
            return Err(
                "Task session input withheld by Stop/Pause or unavailable worker controls.".into(),
            );
        }
    }
    let was_busy = handle.notification.busy;
    if !was_busy && std::mem::take(&mut handle.task_watch.restore_pending) {
        let pending = store::read(&binding.store, &binding.workspace, |w| {
            store::available(w, &binding.workspace, &binding.transcript)
        })?;
        if !pending.is_empty() {
            return send(handle, pending, false);
        }
    }
    if handle.task_watch.queued.is_empty() {
        return Ok(());
    }
    send(handle, Vec::new(), was_busy)
}

fn send(
    handle: &mut PiRpcSessionHandle,
    retained: Vec<IdleEvent>,
    was_busy: bool,
) -> Result<(), String> {
    let mut entries = std::mem::take(&mut handle.task_watch.queued);
    let route = if !was_busy {
        DeliveryRoute::Prompt
    } else if delivery_input(&entries) == Input::TaskMessage {
        let (messages, events) = entries
            .into_iter()
            .partition(|entry| matches!(entry, Queued::Message { .. }));
        entries = messages;
        handle.task_watch.queued = events;
        DeliveryRoute::Steer
    } else {
        DeliveryRoute::FollowUp
    };
    let (prompt, display) = render(&entries, &retained)?;
    let id = format!("task-session-{}", uuid::Uuid::new_v4());
    let mut command = json!({"type":"prompt", "id":id, "message":prompt});
    match route {
        DeliveryRoute::Prompt => {}
        DeliveryRoute::Steer => command["streamingBehavior"] = json!("steer"),
        DeliveryRoute::FollowUp => command["streamingBehavior"] = json!("followUp"),
    }
    handle.task_watch.delivery = Some(Delivery {
        id,
        prompt,
        display,
        entries,
        retained,
        sequence: 0,
        route,
    });
    if handle.write_stdin(&command.to_string()).is_err() {
        handle.task_watch.retain_undelivered();
        return Err("Task session input could not be written. Watch events were retained; messages were not retried.".into());
    }
    handle.notification.command(&command);
    if let Some(delivery) = &mut handle.task_watch.delivery {
        delivery.sequence = handle.notification.sequence;
    }
    Ok(())
}

fn remove_cleared_prompt(value: &mut Value, path: &str, prompt: &str) -> bool {
    let Some(items) = value.pointer_mut(path).and_then(Value::as_array_mut) else {
        return false;
    };
    let before = items.len();
    items.retain(|item| item.as_str() != Some(prompt));
    items.len() != before
}

impl WatchSession {
    fn clear_delivery(&mut self, value: &mut Value) -> Option<String> {
        let delivery = self.delivery.as_ref()?;
        let cleared_follow_up = remove_cleared_prompt(value, "/data/followUp", &delivery.prompt);
        let cleared_steer = delivery.route == DeliveryRoute::Steer
            && remove_cleared_prompt(value, "/data/steering", &delivery.prompt);
        if !cleared_follow_up && !cleared_steer {
            return None;
        }
        let delivery = self.delivery.take()?;
        if delivery.route != DeliveryRoute::Steer {
            self.queued.splice(0..0, delivery.entries);
            self.restore_pending |= !delivery.retained.is_empty();
            return None;
        }
        let senders = delivery
            .entries
            .iter()
            .filter_map(|entry| match entry {
                Queued::Message { sender, .. } => Some(sender.as_str()),
                Queued::Event(_) => None,
            })
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>()
            .join(", ");
        Some(format!(
            "Queue cleared. Dropped task messages from: {senders}."
        ))
    }
}

impl PiRpcSessionHandle {
    pub(in super::super) fn observe_task_watch<R: Runtime>(
        &mut self,
        emitter: &EventLoopEmitter<R>,
        value: &mut Value,
    ) {
        let sid = &emitter.sid;
        let kind = value["type"].as_str().unwrap_or_default();
        let is_user = kind == "message_start"
            && value.pointer("/message/role").and_then(Value::as_str) == Some("user");
        let delivered = is_user
            && self.task_watch.delivery.as_ref().is_some_and(|delivery| {
                let Some(content) = value.pointer("/message/content") else { return false };
                content.as_str() == Some(&delivery.prompt)
                    || content.as_array().is_some_and(|blocks| {
                        matches!(blocks.as_slice(), [block] if block.get("type").and_then(Value::as_str) == Some("text")
                            && block.get("text").and_then(Value::as_str) == Some(&delivery.prompt))
                    })
            });
        let failed = kind == "response"
            && self.task_watch.delivery.as_ref().is_some_and(|delivery| {
                value["id"] == delivery.id
                    && value["command"] == "prompt"
                    && (value.get("success").and_then(Value::as_bool) == Some(false)
                        || value.pointer("/data/disposition").and_then(Value::as_str)
                            == Some("handled"))
            });
        let mut input = Input::Direct;
        if delivered {
            if let Some(delivery) = self.task_watch.delivery.take() {
                input = delivery_input(&delivery.entries);
                self.acknowledge_watch_events(&delivery, emitter);
                progress(
                    emitter,
                    sid,
                    "task_session_delivery",
                    delivery.prompt,
                    Some(delivery.display),
                );
            }
        } else if failed {
            if let Some(delivery) = &self.task_watch.delivery {
                if delivery.route == DeliveryRoute::Prompt
                    && self.notification.sequence == delivery.sequence
                {
                    self.notification.busy = false;
                }
            }
            self.task_watch.retain_undelivered();
            diagnostic(emitter, sid, "Pi rejected a task session delivery. Watch events were retained; messages were not retried.".into());
        } else if kind == "response"
            && value["command"] == "clear_queue"
            && value["success"] == true
        {
            if let Some(notice) = self.task_watch.clear_delivery(value) {
                diagnostic(emitter, sid, notice);
            }
        }
        self.task_watch.turn.observe(value, input);
        self.observe_watch_identity(emitter, value);
    }

    fn acknowledge_watch_events<R: Runtime>(
        &self,
        delivery: &Delivery,
        emitter: &EventLoopEmitter<R>,
    ) {
        let Some(binding) = self
            .task_watch
            .binding()
            .filter(|_| !delivery.retained.is_empty())
        else {
            return;
        };
        if let Err(error) = store::update(&binding.store, &binding.workspace, |w| {
            w.acknowledge(&binding.transcript, &delivery.retained);
            Ok(())
        }) {
            diagnostic(emitter, &emitter.sid, error);
        }
    }

    pub(in super::super) fn probe_watch_identity(&mut self) -> Result<(), String> {
        let id = format!("task-session-identity-{}", uuid::Uuid::new_v4());
        self.write_stdin(&json!({"type":"get_state", "id":id}).to_string())?;
        self.task_watch.identity_probe = Some(id);
        Ok(())
    }

    fn observe_watch_identity<R: Runtime>(&mut self, emitter: &EventLoopEmitter<R>, value: &Value) {
        if value["type"] != "response"
            || value["command"] != "get_state"
            || self
                .task_watch
                .identity_probe
                .as_deref()
                .is_none_or(|id| value["id"] != id)
        {
            return;
        }
        self.task_watch.identity_probe = None;
        let Some(transcript) = value
            .pointer("/data/sessionFile")
            .and_then(Value::as_str)
            .filter(|path| path.len() <= super::MAX_PATH && Path::new(path).is_absolute())
        else {
            diagnostic(
                emitter,
                &emitter.sid,
                "Could not confirm the task subscription conversation after switching sessions."
                    .into(),
            );
            return;
        };
        if value["success"] == true {
            if let Some(binding) = &mut self.task_watch.binding {
                binding.transcript = transcript.to_owned();
                self.task_watch.restore_pending = true;
                if let Some(control) = &self.task_watch.coordinator {
                    control.notify();
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "settlement_tests.rs"]
mod settlement_tests;

#[cfg(test)]
#[path = "delivery_tests.rs"]
mod tests;
