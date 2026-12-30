use super::{
    channel::Route, delivery, store, EventLoopEmitter, IdleEvent, PiRpcSessionHandle, Queued, Role,
    Sessions, WatchSession,
};
use crate::pi_rpc_ops::events::{emit_event, PiRpcEventPayload};
use serde_json::Value;
use std::collections::HashMap;
use tauri::Runtime;

type Handles = HashMap<String, PiRpcSessionHandle>;

#[derive(Default)]
pub(super) struct OperatorInput {
    pub(super) unsent: bool,
    sent_at: Option<String>,
    settled_at: Option<String>,
    heard: HashMap<String, String>,
}

impl OperatorInput {
    pub(super) fn settled(&mut self, time: String) {
        self.settled_at = Some(time);
    }

    pub(super) fn heard<'a>(&mut self, events: impl Iterator<Item = &'a IdleEvent>) {
        for event in events.filter(|event| event.source.role == Role::Planning) {
            let latest = self
                .heard
                .entry(event.payload.transcript.clone())
                .or_default();
            if *latest < event.time {
                latest.clone_from(&event.time);
            }
        }
    }
}

pub(super) fn answers_planner(
    handles: &Handles,
    sender: &str,
    target: &str,
) -> Result<bool, String> {
    let binding_of = |sid| {
        handles
            .get(sid)
            .and_then(|handle: &PiRpcSessionHandle| handle.task_watch.binding())
    };
    let (Some(watcher), Some(planner), Some(handle)) =
        (binding_of(sender), binding_of(target), handles.get(target))
    else {
        return Ok(false);
    };
    let cared = store::read(&planner.store, &planner.workspace, |w| {
        w.care(&planner.transcript)
            .is_some_and(|(_, current)| current == watcher.transcript)
    })?;
    if !cared {
        return Ok(false);
    }
    let input = &handle.task_watch.operator;
    let answered = handles
        .get(sender)
        .and_then(|handle| handle.task_watch.operator.heard.get(&planner.transcript))
        .or(input.settled_at.as_ref());
    if input
        .sent_at
        .as_ref()
        .is_some_and(|sent| answered.is_none_or(|reply| sent > reply))
    {
        return Err(
            "The operator has sent their own input in that planning tab since the reply you last \
             heard. Nothing was sent; do not resend it. Wait for the planner's next reply."
                .into(),
        );
    }
    Ok(true)
}

const HELD: &str =
    "The operator has unsent input in that planning tab, so your message waits. It is delivered if \
     they clear the input or choose your message, and dropped, with a notice to you, if they send. \
     Do not resend it, and do not count it as given until the planner replies to it.";

pub(super) fn queue_message(
    handles: &mut Handles,
    sender: &str,
    route: &Route,
    text: String,
) -> Result<Value, String> {
    let yields = answers_planner(handles, sender, &route.target)?;
    let handle = handles
        .get_mut(&route.target)
        .ok_or("Target session no longer live")?;
    if !handle.task_watch.enqueue(Queued::Message {
        sender: sender.to_owned(),
        text,
        duty: route.duty,
        yields,
    }) {
        return Err(
            "Target session inbox is full; wait for it to drain before sending a new message"
                .into(),
        );
    }
    let mut receipt = route.queued_receipt(handle.notification.busy);
    if yields && handle.task_watch.operator.unsent {
        receipt.remove("route");
        receipt.insert("delivery".into(), "held".into());
        receipt.insert("message".into(), HELD.into());
    }
    Ok(Value::Object(receipt))
}

