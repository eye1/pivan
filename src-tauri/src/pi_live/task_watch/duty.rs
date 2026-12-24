use super::{
    store, task_reference, Binding, EventLoopEmitter, PiRpcSessionHandle, Role, Sessions,
    WatchSession,
};
use crate::duty::{self, work, Lease, Trigger};
use crate::pi_rpc_ops::RpcGlobalState;
use pivan_application::workspace::task_path_for_hint;
use pivan_domain::duty::{check_start, ItemState, OpenItem, StartTarget};
use pivan_domain::pi_live::task_watch::delivery::Queued;
use pivan_domain::task_authority::CoordinatorGrant;
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

type Handles = HashMap<String, PiRpcSessionHandle>;

pub(crate) struct DutySession {
    lease: Lease,
    grant: CoordinatorGrant,
    stopped: AtomicBool,
    started: BTreeSet<String>,
    seen: BTreeSet<String>,
    told: BTreeSet<(String, i64)>,
}

impl DutySession {
    pub(super) fn new(lease: Lease, session_id: &str, items: &[OpenItem]) -> Self {
        let mut duty = Self {
            lease,
            grant: CoordinatorGrant {
                session_id: session_id.into(),
                grant_id: uuid::Uuid::new_v4().simple().to_string(),
                enabled_at: super::now(),
            },
            stopped: AtomicBool::new(false),
            started: BTreeSet::new(),
            seen: BTreeSet::new(),
            told: BTreeSet::new(),
        };
        duty.observe(items);
        duty
    }

    pub(crate) fn epic(&self) -> &str {
        &self.lease.epic
    }

    pub(super) fn workspace(&self) -> &str {
        &self.lease.workspace
    }

    pub(super) fn since(&self) -> Option<i64> {
        duty::on_since(self.workspace(), self.epic())
    }

    pub(super) fn stopped(&self) -> bool {
        self.stopped.load(Ordering::Acquire)
    }

    pub(super) fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
    }

    pub(super) fn grant(&self) -> Option<CoordinatorGrant> {
        (!self.stopped() && self.since().is_some()).then(|| self.grant.clone())
    }

    pub(super) fn started(&self, session_id: &str) -> bool {
        self.started.contains(session_id)
    }

    pub(super) fn record_started(&mut self, session_id: &str) {
        self.started.insert(session_id.into());
    }

    pub(super) fn told(&self) -> BTreeSet<(String, i64)> {
        self.told.clone()
    }

    fn observe(&mut self, items: &[OpenItem]) -> Vec<OpenItem> {
        items
            .iter()
            .filter(|item| {
                self.seen.insert(item.task.clone());
                self.told.insert((item.task.clone(), item.closed_at_ms))
            })
            .cloned()
            .collect()
    }
}

fn coordinators(handles: &Handles, workspace: &str) -> BTreeSet<String> {
    handles
        .values()
        .filter(|handle| {
            handle
                .task_watch
                .coordinator
                .as_ref()
                .is_some_and(|control| control.grant().is_some())
        })
        .filter_map(|handle| handle.task_watch.binding())
        .filter(|binding| binding.workspace == workspace)
        .map(|binding| binding.transcript.clone())
        .collect()
}

pub(super) fn unwatched(
    handles: &Handles,
    store: &Path,
    workspace: &str,
    mut items: Vec<OpenItem>,
) -> Vec<OpenItem> {
    let coordinators = coordinators(handles, workspace);
    if coordinators.is_empty() || items.is_empty() {
        return items;
    }
    let read = store::read(store, workspace, |watches| {
        items.retain(|item| {
            !watches
                .subscribers(&item.task)
                .any(|subscriber| coordinators.contains(subscriber))
        });
    });
    match read {
        Ok(()) => items,
        Err(error) => {
            eprintln!("[duty] {error}; leaving tasks to coordinators");
            Vec::new()
        }
    }
}

#[derive(Clone)]
pub(super) struct Snapshot {
    pub(super) grant: CoordinatorGrant,
    active: bool,
    workspace: String,
    epic: String,
    seen: BTreeSet<String>,
    coordinators: BTreeSet<String>,
    store: PathBuf,
}

