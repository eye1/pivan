use super::daily::worker_task;
use super::sources::planner_file_name;
use crate::task::identity::valid_epic_id;
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Default)]
pub struct EpicRecords {
    published: HashMap<String, String>,
    saved: HashMap<(String, String), String>,
}

impl EpicRecords {
    pub fn add_published(&mut self, file_name: String, epic: &str) {
        if !valid_epic_id(epic) {
            return;
        }
        let kept = self
            .published
            .entry(file_name)
            .or_insert_with(|| epic.to_owned());
        if epic < kept.as_str() {
            epic.clone_into(kept);
        }
    }

    pub fn add_saved(&mut self, file_name: String, header_id: String, epic: Option<String>) {
        let key = (file_name, header_id);
        match epic.filter(|epic| valid_epic_id(epic)) {
            Some(epic) => self.saved.insert(key, epic),
            None => self.saved.remove(&key),
        };
    }

    pub(super) fn epic_of<'a>(&'a self, file_name: &'a str, header_id: &str) -> Option<&'a str> {
        file_name_epic(file_name)
            .or_else(|| self.published.get(file_name).map(String::as_str))
            .or_else(|| {
                let key = (file_name.to_owned(), header_id.to_owned());
                self.saved.get(&key).map(String::as_str)
            })
    }
}

fn file_name_epic(file_name: &str) -> Option<&str> {
    if !file_name.starts_with("kanban__") {
        return None;
    }
    let (folder, _task) = worker_task(file_name)?;
    let (id, _slug) = folder.split_once('-')?;
    valid_epic_id(id).then_some(id)
}

pub fn recorded_planner(kanban_json: &str) -> Result<Option<String>, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Record {
        planner_session_path: Option<String>,
    }
    let record: Record = serde_json::from_str(kanban_json)
        .map_err(|error| format!("the task's kanban.json cannot be read: {error}"))?;
    Ok(record
        .planner_session_path
        .as_deref()
        .and_then(planner_file_name))
}
