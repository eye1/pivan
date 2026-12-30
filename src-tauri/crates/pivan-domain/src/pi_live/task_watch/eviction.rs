use super::{care::Care, IdleEvent, Watches};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Deref;

pub const BATCH: usize = 16;

#[derive(Clone, Copy)]
pub enum TaskFact {
    Missing,
    Closed(i64),
    Keep,
}

pub trait Facts {
    fn task(&mut self, task: &str) -> TaskFact;
    fn conversation_missing(&mut self, transcript: &str) -> bool;
}

#[derive(Clone, Copy)]
pub(super) enum Limit<'a> {
    Watcher(&'a str),
    Links,
    Creators,
    Created,
}

impl Limit<'_> {
    pub(super) fn message(self) -> String {
        match self {
            Self::Watcher(_) | Self::Links => {
                "Task subscription limit reached; unsubscribe from unused tasks"
            }
            Self::Creators => "Pending creator subscription limit reached",
            Self::Created => "Created-task ownership storage is full",
        }
        .into()
    }

    fn includes(self, entry: &Entry<'_>, watches: &Watches) -> bool {
        match (self, entry) {
            (Self::Watcher(watcher), Entry::Watch(_, owner)) => watcher == *owner,
            (Self::Links, Entry::Watch(..))
            | (Self::Creators, Entry::Creator(..))
            | (Self::Created, Entry::Created(..)) => true,
            (Self::Links, Entry::Creator(creator)) => watches.creator_watch(creator).is_some(),
            _ => false,
        }
    }
}

