use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub mod care;
pub mod delivery;
pub mod eviction;
pub mod ready;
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
    creator_launches: BTreeMap<String, Option<i64>>,
    looked_after: BTreeMap<String, care::Care>,
    publications: BTreeMap<String, Publication>,
    inbox: BTreeMap<String, Vec<IdleEvent>>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Publication {
    pub creator: String,
    pub identity: String,
    pub opted_in_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ready: Option<ready::Recipient>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    unrequested_watcher: Option<String>,
}

impl Watches {
    pub fn publication(&self, task: &str) -> Option<&Publication> {
        self.publications.get(task)
    }

    pub fn autostarts(&self) -> impl Iterator<Item = (&str, &Publication)> {
        self.publications
            .iter()
            .filter(|(_, value)| value.opted_in_at.is_some())
            .map(|(task, value)| (task.as_str(), value))
    }

    pub fn unrequested_autostart_watcher(&self, task: &str) -> Option<&str> {
        self.publications
            .get(task)
            .filter(|publication| publication.opted_in_at.is_some())?
            .unrequested_watcher
            .as_deref()
    }

    fn request_watch(&mut self, task: &str, subscriber: &str) {
        if let Some(publication) = self.publications.get_mut(task) {
            if publication.unrequested_watcher.as_deref() == Some(subscriber) {
                publication.unrequested_watcher = None;
            }
        }
    }

    pub fn subscribe(&mut self, task: &str, subscriber: &str) -> Result<(), String> {
        self.request_watch(task, subscriber);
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
        self.remove_watch(task, subscriber)
    }

    fn remove_watch(&mut self, task: &str, subscriber: &str) -> bool {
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
        self.set_delegation(creator, subscriber, Some(request_id), subscribe)
    }

    fn set_delegation(
        &mut self,
        creator: String,
        subscriber: String,
        request_id: Option<String>,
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
        if let Some(request_id) = request_id {
            self.creator_request_ids.insert(creator.clone(), request_id);
        }
        self.delegated_creators.insert(creator, subscriber);
        Ok(())
    }

    fn check_creator_capacity(&self) -> Result<(), Limit<'static>> {
        if self
            .delegated_creators
            .keys()
            .chain(self.creator_launches.keys())
            .collect::<BTreeSet<_>>()
            .len()
            >= MAX_LINKS
        {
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

    pub fn needs_creator_binding(&self, task: &str) -> bool {
        !self.created_tasks.contains_key(task)
    }

    pub fn bind_creator(
        &mut self,
        creator: &str,
        task: &str,
        identity: &str,
    ) -> Result<(), String> {
        if !self.needs_creator_binding(task) {
            return Ok(());
        }
        self.check_created_capacity(task).map_err(Limit::message)?;
        if let Some(subscriber) = self.unreserved_creator_watch(creator, task) {
            self.check_watch_capacity(subscriber)
                .map_err(Limit::message)?;
        }
        let owner = self
            .delegated_creators
            .get(creator)
            .map_or(creator, String::as_str)
            .to_owned();
        let care = self.looked_after.get(creator);
        let ready = care.map(|care| ready::Recipient {
            assistant: owner.clone(),
            planner_session_id: care.planner_session_id.clone(),
        });
        let unclaimed = care.is_some_and(|care| care.unclaimed(&owner));
        let delegated = care.is_none();
        let mut unrequested_watcher = None;
        if self.delegated_creators.contains_key(creator) {
            self.finish_creator_request(creator, &owner);
            if !unclaimed && !self.creators_without_watch.contains(creator) {
                if delegated && !self.contains(task, &owner) {
                    unrequested_watcher = Some(owner.clone());
                }
                self.insert_watch(task, &owner);
            }
        }
        self.publications.insert(
            task.into(),
            Publication {
                creator: creator.into(),
                identity: identity.into(),
                opted_in_at: self.creator_launches.get(creator).copied().flatten(),
                ready,
                unrequested_watcher,
            },
        );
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
        let unclaimed = self
            .looked_after
            .get(creator)
            .is_some_and(|care| care.unclaimed(subscriber));
        (!unclaimed
            && !self.creators_without_watch.contains(creator)
            && self.creator_watch(creator).is_none()
            && !self.contains(task, subscriber))
        .then_some(subscriber)
    }

    fn remove_creator(&mut self, creator: &str) -> Option<String> {
        self.creator_launches.remove(creator);
        self.looked_after.remove(creator);
        self.creators_without_watch.remove(creator);
        let subscriber = self.delegated_creators.remove(creator)?;
        self.finish_creator_request(creator, &subscriber);
        Some(subscriber)
    }

    fn finish_creator_request(&mut self, creator: &str, subscriber: &str) {
        if let Some(request) = self.creator_request_ids.remove(creator) {
            if let Some(events) = self.inbox.get_mut(subscriber) {
                events.retain(|event| event.source.creator_request_id.as_ref() != Some(&request));
                if events.is_empty() {
                    self.inbox.remove(subscriber);
                }
            }
        }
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
            None => {
                self.contains(&event.source.task, subscriber)
                    || self.looks_after(subscriber, &event)
            }
        };
        if !watched {
            return;
        }
        let pending = self.inbox.entry(subscriber.into()).or_default();
        let is_ready = |event: &IdleEvent| event.payload.ended_with == ready::PLAN_READY;
        if let Some(prior) = pending.iter_mut().find(|prior| {
            prior.source.task == event.source.task
                && prior.source.role == event.source.role
                && prior.source.creator_request_id == event.source.creator_request_id
                && is_ready(prior) == is_ready(&event)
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

#[cfg(test)]
mod tests;
