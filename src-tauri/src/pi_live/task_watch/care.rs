use super::{owns_conversation, store, Binding, PiRpcSessionHandle};
use pivan_domain::pi_live::task_watch::{care::Care, Watches};
use serde_json::{json, Value};
use std::{collections::HashMap, path::Path};

type Handles = HashMap<String, PiRpcSessionHandle>;

pub(super) struct Listener {
    pub(super) watcher: Option<String>,
    pub(super) assistant: Option<String>,
    pub(super) request: Option<String>,
    pub(super) waiting_epic: Option<String>,
}

pub(super) struct Waiting {
    pub(super) creator: String,
    pub(super) request: Option<String>,
    pub(super) unclaimed: bool,
}

pub(super) struct Taken {
    pub(super) creators: Vec<String>,
    pub(super) moved: bool,
}

enum DutyTab {
    Live(String),
    Stopped,
    Closed,
}

fn duty_tab(handles: &Handles, workspace: &str, epic: &str) -> DutyTab {
    handles
        .values()
        .find_map(|handle| {
            let duty = handle.task_watch.duty.as_deref()?;
            (duty.workspace() == workspace && duty.epic() == epic).then(|| {
                match handle.task_watch.binding() {
                    Some(binding) if !duty.stopped() => DutyTab::Live(binding.transcript.clone()),
                    _ => DutyTab::Stopped,
                }
            })
        })
        .unwrap_or(DutyTab::Closed)
}

pub(super) fn picked_up(workspace: &str, care: &Care) -> bool {
    crate::duty::on_since(workspace).is_some_and(|since| care.since_ms > since)
}

fn live<'a>(
    handles: &'a Handles,
    workspace: &str,
    transcript: &str,
) -> Option<(&'a String, &'a PiRpcSessionHandle)> {
    handles.iter().find(|(_, handle)| {
        handle.task_watch.binding().is_some_and(|binding| {
            binding.workspace == workspace && binding.transcript == transcript
        })
    })
}

pub(super) fn listener(handles: &Handles, planner: &Binding) -> Result<Option<Listener>, String> {
    let workspace = &planner.workspace;
    let creator = &planner.transcript;
    let Some((care, watcher, request)) = store::read(&planner.store, workspace, |w| {
        let (care, watcher) = w.care(creator)?;
        let request = w.creator_request(creator).map(str::to_owned);
        Some((care.clone(), watcher.to_owned(), request))
    })?
    else {
        return Ok(None);
    };
    let held_by_duty = care.held_by_duty(&watcher);
    let assistant_is_live = !held_by_duty
        && live(handles, workspace, &watcher)
            .is_some_and(|(_, handle)| handle.task_watch.assistant().is_some());
    let mut waiting_epic = None;
    let target = if assistant_is_live {
        Some(watcher.clone())
    } else if picked_up(workspace, &care) {
        Some(match duty_tab(handles, workspace, &care.epic) {
            DutyTab::Live(transcript) => transcript,
            DutyTab::Stopped => Care::duty_watcher(&care.epic),
            DutyTab::Closed => {
                waiting_epic = Some(care.epic.clone());
                Care::duty_watcher(&care.epic)
            }
        })
    } else {
        (!held_by_duty).then(|| watcher.clone())
    };
    if let Some(target) = target.as_deref().filter(|target| *target != watcher) {
        store::update(&planner.store, workspace, |w| {
            w.hand_over(creator, target);
            Ok(())
        })?;
    }
    Ok(Some(Listener {
        watcher: target,
        assistant: care.assistant,
        request,
        waiting_epic,
    }))
}

fn held<'a>(
    watches: &'a Watches,
    workspace: &'a str,
    epic: &'a str,
) -> impl Iterator<Item = (&'a str, &'a str)> {
    watches
        .cares()
        .filter(move |(_, care, watcher)| {
            care.epic == epic && care.held_by_duty(watcher) && picked_up(workspace, care)
        })
        .map(|(creator, _, watcher)| (creator, watcher))
}

