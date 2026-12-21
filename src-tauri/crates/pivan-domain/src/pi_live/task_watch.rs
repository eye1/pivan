use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub mod turn;

const MAX_LINKS: usize = 4096;
const MAX_TASKS_PER_WATCHER: usize = 128;

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Planning,
    Implementation,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub task: String,
    pub task_id: String,
    pub session_id: String,
    pub role: Role,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payload {
    pub lane: Option<String>,
    pub ended_with: String,
    pub last_response: String,
    pub truncated: bool,
    pub transcript: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct IdleEvent {
    pub version: u8,
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    pub time: String,
    pub source: Source,
    pub payload: Payload,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Watches {
    subscribers: BTreeMap<String, BTreeSet<String>>,
    delegated_creators: BTreeMap<String, String>,
    creators_without_watch: BTreeSet<String>,
    created_tasks: BTreeMap<String, (String, String)>,
    inbox: BTreeMap<String, Vec<IdleEvent>>,
}

impl Watches {
    pub fn subscribe(&mut self, task: &str, subscriber: &str) -> Result<(), String> {
        if self.contains(task, subscriber) {
            return Ok(());
        }
        if self.subscribers.values().map(BTreeSet::len).sum::<usize>() >= MAX_LINKS
            || self.tasks(subscriber).count() >= MAX_TASKS_PER_WATCHER
        {
            return Err("Task subscription limit reached; unsubscribe from unused tasks".into());
        }
        self.subscribers
            .entry(task.into())
            .or_default()
            .insert(subscriber.into());
        Ok(())
    }

    pub fn unsubscribe(&mut self, task: &str, subscriber: &str) -> bool {
        if let Some(events) = self.inbox.get_mut(subscriber) {
            events.retain(|event| event.source.task != task);
            if events.is_empty() {
                self.inbox.remove(subscriber);
            }
        }
        let Some(subscribers) = self.subscribers.get_mut(task) else {
            return false;
        };
        let removed = subscribers.remove(subscriber);
        if subscribers.is_empty() {
            self.subscribers.remove(task);
        }
        removed
    }

    pub fn contains(&self, task: &str, subscriber: &str) -> bool {
        self.subscribers
            .get(task)
            .is_some_and(|sessions| sessions.contains(subscriber))
    }

    pub fn subscribers(&self, task: &str) -> impl Iterator<Item = &String> {
        self.subscribers.get(task).into_iter().flatten()
    }

    pub fn tasks<'a>(&'a self, subscriber: &'a str) -> impl Iterator<Item = &'a str> {
        self.subscribers
            .iter()
            .filter(|(_, sessions)| sessions.contains(subscriber))
            .map(|(task, _)| task.as_str())
    }

    pub fn delegate(
        &mut self,
        creator: String,
        subscriber: String,
        subscribe: bool,
    ) -> Result<(), String> {
        if self.delegated_creators.len() >= MAX_LINKS {
            return Err("Pending creator subscription limit reached".into());
        }
        if !subscribe {
            self.creators_without_watch.insert(creator.clone());
        }
        self.delegated_creators.insert(creator, subscriber);
        Ok(())
    }

    pub fn needs_creator_binding(&self, creator: &str, task: &str, identity: &str) -> bool {
        self.delegated_creators.contains_key(creator)
            || self
                .created_tasks
                .get(task)
                .is_none_or(|(_, original)| original != identity)
    }

    pub fn bind_creator(
        &mut self,
        creator: &str,
        task: &str,
        identity: &str,
    ) -> Result<(), String> {
        if !self.needs_creator_binding(creator, task, identity) {
            return Ok(());
        }
        if self.created_tasks.len() >= MAX_LINKS && !self.created_tasks.contains_key(task) {
            return Err("Created-task ownership storage is full".into());
        }
        let owner = if let Some(subscriber) = self.delegated_creators.remove(creator) {
            if !self.creators_without_watch.remove(creator) {
                self.subscribe(task, &subscriber)?;
            }
            subscriber
        } else {
            creator.into()
        };
        self.created_tasks
            .insert(task.into(), (owner, identity.into()));
        Ok(())
    }

    pub fn created(&self, task: &str, subscriber: &str, identity: &str) -> bool {
        self.created_tasks
            .get(task)
            .is_some_and(|(owner, original)| owner == subscriber && original == identity)
    }

    pub fn retain(&mut self, subscriber: &str, event: IdleEvent) {
        if !self.contains(&event.source.task, subscriber) {
            return;
        }
        let pending = self.inbox.entry(subscriber.into()).or_default();
        if let Some(prior) = pending.iter_mut().find(|prior| {
            prior.source.task == event.source.task && prior.source.role == event.source.role
        }) {
            if prior.time <= event.time {
                *prior = event;
            }
        } else {
            pending.push(event);
        }
    }

    pub fn pending(&self, subscriber: &str) -> &[IdleEvent] {
        self.inbox.get(subscriber).map_or(&[], Vec::as_slice)
    }

    pub fn acknowledge(&mut self, subscriber: &str, events: &[IdleEvent]) {
        if let Some(pending) = self.inbox.get_mut(subscriber) {
            pending.retain(|event| !events.iter().any(|sent| event.id == sent.id));
            if pending.is_empty() {
                self.inbox.remove(subscriber);
            }
        }
    }
}
