use super::{
    delivery, idle_event, starts, store, task_reference, Binding, EventLoopEmitter, Sessions,
};
use crate::duty::work::read_optional;
use pivan_domain::{
    pi_live::task_watch::{ready::PLAN_READY, turn::Response, Role},
    task::metadata::parse_task_creation_state_marker,
};
use std::{collections::BTreeSet, path::Path};
use tauri::{AppHandle, Runtime};

#[derive(Clone, Copy)]
pub(super) enum Scope<'a> {
    Workspace,
    Task(&'a str),
    Creator(&'a str),
}

fn finalized(folder: &Path) -> bool {
    read_optional(&folder.join("checklist.md")).is_ok_and(|text| {
        text.as_deref()
            .and_then(parse_task_creation_state_marker)
            .as_deref()
            == Some("finalized")
    })
}

pub(super) fn announce<R: Runtime>(
    app: &AppHandle<R>,
    sessions: &Sessions,
    workspace: &str,
    scope: Scope<'_>,
) -> Result<(), String> {
    let root = Path::new(workspace);
    let storage = store::path()?;
    let candidates = store::read(&storage, workspace, |watches| {
        watches
            .pending_ready()
            .filter_map(|(task, publication, recipient)| {
                let in_scope = match scope {
                    Scope::Workspace => true,
                    Scope::Task(path) => path == task,
                    Scope::Creator(creator) => creator == publication.creator,
                };
                if !in_scope {
                    return None;
                }
                task_reference(root, task, true).ok()?;
                let folder = root.join(task);
                let identity = crate::task_successor::directory_identity(&folder).ok()?;
                if identity != publication.identity || !finalized(&folder) {
                    return None;
                }
                let binding = Binding {
                    workspace: workspace.into(),
                    transcript: publication.creator.clone(),
                    store: storage.clone(),
                };
                let choice = if publication.opted_in_at.is_some() {
                    "on"
                } else {
                    "off"
                };
                let event = idle_event(
                    &binding,
                    task.into(),
                    None,
                    &recipient.planner_session_id,
                    Role::Planning,
                    PLAN_READY,
                    Response {
                        text: format!("Plan ready. Autostart: {choice}."),
                        truncated: false,
                        error: false,
                        stop: false,
                    },
                );
                Some((task.to_owned(), publication.clone(), event))
            })
            .collect::<Vec<_>>()
    })?;
    if candidates.is_empty() {
        return Ok(());
    }
    let mut handles = sessions.lock().map_err(|error| error.to_string())?;
    let live = starts::Live::observe(&handles, workspace);
    let eligible: Vec<_> = candidates
        .into_iter()
        .filter(|(_, publication, _)| !live.planner_busy(publication))
        .collect();
    if eligible.is_empty() {
        return Ok(());
    }
    let recipients = store::update(&storage, workspace, |watches| {
        Ok(eligible
            .into_iter()
            .filter_map(|(task, publication, event)| {
                watches.finish_ready(&task, &publication.identity, event)
            })
            .collect::<BTreeSet<_>>())
    })?;
    let wake: Vec<_> = handles
        .iter_mut()
        .filter_map(|(sid, handle)| {
            handle.task_watch.binding().filter(|binding| {
                binding.workspace == workspace && recipients.contains(&binding.transcript)
            })?;
            handle.task_watch.restore_pending = true;
            Some(sid.clone())
        })
        .collect();
    drop(handles);
    for sid in wake {
        delivery::schedule(
            sessions,
            &EventLoopEmitter::new(app.clone(), sid.clone(), 0),
            &sid,
        );
    }
    Ok(())
}
