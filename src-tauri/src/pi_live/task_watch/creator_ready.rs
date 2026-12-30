use super::{
    delivery, idle_event, starts, store, task_reference, Binding, EventLoopEmitter, IdleEvent,
    Sessions,
};
use crate::duty::work::read_optional;
use pivan_domain::{
    pi_live::task_watch::{
        ready::{Recipient, PLAN_READY},
        turn::Response,
        Publication, Role, Watches,
    },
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

type Ready = (String, Publication, Recipient);

fn ready(
    watches: &Watches,
    root: &Path,
    include: impl Fn(&str, &Publication, &Recipient) -> bool,
) -> Vec<Ready> {
    watches
        .pending_ready()
        .filter(|(task, publication, recipient)| {
            include(task, publication, recipient)
                && task_reference(root, task, true).is_ok()
                && finalized(&root.join(task))
                && crate::task_successor::directory_identity(&root.join(task))
                    .is_ok_and(|identity| identity == publication.identity)
        })
        .map(|(task, publication, recipient)| {
            (task.to_owned(), publication.clone(), recipient.clone())
        })
        .collect()
}

fn ready_event(
    storage: &Path,
    workspace: &str,
    (task, publication, recipient): &Ready,
    reply: Option<&Response>,
) -> IdleEvent {
    let binding = Binding {
        workspace: workspace.into(),
        transcript: publication.creator.clone(),
        store: storage.to_owned(),
    };
    let choice = if publication.opted_in_at.is_some() {
        "on"
    } else {
        "off"
    };
    let mut text = format!("Plan ready. Autostart: {choice}.");
    if let Some(reply) = reply.filter(|reply| !reply.text.is_empty()) {
        text.push_str("\n\n");
        text.push_str(&reply.text);
    }
    idle_event(
        &binding,
        task.clone(),
        None,
        &recipient.planner_session_id,
        Role::Planning,
        PLAN_READY,
        Response {
            text,
            truncated: reply.is_some_and(|reply| reply.truncated),
            error: false,
            stop: false,
        },
    )
}

fn finish(
    storage: &Path,
    workspace: &str,
    candidates: Vec<(Ready, IdleEvent)>,
) -> Result<BTreeSet<String>, String> {
    store::update(storage, workspace, |watches| {
        Ok(candidates
            .into_iter()
            .filter_map(|((task, publication, _), event)| {
                watches.finish_ready(&task, &publication.identity, event)
            })
            .collect())
    })
}

pub(super) fn settle(planner: &Binding, watcher: &str, reply: &Response) -> Result<bool, String> {
    let root = Path::new(&planner.workspace);
    let found = store::read(&planner.store, &planner.workspace, |watches| {
        ready(watches, root, |_, publication, recipient| {
            publication.creator == planner.transcript && recipient.assistant == watcher
        })
    })?;
    let candidates: Vec<_> = found
        .into_iter()
        .enumerate()
        .map(|(index, found)| {
            let reply = (index == 0).then_some(reply);
            let event = ready_event(&planner.store, &planner.workspace, &found, reply);
            (found, event)
        })
        .collect();
    if candidates.is_empty() {
        return Ok(false);
    }
    Ok(!finish(&planner.store, &planner.workspace, candidates)?.is_empty())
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
        ready(watches, root, |task, publication, _| match scope {
            Scope::Workspace => true,
            Scope::Task(path) => path == task,
            Scope::Creator(creator) => creator == publication.creator,
        })
    })?;
    if candidates.is_empty() {
        return Ok(());
    }
    let mut handles = sessions.lock().map_err(|error| error.to_string())?;
    let live = starts::Live::observe(&handles, workspace);
    let eligible: Vec<_> = candidates
        .into_iter()
        .filter(|(_, publication, _)| !live.planner_busy(publication))
        .map(|found| {
            let event = ready_event(&storage, workspace, &found, None);
            (found, event)
        })
        .collect();
    if eligible.is_empty() {
        return Ok(());
    }
    let planners: Vec<String> = eligible
        .iter()
        .map(|((_, publication, _), _)| publication.creator.clone())
        .collect();
    let recipients = finish(&storage, workspace, eligible)?;
    for recipient in &recipients {
        let watcher = Binding {
            workspace: workspace.into(),
            transcript: recipient.clone(),
            store: storage.clone(),
        };
        for planner in &planners {
            super::duty::plan_announced(&mut handles, &storage, &watcher, planner);
        }
    }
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