fn drop_held(handles: &mut Handles, sid: &str, why: &str) -> Vec<String> {
    let Some(planner) = handles.get_mut(sid) else {
        return Vec::new();
    };
    let mut senders = Vec::new();
    planner.task_watch.queued.retain(|entry| match entry {
        Queued::Message {
            sender,
            yields: true,
            ..
        } => {
            senders.push(sender.clone());
            false
        }
        Queued::Message { .. } | Queued::Event(_) | Queued::Notice(_) => true,
    });
    senders.sort();
    senders.dedup();
    senders.retain(|sender| {
        let notice = format!(
            "Your message to planning session {sid} was not delivered: {why}. Do not resend it."
        );
        handles
            .get_mut(sender)
            .is_some_and(|watcher| watcher.task_watch.enqueue(Queued::Notice(notice)))
    });
    senders
}

pub(crate) fn wake<R: Runtime>(state: &Sessions, app: &tauri::AppHandle<R>, targets: Vec<String>) {
    for sid in targets {
        delivery::schedule(
            state,
            &EventLoopEmitter::new(app.clone(), sid.clone(), 0),
            &sid,
        );
    }
}

pub(crate) fn sent(handles: &mut Handles, sid: &str) -> Vec<String> {
    let Some(handle) = handles.get_mut(sid) else {
        return Vec::new();
    };
    handle.task_watch.operator.sent_at = Some(super::now());
    drop_held(
        handles,
        sid,
        "the operator sent their own input there while it waited, and theirs counts",
    )
}

pub(crate) fn closing(handles: &mut Handles, sid: &str) -> Vec<String> {
    drop_held(
        handles,
        sid,
        "that tab closed while the operator still had unsent input there",
    )
}

/// Who has an answer waiting on the operator's input, and everything that answer says.
pub(super) fn waiting(planner: &WatchSession) -> Option<(&'static str, String)> {
    let held: Vec<_> = planner
        .queued
        .iter()
        .filter_map(|entry| match entry {
            Queued::Message {
                text,
                duty,
                yields: true,
                ..
            } => Some((if *duty { "duty" } else { "coordinator" }, text.as_str())),
            Queued::Message { .. } | Queued::Event(_) | Queued::Notice(_) => None,
        })
        .collect();
    let by = held.first()?.0;
    let text = held.iter().map(|(_, text)| *text).collect::<Vec<_>>();
    planner.operator.unsent.then(|| (by, text.join("\n\n")))
}

pub(super) fn take_waiting(planner: &mut WatchSession) {
    for entry in &mut planner.queued {
        if let Queued::Message { yields, .. } = entry {
            *yields = false;
        }
    }
}

pub(crate) fn announce<R: Runtime>(
    app: &tauri::AppHandle<R>,
    sid: &str,
    waiting: Option<(&'static str, String)>,
) {
    let (by, text) =
        waiting.map_or_else(Default::default, |(by, text)| (by.to_owned(), Some(text)));
    emit_event(
        app,
        "pi-rpc:progress",
        PiRpcEventPayload {
            session_id: sid.to_owned(),
            event_type: Some("task_session_waiting".into()),
            message: Some(by),
            content: text,
            ..Default::default()
        },
    );
}

pub(super) fn announce_waiting<R: Runtime>(state: &Sessions, app: &tauri::AppHandle<R>, sid: &str) {
    let held = state
        .lock()
        .ok()
        .and_then(|handles| waiting(&handles.get(sid)?.task_watch));
    if held.is_some() {
        announce(app, sid, held);
    }
}

pub(crate) fn composer<R: Runtime>(
    state: &Sessions,
    app: &tauri::AppHandle<R>,
    sid: &str,
    unsent: bool,
    take: bool,
) -> Result<(), String> {
    let held = {
        let mut handles = state
            .lock()
            .map_err(|error| format!("Task session registry unavailable: {error}"))?;
        let Some(handle) = handles.get_mut(sid) else {
            return Ok(());
        };
        handle.task_watch.operator.unsent = unsent;
        if take {
            take_waiting(&mut handle.task_watch);
        }
        waiting(&handle.task_watch)
    };
    announce(app, sid, held);
    if !unsent || take {
        wake(state, app, vec![sid.to_owned()]);
    }
    Ok(())
}
