use super::super::task_text;
use pivan_domain::task::identity::{task_parts, valid_epic_id};
use pivan_domain::task::session_details::{recorded_planner, EpicRecords};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub(super) fn read(workspace: &Path, records_root: &Path) -> EpicRecords {
    let mut records = EpicRecords::default();
    read_published(workspace, &mut records);
    for saved in crate::pi_session_grouping::saved_epics(records_root, workspace) {
        records.add_saved(saved.file_name, saved.header_id, saved.epic_id);
    }
    records
}

fn folders(parent: &Path) -> Vec<(String, PathBuf)> {
    let entries = match fs::read_dir(parent) {
        Ok(entries) => entries,
        Err(error) => {
            if error.kind() != io::ErrorKind::NotFound {
                eprintln!("Session cost: cannot list {}: {error}", parent.display());
            }
            return Vec::new();
        }
    };
    entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| Some((entry.file_name().into_string().ok()?, entry.path())))
        .collect()
}

fn read_published(workspace: &Path, records: &mut EpicRecords) {
    for (epic, epic_folder) in folders(&workspace.join("epics")) {
        let Some((epic, _)) = epic.split_once('-').filter(|(id, _)| valid_epic_id(id)) else {
            continue;
        };
        for (task, task_folder) in folders(&epic_folder) {
            if task_parts(&task).is_none() {
                continue;
            }
            let planner = task_text(&task_folder, "kanban.json")
                .and_then(|text| text.as_deref().map_or(Ok(None), recorded_planner));
            match planner {
                Ok(Some(file_name)) => records.add_published(file_name, epic),
                Ok(None) => {}
                Err(problem) => eprintln!("Session cost: {epic}/{task}: {problem}"),
            }
        }
    }
}
