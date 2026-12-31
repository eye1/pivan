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
    pi_history::delivery::SessionDelivery,
    pi_live::task_watch::{
        delivery::{
            cleared_steer_notice, deliverable, delivery_input, render_delivery, take_batch,
            user_message_text, DeliveryRoute, Queued,
        },
        turn::Input,
    },
};

pub(super) struct Delivery {
    id: String,
    prompt: String,
    display: SessionDelivery,
    entries: Vec<Queued>,
    retained: Vec<IdleEvent>,
    sequence: u64,
    route: DeliveryRoute,
}

impl WatchSession {
    pub(super) fn enqueue(&mut self, item: Queued) -> bool {
        if self.queued.len() == LIVE_CAPACITY {
            return false;
        }
        self.queued.push(item);
        true
    }

    fn has_deliverable(&self) -> bool {
        deliverable(&self.queued, self.operator.unsent)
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
                Queued::Message { .. } | Queued::Notice(_) => None,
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

pub(super) fn blocked(handle: &PiRpcSessionHandle) -> bool {
    handle.task_watch.input_hold != InputHold::None
        || handle.task_watch.launch_model_pending
        || handle.notification.question
        || handle.task_watch.delivery.is_some()
        || handle.notification.notification_turn
        || handle.recovery.is_poisoned()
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
            || (!handle.task_watch.has_deliverable()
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
    if !handle.task_watch.has_deliverable() {
        return Ok(());
    }
    send(handle, Vec::new(), was_busy)
}

fn send(
    handle: &mut PiRpcSessionHandle,
    retained: Vec<IdleEvent>,
    was_busy: bool,
) -> Result<(), String> {
    let unsent = handle.task_watch.operator.unsent;
    let (route, entries) = take_batch(&mut handle.task_watch.queued, was_busy, unsent);
    let (prompt, display) = render_delivery(&entries, &retained)?;
    let id = format!("task-session-{}", uuid::Uuid::new_v4());
    let behavior = match route {
        DeliveryRoute::Prompt => None,
        DeliveryRoute::Steer => Some("steer"),
        DeliveryRoute::FollowUp => Some("followUp"),
    };
    let command = if let Some(behavior) = behavior {
        json!({"type":"prompt", "id":id, "message":prompt, "streamingBehavior":behavior})
    } else {
        json!({"type":"prompt", "id":id, "message":prompt})
    };
    handle.task_watch.delivery = Some(Delivery {
        id,
        prompt,
        display,
        entries,
        retained,
        sequence: 0,
        route,
    });
    let encoded = command.to_string();
    // A delivery into a running turn leaves that turn's recovery as it is: new
    // input there would discard the failure of the request already in flight.
    let written = match behavior {
        None => handle.write_input(&command, &encoded),
        Some(_) => handle.write_stdin(&encoded),
    };
    if written.is_err() {
        handle.task_watch.retain_undelivered();
        return Err("Task session input could not be written. Watch events were retained; messages were not retried.".into());
    }
    handle.notification.command(&command);
    if let Some(delivery) = &mut handle.task_watch.delivery {
        delivery.sequence = handle.notification.sequence;
    }
    Ok(())
}

fn remove_queue_prompt(value: &mut Value, path: &str, prompt: &str) -> bool {
    let Some(items) = value.pointer_mut(path).and_then(Value::as_array_mut) else {
        return false;
    };
    let before = items.len();
    items.retain(|item| item.as_str() != Some(prompt));
    items.len() != before
}

impl WatchSession {
    fn filter_delivery_queue_update(&self, value: &mut Value) {
        if let Some(delivery) = &self.delivery {
            let path = match delivery.route {
                DeliveryRoute::Steer => "/steering",
                DeliveryRoute::FollowUp => "/followUp",
                DeliveryRoute::Prompt => return,
            };
            remove_queue_prompt(value, path, &delivery.prompt);
        }
    }

    fn clear_delivery(&mut self, value: &mut Value) -> Option<String> {
        let delivery = self.delivery.as_ref()?;
        let cleared_follow_up = remove_queue_prompt(value, "/data/followUp", &delivery.prompt);
        let cleared_steer = delivery.route == DeliveryRoute::Steer
            && remove_queue_prompt(value, "/data/steering", &delivery.prompt);
        if !cleared_follow_up && !cleared_steer {
            return None;
        }
        let delivery = self.delivery.take()?;
        if delivery.route != DeliveryRoute::Steer {
            self.queued.splice(0..0, delivery.entries);
            self.restore_pending |= !delivery.retained.is_empty();
            return None;
        }
        Some(cleared_steer_notice(&delivery.entries))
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
        let delivered = kind == "message_start"
            && self.task_watch.delivery.as_ref().is_some_and(|delivery| {
                user_message_text(&value["message"]) == Some(&delivery.prompt)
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
                self.task_watch.operator.heard(
                    delivery
                        .entries
                        .iter()
                        .filter_map(|entry| match entry {
                            Queued::Event(event) => Some(event.as_ref()),
                            Queued::Message { .. } | Queued::Notice(_) => None,
                        })
                        .chain(&delivery.retained),
                );
                self.acknowledge_watch_events(&delivery, emitter);
                progress(
                    emitter,
                    sid,
                    "task_session_delivery",
                    delivery.prompt,
                    None,
                    Some(delivery.display),
                );
            }
        } else if failed {
            if let Some(delivery) = &self.task_watch.delivery {
                if delivery.route == DeliveryRoute::Prompt
                    && self.notification.sequence == delivery.sequence
                {
                    self.notification.busy = false;
                    if let Ok(mut recovery) = self.recovery.lock() {
                        recovery.turn_refused();
                    }
                }
            }
            self.task_watch.retain_undelivered();
            diagnostic(emitter, sid, "Pi rejected a task session delivery. Watch events were retained; messages were not retried.".into());
        } else if kind == "queue_update" {
            self.task_watch.filter_delivery_queue_update(value);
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
        if value["success"] == true && self.task_watch.binding.is_some() {
            self.task_watch.arrived(transcript);
            self.task_watch.restore_pending = true;
        }
    }
}

#[cfg(test)]
#[path = "settlement_tests.rs"]
mod settlement_tests;

#[cfg(test)]
#[path = "delivery_tests.rs"]
pub(super) mod tests;