pub(super) fn waiting(
    handles: &Handles,
    store: &Path,
    workspace: &str,
    epic: &str,
) -> Vec<Waiting> {
    let placeholder = Care::duty_watcher(epic);
    store::read(store, workspace, |w| {
        held(w, workspace, epic)
            .filter(|(creator, _)| live(handles, workspace, creator).is_some())
            .map(|(creator, watcher)| Waiting {
                creator: creator.into(),
                request: w.creator_request(creator).map(str::to_owned),
                unclaimed: watcher == placeholder,
            })
            .collect()
    })
    .unwrap_or_else(|error| {
        eprintln!("[duty] {error}; cannot list planners");
        Vec::new()
    })
}

pub(super) fn take(store: &Path, workspace: &str, epic: &str, duty: &str) -> Result<Taken, String> {
    let held = store::read(store, workspace, |w| {
        held(w, workspace, epic)
            .map(|(creator, watcher)| (creator.to_owned(), watcher != duty))
            .collect::<Vec<_>>()
    })?;
    let moved = held.iter().any(|(_, other)| *other);
    if moved {
        store::update(store, workspace, |w| {
            for (creator, _) in &held {
                w.hand_over(creator, duty);
            }
            Ok(())
        })?;
    }
    Ok(Taken {
        creators: held.into_iter().map(|(creator, _)| creator).collect(),
        moved,
    })
}

pub(super) fn held_by_duty(store: &Path, workspace: &str, task: &str) -> bool {
    store::read(store, workspace, |w| {
        w.publication(task)
            .and_then(|publication| w.care(&publication.creator))
            .is_some_and(|(care, watcher)| care.held_by_duty(watcher) && picked_up(workspace, care))
    })
    .unwrap_or(false)
}

pub(super) fn duty_cares_for(
    handles: &Handles,
    duty: &Binding,
    epic: &str,
    session_id: &str,
) -> bool {
    let Some(planner) = handles
        .get(session_id)
        .filter(|handle| !handle.watch_role().is_side_session())
        .and_then(|handle| handle.task_watch.binding())
        .filter(|binding| binding.workspace == duty.workspace)
    else {
        return false;
    };
    store::read(&duty.store, &duty.workspace, |w| {
        w.care(&planner.transcript).is_some_and(|(care, watcher)| {
            care.epic == epic
                && watcher == duty.transcript
                && care.held_by_duty(watcher)
                && picked_up(&duty.workspace, care)
        })
    })
    .unwrap_or(false)
}

pub(super) fn planner<'a>(
    handles: &'a Handles,
    watcher: &Binding,
    request: &str,
) -> Option<(&'a String, &'a PiRpcSessionHandle)> {
    let creator = store::read(&watcher.store, &watcher.workspace, |w| {
        w.cares()
            .find(|(creator, _, current)| {
                *current == watcher.transcript && w.creator_request(creator) == Some(request)
            })
            .map(|(creator, _, _)| creator.to_owned())
    })
    .ok()??;
    let target = Binding {
        transcript: creator,
        ..watcher.clone()
    };
    handles
        .iter()
        .find(|(_, handle)| owns_conversation(handle, &target))
}

pub(super) fn planners(handles: &Handles, duty: &Binding) -> Result<Vec<Value>, String> {
    store::read(&duty.store, &duty.workspace, |w| {
        w.cares()
            .filter(|(_, care, watcher)| {
                *watcher == duty.transcript && picked_up(&duty.workspace, care)
            })
            .filter_map(|(creator, _, _)| {
                let (session_id, _) = live(handles, &duty.workspace, creator)?;
                let tasks: Vec<_> = w.published_by(creator).collect();
                let autostart = tasks.iter().any(|task| {
                    w.publication(task)
                        .is_some_and(|publication| publication.opted_in_at.is_some())
                });
                Some(json!({
                    "sessionId": session_id,
                    "creatorRequestId": w.creator_request(creator),
                    "transcript": creator,
                    "tasks": tasks,
                    "autostart": autostart,
                }))
            })
            .collect()
    })
}

#[cfg(test)]
#[path = "care_tests.rs"]
mod tests;
