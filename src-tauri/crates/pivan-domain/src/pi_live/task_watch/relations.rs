use super::Watches;
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Serialize)]
pub struct SessionRelations {
    creators: Vec<CreatorRelation>,
    tasks: Vec<TaskRelation>,
}

#[derive(Serialize)]
struct CreatorRelation {
    transcript: String,
    coordinator: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskRelation {
    task: String,
    created_by: Option<String>,
    watchers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duty_coordinator: Option<String>,
}

impl Watches {
    pub fn relations(&self, duty_coordinator: impl Fn(&str) -> Option<String>) -> SessionRelations {
        let tasks: BTreeSet<_> = self
            .created_tasks
            .keys()
            .chain(self.subscribers.keys())
            .collect();
        SessionRelations {
            creators: self
                .delegated_creators
                .iter()
                .filter(|(transcript, _)| self.creator_request_ids.contains_key(*transcript))
                .map(|(transcript, coordinator)| CreatorRelation {
                    transcript: transcript.clone(),
                    coordinator: coordinator.clone(),
                })
                .collect(),
            tasks: tasks
                .into_iter()
                .map(|task| TaskRelation {
                    task: task.clone(),
                    created_by: self.created_tasks.get(task).map(|(owner, _)| owner.clone()),
                    watchers: self.subscribers(task).cloned().collect(),
                    duty_coordinator: duty_coordinator(task),
                })
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests;