pub(super) fn snapshot(handles: &Handles, session_id: &str) -> Option<Snapshot> {
    let handle = handles.get(session_id)?;
    let duty = handle.task_watch.duty.as_deref()?;
    Some(Snapshot {
        grant: duty.grant.clone(),
        active: duty.grant().is_some(),
        workspace: duty.workspace().into(),
        epic: duty.epic().into(),
        seen: duty.seen.clone(),
        coordinators: coordinators(handles, duty.workspace()),
        store: handle.task_watch.binding()?.store.clone(),
    })
}

impl Snapshot {
    pub(super) fn check_start(&self, action: &str, task: &str) -> Result<(), String> {
        if !self.active {
            return Err("Duty is off for this epic or this session was stopped".into());
        }
        let workspace = Path::new(&self.workspace);
        let task = task_reference(workspace, task, true)?;
        if work::epic_of(&task) != Some(self.epic.as_str()) {
            return Err(format!("Task {task} is outside this duty session's epic"));
        }
        let since =
            duty::on_since(&self.workspace, &self.epic).ok_or("Duty is off for this epic")?;
        let item = if work::item(workspace, &task, since).is_some() {
            ItemState::Current
        } else if self.seen.contains(&task) {
            ItemState::Earlier
        } else {
            ItemState::Never
        };
        let coordinator_watched = !self.coordinators.is_empty()
            && store::read(&self.store, &self.workspace, |watches| {
                watches
                    .subscribers(&task)
                    .any(|subscriber| self.coordinators.contains(subscriber))
            })?;
        check_start(
            action,
            StartTarget {
                item,
                done: work::is_done(workspace, &task),
                coordinator_watched,
            },
        )
        .map_err(str::to_owned)
    }
}

pub(crate) fn check_spawn(
    handles: &Handles,
    caller: &str,
    task: &str,
    reviewer: bool,
) -> Result<(), String> {
    snapshot(handles, caller).map_or(Ok(()), |duty| {
        duty.check_start(if reviewer { "review" } else { "start" }, task)
    })
}

pub(super) enum Reconsidered {
    Nothing,
    Starting,
    Requested,
    Live { session_id: String, notified: bool },
}

pub(super) fn evaluate(
    handles: &mut Handles,
    slots: &std::sync::Arc<duty::Slots>,
    store: &Path,
    workspace: &str,
    epic: &str,
    items: Vec<OpenItem>,
    select: bool,
) -> Reconsidered {
    let items = unwatched(handles, store, workspace, items);
    let live = handles.iter_mut().find(|(_, handle)| {
        handle
            .task_watch
            .duty
            .as_ref()
            .is_some_and(|duty| duty.workspace() == workspace && duty.epic() == epic)
    });
    if let Some((session_id, handle)) = live {
        let session_id = session_id.clone();
        let mut notified = false;
        if let Some(duty) = handle.task_watch.duty.as_mut().filter(|d| !d.stopped()) {
            let new = duty.observe(&items);
            if !new.is_empty() {
                notified = handle
                    .task_watch
                    .enqueue(Queued::Notice(notice(epic, &new)));
            }
        }
        return Reconsidered::Live {
            session_id,
            notified,
        };
    }
    if items.is_empty() {
        Reconsidered::Nothing
    } else if slots.request(workspace, epic, select) {
        Reconsidered::Requested
    } else {
        Reconsidered::Starting
    }
}

fn notice(epic: &str, items: &[OpenItem]) -> String {
    let tasks = items
        .iter()
        .filter_map(|item| item.task.rsplit('/').next())
        .collect::<Vec<_>>()
        .join(", ");
    format!("New duty work in {epic}: {tasks}. Run `pivan-harness duty list`.")
}

fn sessions_on(handles: &Handles, workspace: &str, task: &str) -> Vec<Value> {
    handles
        .iter()
        .filter(|(_, handle)| {
            handle
                .task_watch
                .binding()
                .is_some_and(|binding| binding.workspace == workspace)
                && handle.task_path.as_deref().is_some_and(|path| {
                    task_reference(Path::new(workspace), path, false)
                        .is_ok_and(|reference| reference == task)
                })
        })
        .map(|(id, handle)| json!({"sessionId": id, "role": handle.watch_role()}))
        .collect()
}

