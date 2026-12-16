use pivan_domain::task::metadata::{KanbanClassification, KanbanMetadata};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(crate) struct TaskWorld<'a> {
    root: &'a Path,
}

impl<'a> TaskWorld<'a> {
    pub(crate) fn new(root: &'a Path) -> Self {
        Self { root }
    }

    pub(crate) fn epic(&self, name: &str) -> PathBuf {
        let epic = self.root.join("epics").join(name);
        fs::create_dir_all(&epic).unwrap();
        epic
    }

    pub(crate) fn task(&self, epic: &str, name: &str, status: &str) -> PathBuf {
        let task = self.epic(epic).join(name);
        fs::create_dir(&task).unwrap();
        write_status(&task, status);
        task
    }
}

pub(crate) fn write_status(task: &Path, status: &str) {
    fs::write(task.join("checklist.md"), format!("## Status: {status}\n")).unwrap();
}

pub(crate) fn kanban(lane: &str, substate: &str) -> KanbanMetadata {
    KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "test".into(),
            area: "kanban".into(),
            extensions: Default::default(),
        }),
        current_lane: Some(lane.into()),
        substate: Some(substate.into()),
        ..Default::default()
    }
}

pub(crate) fn write_kanban(task: &Path, metadata: &KanbanMetadata) {
    fs::write(
        task.join("kanban.json"),
        serde_json::to_vec(metadata).unwrap(),
    )
    .unwrap();
}
