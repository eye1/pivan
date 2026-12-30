use super::{turn::Input, IdleEvent};
use crate::pi_history::delivery::{
    SessionDelivery, SessionInput, APP_NOTICE_HEADER, COORDINATOR_DECISION, DUTY_DECISION,
    SESSION_DELIVERY_HEADER,
};
use serde_json::Value;
use std::collections::BTreeSet;
use std::fmt::Write;

#[cfg(test)]
mod tests;

pub enum Queued {
    Event(Box<IdleEvent>),
    Message {
        sender: String,
        text: String,
        duty: bool,
        yields: bool,
    },
    Notice(String),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum DeliveryRoute {
    Prompt,
    Steer,
    FollowUp,
}

pub fn user_message_text(message: &Value) -> Option<&str> {
    if message["role"] != "user" {
        return None;
    }
    let content = &message["content"];
    content
        .as_str()
        .or_else(|| match content.as_array()?.as_slice() {
            [block] if block["type"] == "text" => block["text"].as_str(),
            _ => None,
        })
}

pub fn delivery_input(entries: &[Queued]) -> Input {
    if entries.iter().any(is_message) {
        Input::TaskMessage
    } else {
        Input::WatchEvents
    }
}

pub fn deliverable(queued: &[Queued], operator_typing: bool) -> bool {
    queued.iter().any(|entry| !is_held(entry, operator_typing))
}

pub fn take_batch(
    queued: &mut Vec<Queued>,
    busy: bool,
    operator_typing: bool,
) -> (DeliveryRoute, Vec<Queued>) {
    let (mut kept, entries): (Vec<_>, Vec<_>) = std::mem::take(queued)
        .into_iter()
        .partition(|entry| is_held(entry, operator_typing));
    let batch = if !busy {
        (DeliveryRoute::Prompt, entries)
    } else if delivery_input(&entries) == Input::TaskMessage {
        let (messages, events): (Vec<_>, Vec<_>) = entries.into_iter().partition(is_message);
        kept.extend(events);
        (DeliveryRoute::Steer, messages)
    } else {
        (DeliveryRoute::FollowUp, entries)
    };
    *queued = kept;
    batch
}

fn is_held(entry: &Queued, operator_typing: bool) -> bool {
    operator_typing && matches!(entry, Queued::Message { yields: true, .. })
}

fn is_message(entry: &Queued) -> bool {
    matches!(entry, Queued::Message { .. })
}

pub fn held_answer(queued: &[Queued]) -> Option<(&'static str, String)> {
    let held: Vec<_> = queued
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
    let texts: Vec<_> = held.iter().map(|(_, text)| *text).collect();
    Some((by, texts.join("\n\n")))
}

pub fn cleared_steer_notice(entries: &[Queued]) -> String {
    let senders = entries
        .iter()
        .filter_map(|entry| match entry {
            Queued::Message { sender, .. } => Some(sender.as_str()),
            Queued::Event(_) | Queued::Notice(_) => None,
        })
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>()
        .join(", ");
    format!("Queue cleared. Dropped task messages from: {senders}.")
}

pub fn render_delivery(
    entries: &[Queued],
    retained: &[IdleEvent],
) -> Result<(String, SessionDelivery), String> {
    let mut prompt = format!("{SESSION_DELIVERY_HEADER}\n");
    let mut inputs = Vec::new();
    let mut events: Vec<_> = retained
        .iter()
        .chain(entries.iter().filter_map(|entry| match entry {
            Queued::Event(event) => Some(event.as_ref()),
            Queued::Message { .. } | Queued::Notice(_) => None,
        }))
        .collect();
    events.sort_by(|first, second| first.time.cmp(&second.time));
    for event in events {
        let role = event.source.role.label();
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
        match entry {
            Queued::Message {
                sender, text, duty, ..
            } => {
                let raw = serde_json::json!({"text": text}).to_string();
                let source = if *duty {
                    DUTY_DECISION
                } else {
                    COORDINATOR_DECISION
                };
                writeln!(prompt, "\n{source}{sender}:\n{raw}")
                    .map_err(|_| "Cannot render the task session message")?;
                let input = SessionInput::from_message(sender, true, text.clone(), raw);
                inputs.push(if *duty { input.into_duty() } else { input });
            }
            Queued::Notice(text) => {
                let raw = serde_json::json!({"text": text}).to_string();
                writeln!(prompt, "\n{APP_NOTICE_HEADER}\n{raw}")
                    .map_err(|_| "Cannot render the app notice")?;
                inputs.push(SessionInput::Notice {
                    text: text.clone(),
                    raw,
                });
            }
            Queued::Event(_) => {}
        }
    }
    Ok((prompt, SessionDelivery { inputs }))
}