pub(super) fn list(handles: &mut Handles, sid: &str, store: &Path) -> Result<Value, String> {
    let duty = handles
        .get(sid)
        .and_then(|handle| handle.task_watch.duty.as_deref())
        .ok_or("Only a duty session can list duty work")?;
    let (workspace, epic) = (duty.workspace().to_owned(), duty.epic().to_owned());
    let since = duty.since();
    let on = since.is_some() && !duty.stopped();
    let found = since.map_or_else(Vec::new, |since| {
        work::open_items(Path::new(&workspace), &epic, since)
    });
    let found = unwatched(handles, store, &workspace, found);
    let items: Vec<_> = found
        .iter()
        .map(|item| {
            json!({
                "task": item.task,
                "path": Path::new(&workspace).join(&item.task),
                "closedAt": chrono::DateTime::from_timestamp_millis(item.closed_at_ms)
                    .map(|at| at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)),
                "reviewDecided": item.review_decided,
                "unprocessedFriction": item.unprocessed_friction,
                "sessions": sessions_on(handles, &workspace, &item.task),
            })
        })
        .collect();
    if let Some(duty) = handles
        .get_mut(sid)
        .and_then(|handle| handle.task_watch.duty.as_mut())
    {
        duty.observe(&found);
    }
    Ok(json!({"status":"ok", "epic":epic, "on":on, "items":items}))
}

pub(super) struct CreatorSources {
    epic: String,
    live: BTreeSet<String>,
    channels: Vec<crate::pi_rpc_ops::SharedStartChannel>,
}

pub(super) fn creator_sources(handles: &Handles, sid: &str) -> Option<CreatorSources> {
    let duty = handles.get(sid)?.task_watch.duty.as_deref()?;
    Some(CreatorSources {
        epic: duty.epic().into(),
        live: handles.keys().cloned().collect(),
        channels: handles
            .values()
            .filter_map(|handle| handle.start_channel.clone())
            .collect(),
    })
}

pub(super) fn creators(sources: Option<CreatorSources>) -> Value {
    let Some(sources) = sources else {
        return json!([]);
    };
    let creators: Vec<Value> = sources
        .channels
        .iter()
        .filter_map(|channel| channel.lock().ok())
        .flat_map(|channel| channel.creators_in(&sources.epic))
        .filter(|(session_id, _)| sources.live.contains(session_id))
        .map(|(session_id, brief)| json!({"sessionId": session_id, "brief": brief}))
        .collect();
    Value::Array(creators)
}

pub(super) fn check_leave(handles: &Handles, sid: &str, leave: &[String]) -> Result<(), String> {
    let handle = handles
        .get(sid)
        .ok_or("Calling session is no longer live")?;
    let duty = handle
        .task_watch
        .duty
        .as_deref()
        .ok_or("Only a duty session can close itself")?;
    if duty.stopped() {
        return Err("Duty was stopped in this session; the operator closes it".into());
    }
    let helper = handles.iter().find(|(id, helper)| {
        duty.started(id) && matches!(helper.watch_role(), Role::Review | Role::Planning)
    });
    if let Some((id, _)) = helper {
        return Err(format!(
            "Reviewer or task creator {id} started here is still open; close it first"
        ));
    }
    let Some(since) = duty.since() else {
        return Ok(());
    };
    let binding = handle
        .task_watch
        .binding()
        .ok_or("Cannot confirm this conversation")?;
    let open = work::open_items(Path::new(duty.workspace()), duty.epic(), since);
    let open: Vec<_> = unwatched(handles, &binding.store, duty.workspace(), open)
        .into_iter()
        .filter(|item| {
            !leave.iter().any(|left| {
                left == &item.task || item.task.rsplit('/').next() == Some(left.as_str())
            })
        })
        .map(|item| item.task)
        .collect();
    if open.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "Duty work is still open: {}. Handle it, or name it with --leave",
            open.join(", ")
        ))
    }
}

impl WatchSession {
    pub(crate) fn duty_epic(&self) -> Option<String> {
        self.duty.as_ref().map(|duty| duty.epic().to_owned())
    }

    pub(super) fn stop_duty(&self) {
        if let Some(duty) = &self.duty {
            duty.stop();
        }
    }
}

