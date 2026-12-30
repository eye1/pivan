use super::{IdleEvent, Role, Watches};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Care {
    pub epic: String,
    pub planner_session_id: String,
    pub assistant: Option<String>,
    pub since_ms: i64,
}

impl Care {
    pub fn duty_watcher(epic: &str) -> String {
        format!("duty:{epic}")
    }

    pub fn held_by_duty(&self, watcher: &str) -> bool {
        self.assistant.as_deref() != Some(watcher)
    }

    /// Held for a Duty conversation that does not exist yet.
    pub fn unclaimed(&self, watcher: &str) -> bool {
        watcher == Self::duty_watcher(&self.epic)
    }
}

impl Watches {
    pub fn care(&self, creator: &str) -> Option<(&Care, &str)> {
        Some((
            self.looked_after.get(creator)?,
            self.delegated_creators.get(creator)?,
        ))
    }

    pub fn delegated(&self, creator: &str) -> bool {
        self.delegated_creators.contains_key(creator)
    }

    pub fn cares(&self) -> impl Iterator<Item = (&str, &Care, &str)> {
        self.looked_after.iter().filter_map(|(creator, care)| {
            Some((
                creator.as_str(),
                care,
                self.delegated_creators.get(creator)?.as_str(),
            ))
        })
    }

    pub fn creator_request(&self, creator: &str) -> Option<&str> {
        self.creator_request_ids.get(creator).map(String::as_str)
    }

    pub fn published_by<'a>(&'a self, creator: &'a str) -> impl Iterator<Item = &'a str> {
        self.publications
            .iter()
            .filter(move |(_, publication)| publication.creator == creator)
            .map(|(task, _)| task.as_str())
    }

    pub(super) fn looks_after(&self, subscriber: &str, event: &IdleEvent) -> bool {
        event.source.role == Role::Planning
            && self
                .care(&event.payload.transcript)
                .is_some_and(|(_, watcher)| watcher == subscriber)
    }

    pub(super) fn hand_over(&mut self, creator: &str, watcher: &str) {
        if !self.looked_after.contains_key(creator) {
            return;
        }
        let Some(prior) = self
            .delegated_creators
            .get_mut(creator)
            .filter(|prior| prior.as_str() != watcher)
            .map(|prior| std::mem::replace(prior, watcher.to_owned()))
        else {
            return;
        };
        let tasks: Vec<String> = self.published_by(creator).map(str::to_owned).collect();
        for task in &tasks {
            if let Some((owner, _)) = self.created_tasks.get_mut(task) {
                watcher.clone_into(owner);
            }
            if let Some(recipient) = self
                .publications
                .get_mut(task)
                .and_then(|publication| publication.ready.as_mut())
            {
                watcher.clone_into(&mut recipient.assistant);
            }
        }
        self.move_events(creator, &prior, watcher);
    }

    fn move_events(&mut self, creator: &str, from: &str, to: &str) {
        let Some(pending) = self.inbox.remove(from) else {
            return;
        };
        let (moved, kept): (Vec<_>, Vec<_>) = pending
            .into_iter()
            .partition(|event| event.payload.transcript == creator);
        if !kept.is_empty() {
            self.inbox.insert(from.into(), kept);
        }
        if !moved.is_empty() {
            self.inbox.entry(to.into()).or_default().extend(moved);
        }
    }
}

#[cfg(test)]
mod tests;
