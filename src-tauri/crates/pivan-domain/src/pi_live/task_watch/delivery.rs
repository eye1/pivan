use super::{turn::Input, IdleEvent, Role};
use crate::pi_history::delivery::{SessionDelivery, SessionInput, SESSION_DELIVERY_HEADER};
use std::collections::BTreeSet;
use std::fmt::Write;

#[cfg(test)]
mod tests;

pub enum Queued {
    Event(Box<IdleEvent>),
    Message {
        sender: String,
        text: String,
        decision: bool,
    },
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum DeliveryRoute {
    Prompt,
    Steer,
    FollowUp,
}

pub fn delivery_input(entries: &[Queued]) -> Input {
    if entries.iter().any(is_message) {
        Input::TaskMessage
    } else {
        Input::WatchEvents
    }
}

pub fn take_batch(queued: &mut Vec<Queued>, busy: bool) -> (DeliveryRoute, Vec<Queued>) {
    let entries = std::mem::take(queued);
    if !busy {
        (DeliveryRoute::Prompt, entries)
    } else if delivery_input(&entries) == Input::TaskMessage {
        let (messages, events) = entries.into_iter().partition(is_message);
        *queued = events;
        (DeliveryRoute::Steer, messages)
    } else {
        (DeliveryRoute::FollowUp, entries)
    }
}

fn is_message(entry: &Queued) -> bool {
    matches!(entry, Queued::Message { .. })
}

pub fn cleared_steer_notice(entries: &[Queued]) -> String {
    let senders = entries
        .iter()
        .filter_map(|entry| match entry {
            Queued::Message { sender, .. } => Some(sender.as_str()),
            Queued::Event(_) => None,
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
            _ => None,
        }))
        .collect();
    events.sort_by(|first, second| first.time.cmp(&second.time));
    for event in events {
        let role = match event.source.role {
            Role::Planning => "planning",
            Role::Implementation => "implementation",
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
            let raw = serde_json::json!({"text": text}).to_string();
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