pub(super) fn record_started(handles: &mut Handles, caller: &str, child: &str) {
    if let Some(duty) = handles
        .get_mut(caller)
        .and_then(|handle| handle.task_watch.duty.as_mut())
    {
        duty.record_started(child);
    }
}

pub(super) fn attach(handles: &mut Handles, sid: &str, lease: Lease, items: Vec<OpenItem>) {
    let store = handles
        .get(sid)
        .and_then(|handle| handle.task_watch.binding())
        .map(|binding: &Binding| binding.store.clone());
    let items = store.map_or_else(Vec::new, |store| {
        unwatched(handles, &store, &lease.workspace, items)
    });
    if let Some(handle) = handles.get_mut(sid) {
        handle.task_watch.duty = Some(Box::new(DutySession::new(lease, sid, &items)));
    }
}

pub(crate) fn reconsider<R: Runtime>(
    app: &AppHandle<R>,
    state: &Sessions,
    workspace: &str,
    epic: &str,
    select: bool,
) -> Result<Value, String> {
    if crate::workspace_ops::current_workspace_root()?.as_os_str() != workspace {
        return Err("The workspace is no longer active".into());
    }
    let since = duty::on_since(workspace, epic).ok_or("Duty is off for this epic")?;
    let items = work::open_items(Path::new(workspace), epic, since);
    let store = store::path()?;
    let outcome = {
        let mut handles = state
            .lock()
            .map_err(|error| format!("Task session registry unavailable: {error}"))?;
        evaluate(
            &mut handles,
            duty::slots(),
            &store,
            workspace,
            epic,
            items,
            select,
        )
    };
    Ok(match outcome {
        Reconsidered::Requested => {
            if let Err(error) = app.emit("pivan:duty-launch-requested", ()) {
                eprintln!("[duty] Could not request a launch: {error}");
            }
            json!({"status":"requested"})
        }
        Reconsidered::Live {
            session_id,
            notified,
        } => {
            if notified {
                super::delivery::schedule(
                    state,
                    &EventLoopEmitter::new(app.clone(), session_id.clone(), 0),
                    &session_id,
                );
            }
            json!({"status":"live", "sessionId":session_id})
        }
        Reconsidered::Starting => json!({"status":"starting"}),
        Reconsidered::Nothing => json!({"status":"no-work"}),
    })
}

pub(crate) fn install<R: Runtime>(app: AppHandle<R>) {
    duty::install(move |trigger| {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<RpcGlobalState>().0.clone();
            handle_trigger(&app, &state, trigger);
        });
    });
}

fn handle_trigger<R: Runtime>(app: &AppHandle<R>, state: &Sessions, trigger: Trigger) {
    let run = |workspace: &str, epic: &str| {
        if let Err(error) = reconsider(app, state, workspace, epic, false) {
            eprintln!("[duty] Could not reconsider {epic}: {error}");
        }
    };
    let current = || {
        crate::workspace_ops::current_workspace_root()
            .ok()
            .and_then(|root| root.to_str().map(str::to_owned))
    };
    match trigger {
        Trigger::AllEpics => {
            let Some(workspace) = current() else { return };
            for epic in duty::enabled_epics(&workspace).keys() {
                run(&workspace, epic);
            }
        }
        Trigger::TaskChanged { workspace, path } => {
            let Some((workspace, task)) =
                workspace
                    .to_str()
                    .zip(task_path_for_hint(&workspace, &path).and_then(|task| {
                        task.strip_prefix(&workspace)
                            .ok()?
                            .to_str()
                            .map(str::to_owned)
                    }))
            else {
                return;
            };
            let Some(epic) = work::epic_of(&task) else {
                return;
            };
            if duty::on_since(workspace, epic)
                .is_some_and(|since| work::item(Path::new(workspace), &task, since).is_some())
            {
                run(workspace, epic);
            }
        }
        Trigger::SessionLeft {
            workspace,
            epic,
            told,
        } => {
            let Some(since) = duty::on_since(&workspace, &epic) else {
                return;
            };
            if work::open_items(Path::new(&workspace), &epic, since)
                .iter()
                .any(|item| !told.contains(&(item.task.clone(), item.closed_at_ms)))
            {
                run(&workspace, &epic);
            }
        }
    }
}

#[cfg(test)]
#[path = "duty_tests.rs"]
mod tests;
