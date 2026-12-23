use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub mod coordinator_notice;
pub mod delivery;
pub mod eviction;
pub mod relations;
pub mod turn;

use eviction::Limit;

const MAX_LINKS: usize = 4096;
const MAX_TASKS_PER_WATCHER: usize = 128;

pub use crate::session_idle::{IdleEvent, Payload, Role, Source};

#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Watches {
    subscribers: BTreeMap<String, BTreeSet<String>>,
    delegated_creators: BTreeMap<String, String>,
    creator_request_ids: BTreeMap<String, String>,
    creators_without_watch: BTreeSet<String>,
    created_tasks: BTreeMap<String, (String, String)>,
    inbox: BTreeMap<String, Vec<IdleEvent>>,
}

impl Watches {
    pub fn subscribe(&mut self, task: &str, subscriber: &str) -> Result<(), String> {
        if !self.contains(task, subscriber) {
            self.check_watch_capacity(subscriber)
                .map_err(Limit::message)?;
            self.insert_watch(task, subscriber);
        }
        Ok(())
    }

    fn insert_watch(&mut self, task: &str, subscriber: &str) {
        self.subscribers
            .entry(task.into())
            .or_default()
            .insert(subscriber.into());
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

    pub fn creator_requests<'a>(&'a self, subscriber: &'a str) -> impl Iterator<Item = &'a str> {
        self.creator_request_ids
            .keys()
            .filter_map(|creator| self.creator_watch(creator))
            .filter_map(move |(request, caller)| (caller == subscriber).then_some(request))
    }

    fn check_watch_capacity<'a>(&self, subscriber: &'a str) -> Result<(), Limit<'a>> {
        let pending = self
            .creator_request_ids
            .keys()
            .filter_map(|creator| self.creator_watch(creator));
        if self.tasks(subscriber).count()
            + pending
                .clone()
                .filter(|(_, caller)| *caller == subscriber)
                .count()
            >= MAX_TASKS_PER_WATCHER
        {
            return Err(Limit::Watcher(subscriber));
        }
        if self.subscribers.values().map(BTreeSet::len).sum::<usize>() + pending.count()
            >= MAX_LINKS
        {
            return Err(Limit::Links);
        }
        Ok(())
    }

    pub fn delegate(
        &mut self,
        creator: String,
        subscriber: String,
        request_id: String,
        subscribe: bool,
    ) -> Result<(), String> {
        self.check_creator_capacity().map_err(Limit::message)?;
        if subscribe {
            self.check_watch_capacity(&subscriber)
                .map_err(Limit::message)?;
            self.creators_without_watch.remove(&creator);
        } else {
            self.creators_without_watch.insert(creator.clone());
        }
        self.creator_request_ids.insert(creator.clone(), request_id);
        self.delegated_creators.insert(creator, subscriber);
        Ok(())
    }

    fn check_creator_capacity(&self) -> Result<(), Limit<'static>> {
        if self.delegated_creators.len() >= MAX_LINKS {
            return Err(Limit::Creators);
        }
        Ok(())
    }

    pub fn creator_watch(&self, creator: &str) -> Option<(&str, &str)> {
        if self.creators_without_watch.contains(creator) {
            return None;
        }
        Some((
            self.creator_request_ids.get(creator)?,
            self.delegated_creators.get(creator)?,
        ))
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
        self.check_created_capacity(task).map_err(Limit::message)?;
        if let Some(subscriber) = self.unreserved_creator_watch(creator, task) {
            self.check_watch_capacity(subscriber)
                .map_err(Limit::message)?;
        }
        let watch = !self.creators_without_watch.contains(creator);
        let owner = if let Some(subscriber) = self.remove_creator(creator) {
            if watch {
                self.insert_watch(task, &subscriber);
            }
            subscriber
        } else {
            creator.into()
        };
        self.created_tasks
            .insert(task.into(), (owner, identity.into()));
        Ok(())
    }

    fn check_created_capacity(&self, task: &str) -> Result<(), Limit<'static>> {
        if self.created_tasks.len() >= MAX_LINKS && !self.created_tasks.contains_key(task) {
            return Err(Limit::Created);
        }
        Ok(())
    }

    fn unreserved_creator_watch(&self, creator: &str, task: &str) -> Option<&str> {
        let subscriber = self.delegated_creators.get(creator)?;
        (!self.creators_without_watch.contains(creator)
            && self.creator_watch(creator).is_none()
            && !self.contains(task, subscriber))
        .then_some(subscriber)
    }

    fn remove_creator(&mut self, creator: &str) -> Option<String> {
        let subscriber = self.delegated_creators.remove(creator)?;
        self.creators_without_watch.remove(creator);
        if let Some(request) = self.creator_request_ids.remove(creator) {
            if let Some(events) = self.inbox.get_mut(&subscriber) {
                events.retain(|event| event.source.creator_request_id.as_ref() != Some(&request));
                if events.is_empty() {
                    self.inbox.remove(&subscriber);
                }
            }
        }
        Some(subscriber)
    }

    pub fn created(&self, task: &str, subscriber: &str, identity: &str) -> bool {
        self.created_tasks
            .get(task)
            .is_some_and(|(owner, original)| owner == subscriber && original == identity)
    }

    pub fn retain(&mut self, subscriber: &str, event: IdleEvent) {
        let watched = match event.source.creator_request_id.as_deref() {
            Some(request) => {
                self.creator_watch(&event.payload.transcript) == Some((request, subscriber))
            }
            None => self.contains(&event.source.task, subscriber),
        };
        if !watched {
            return;
        }
        let pending = self.inbox.entry(subscriber.into()).or_default();
        if let Some(prior) = pending.iter_mut().find(|prior| {
            prior.source.task == event.source.task
                && prior.source.role == event.source.role
                && prior.source.creator_request_id == event.source.creator_request_id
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