#[derive(Default)]
pub struct Protection {
    tasks: BTreeSet<String>,
    creators: BTreeSet<String>,
    live: BTreeSet<String>,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Rank {
    Dead,
    Closed(i64),
    ClosedWithEvent(i64),
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Entry<'a> {
    Watch(&'a str, &'a str),
    Created(&'a str),
    Creator(&'a str),
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Subject<'a> {
    Task(&'a str),
    Conversation(&'a str),
    SingleWatch(&'a str, &'a str),
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Removal {
    Watch(String, String),
    Created(String),
    Creator(String),
}

impl From<Entry<'_>> for Removal {
    fn from(entry: Entry<'_>) -> Self {
        match entry {
            Entry::Watch(task, owner) => Self::Watch(task.into(), owner.into()),
            Entry::Created(task) => Self::Created(task.into()),
            Entry::Creator(creator) => Self::Creator(creator.into()),
        }
    }
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
pub struct Eviction(Rank, Vec<Removal>);

impl Eviction {
    pub fn remove(self, watches: &mut Watches) {
        for entry in self.1 {
            match entry {
                Removal::Watch(task, owner) => {
                    watches.unsubscribe(&task, &owner);
                }
                Removal::Created(task) => {
                    watches.created_tasks.remove(&task);
                    watches.publications.remove(&task);
                }
                Removal::Creator(creator) => {
                    watches.remove_creator(&creator);
                }
            }
        }
    }
}

impl Watches {
    pub fn evictions(&self, facts: &mut impl Facts, protected: &Protection) -> Vec<Eviction> {
        self.evictions_for(facts, protected, None)
    }

    fn evictions_for<'a>(
        &'a self,
        facts: &mut impl Facts,
        protected: &Protection,
        limit: Option<Limit<'_>>,
    ) -> Vec<Eviction> {
        let with_events: BTreeSet<_> = self
            .inbox
            .values()
            .flatten()
            .filter(|event| event.source.creator_request_id.is_none())
            .map(|event| event.source.task.as_str())
            .collect();
        let local = matches!(limit, Some(Limit::Watcher(_)));
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        let mut consider = |entry: Entry<'a>, task: Option<&'a str>, owner: &'a str| {
            if local && !limit.is_some_and(|limit| limit.includes(&entry, self)) {
                return;
            }
            if let Some(task) = task {
                if protected.tasks.contains(task) {
                    return;
                }
            } else if matches!(&entry, Entry::Creator(creator) if protected.creators.contains(*creator))
            {
                return;
            }
            let missing_owner =
                !protected.live.contains(owner) && facts.conversation_missing(owner);
            let fact = task.map(|task| facts.task(task));
            let (rank, subject) = match (fact, task) {
                (Some(TaskFact::Missing), Some(task)) => (Rank::Dead, Subject::Task(task)),
                _ if missing_owner
                    && !matches!(&entry, Entry::Created(task) if self.publication(task).is_some_and(|publication| publication.opted_in_at.is_some())) =>
                {
                    (Rank::Dead, Subject::Conversation(owner))
                }
                (Some(TaskFact::Closed(at)), Some(task)) => (
                    if with_events.contains(task) {
                        Rank::ClosedWithEvent(at)
                    } else {
                        Rank::Closed(at)
                    },
                    Subject::Task(task),
                ),
                _ => return,
            };
            let subject = if local {
                let Entry::Watch(task, owner) = &entry else {
                    return;
                };
                Subject::SingleWatch(task, owner)
            } else {
                subject
            };
            groups.entry((rank, subject)).or_default().push(entry);
        };
        for (task, owners) in &self.subscribers {
            for owner in owners {
                consider(Entry::Watch(task, owner), Some(task.as_str()), owner);
            }
        }
        if !local {
            for (task, (owner, _)) in &self.created_tasks {
                consider(Entry::Created(task), Some(task.as_str()), owner);
            }
            let creators: BTreeSet<_> = self
                .delegated_creators
                .keys()
                .chain(self.creator_launches.keys())
                .collect();
            for creator in creators {
                let owner = self
                    .delegated_creators
                    .get(creator)
                    .map_or(creator.as_str(), String::as_str);
                consider(Entry::Creator(creator), None, owner);
            }
        }
        groups
            .into_iter()
            .filter(|(_, entries)| {
                limit.is_none_or(|limit| entries.iter().any(|entry| limit.includes(entry, self)))
            })
            .map(|((rank, _), entries)| {
                Eviction(rank, entries.into_iter().map(Removal::from).collect())
            })
            .collect()
    }
}

pub struct Edit<'a, F> {
    watches: &'a mut Watches,
    facts: &'a mut F,
    protected: Protection,
}

impl<'a, F: Facts> Edit<'a, F> {
    pub fn new(watches: &'a mut Watches, facts: &'a mut F) -> Self {
        Self {
            watches,
            facts,
            protected: Protection::default(),
        }
    }

    pub fn finish(self) -> Protection {
        self.protected
    }

    fn make_room(&mut self, limit: Limit<'_>) {
        for candidate in self
            .watches
            .evictions_for(self.facts, &self.protected, Some(limit))
            .into_iter()
            .take(BATCH)
        {
            candidate.remove(self.watches);
        }
    }

    fn make_watch_room(&mut self, subscriber: &str) {
        if let Err(limit) = self.watches.check_watch_capacity(subscriber) {
            self.make_room(limit);
        }
    }

    pub fn subscribe(&mut self, task: &str, subscriber: &str) -> Result<(), String> {
        self.protected.tasks.insert(task.into());
        self.protected.live.insert(subscriber.into());
        if !self.watches.contains(task, subscriber) {
            if let Err(limit) = self.watches.check_watch_capacity(subscriber) {
                self.make_room(limit);
                return self.watches.subscribe(task, subscriber);
            }
            self.watches.insert_watch(task, subscriber);
        }
        Ok(())
    }

    pub fn subscribe_all(&mut self, tasks: &[String], subscriber: &str) -> Result<(), String> {
        self.protected.tasks.extend(tasks.iter().cloned());
        for task in tasks {
            self.subscribe(task, subscriber)?;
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
        self.protected.creators.insert(creator.clone());
        self.protected.live.insert(subscriber.clone());
        if let Err(limit) = self.watches.check_creator_capacity() {
            self.make_room(limit);
        }
        if subscribe {
            self.make_watch_room(&subscriber);
        }
        self.watches
            .delegate(creator, subscriber, request_id, subscribe)
    }

    pub fn look_after(
        &mut self,
        creator: &str,
        request_id: &str,
        watcher: &str,
        care: Care,
    ) -> Result<(), String> {
        self.protected.creators.insert(creator.into());
        self.protected.live.insert(watcher.into());
        if let Err(limit) = self.watches.check_creator_capacity() {
            self.make_room(limit);
            self.watches
                .check_creator_capacity()
                .map_err(Limit::message)?;
        }
        if !care.held_by_duty(watcher) {
            self.make_watch_room(watcher);
            self.watches
                .check_watch_capacity(watcher)
                .map_err(Limit::message)?;
        }
        let watches = &mut self.watches;
        watches
            .creator_request_ids
            .insert(creator.into(), request_id.into());
        watches
            .delegated_creators
            .insert(creator.into(), watcher.into());
        watches.looked_after.insert(creator.into(), care);
        Ok(())
    }

    pub fn hand_over(&mut self, creator: &str, watcher: &str) {
        self.protected.creators.insert(creator.into());
        self.protected.live.insert(watcher.into());
        let prior = self.watches.delegated_creators.get(creator).cloned();
        self.watches.hand_over(creator, watcher);
        if let Some(prior) = prior.filter(|prior| prior != watcher) {
            self.move_watches(creator, &prior, watcher);
        }
    }

    /// A Duty conversation that takes a planner over also watches what it published.
    fn move_watches(&mut self, creator: &str, from: &str, to: &str) {
        let claimed = self
            .watches
            .looked_after
            .get(creator)
            .is_some_and(|care| !care.unclaimed(to));
        if !claimed || self.watches.creators_without_watch.contains(creator) {
            return;
        }
        let tasks: Vec<String> = self
            .watches
            .published_by(creator)
            .map(str::to_owned)
            .collect();
        for task in &tasks {
            self.watches.remove_watch(task, from);
            // A full store keeps the handover; Duty watches the task when it next hears of it.
            let _ = self.subscribe(task, to);
        }
    }

    pub fn finish_ready(&mut self, task: &str, identity: &str, event: IdleEvent) -> Option<String> {
        self.protected.tasks.insert(task.into());
        self.watches.finish_ready(task, identity, event)
    }

    pub fn record_creator_launch(
        &mut self,
        creator: &str,
        opted_in_at: Option<i64>,
    ) -> Result<(), String> {
        self.protected.creators.insert(creator.into());
        if self.watches.creator_launches.contains_key(creator) {
            return Err("The creation choice was already recorded".into());
        }
        if !self.watches.delegated_creators.contains_key(creator) {
            if let Err(limit) = self.watches.check_creator_capacity() {
                self.make_room(limit);
                self.watches
                    .check_creator_capacity()
                    .map_err(Limit::message)?;
            }
        }
        self.watches
            .creator_launches
            .insert(creator.into(), opted_in_at);
        Ok(())
    }

    pub fn bind_creator(
        &mut self,
        creator: &str,
        task: &str,
        identity: &str,
    ) -> Result<(), String> {
        self.protected.tasks.insert(task.into());
        self.protected.creators.insert(creator.into());
        self.protected.live.insert(creator.into());
        if self.watches.needs_creator_binding(task) {
            if let Err(limit) = self.watches.check_created_capacity(task) {
                self.make_room(limit);
            }
            if let Some(subscriber) = self
                .watches
                .unreserved_creator_watch(creator, task)
                .map(str::to_owned)
            {
                self.make_watch_room(&subscriber);
            }
        }
        self.watches.bind_creator(creator, task, identity)
    }

    pub fn retain(&mut self, subscriber: &str, event: IdleEvent) {
        if event.source.creator_request_id.is_some() {
            self.protected
                .creators
                .insert(event.payload.transcript.clone());
        } else {
            self.protected.tasks.insert(event.source.task.clone());
        }
        self.watches.retain(subscriber, event);
    }

    pub fn unsubscribe(&mut self, task: &str, subscriber: &str) -> bool {
        self.watches.unsubscribe(task, subscriber)
    }

    pub fn acknowledge(&mut self, subscriber: &str, events: &[IdleEvent]) {
        self.watches.acknowledge(subscriber, events);
    }
}

impl<F> Deref for Edit<'_, F> {
    type Target = Watches;

    fn deref(&self) -> &Self::Target {
        self.watches
    }
}

#[cfg(test)]
mod tests;
