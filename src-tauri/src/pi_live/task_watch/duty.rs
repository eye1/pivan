use super::{
    care,
    creator_ready::{self, Scope},
    facts, starts, store, task_reference, Binding, EventLoopEmitter, PiRpcSessionHandle, Sessions,
    WatchSession,
};
use crate::duty::{self, runs, work, Lease, Trigger};
use crate::pi_rpc_ops::RpcGlobalState;
use pivan_application::workspace::task_path_for_hint;
use pivan_domain::duty::runs::{RunItem, RunKey};
use pivan_domain::duty::OpenItem;
use pivan_domain::pi_live::task_watch::delivery::Queued;
use pivan_domain::task_authority::CoordinatorGrant;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

type Handles = HashMap<String, PiRpcSessionHandle>;

pub(crate) struct DutySession {
    lease: Lease,
    pub(super) grant: CoordinatorGrant,
    stopped: AtomicBool,
    started: BTreeSet<String>,
    pub(super) seen: BTreeSet<String>,
    seen_starts: BTreeSet<String>,
    told: BTreeSet<(String, i64)>,
    seen_runs: BTreeSet<RunKey>,
    seen_planners: BTreeSet<String>,
    pub(super) repairs: BTreeSet<String>,
}

impl DutySession {
    pub(super) fn new(
        lease: Lease,
        session_id: &str,
        items: &[OpenItem],
        runs: &[RunItem],
    ) -> Self {
        let mut duty = Self {
            lease,
            grant: CoordinatorGrant {
                session_id: session_id.into(),
                grant_id: uuid::Uuid::new_v4().simple().to_string(),
                duty: true,
            },
            stopped: AtomicBool::new(false),
            started: BTreeSet::new(),
            seen: BTreeSet::new(),
            seen_starts: BTreeSet::new(),
            told: BTreeSet::new(),
            seen_runs: BTreeSet::new(),
            seen_planners: BTreeSet::new(),
            repairs: BTreeSet::new(),
        };
        duty.observe(items);
        duty.observe_runs(runs);
        duty
    }

    pub(crate) fn epic(&self) -> &str {
        &self.lease.epic
    }

    pub(super) fn workspace(&self) -> &str {
        &self.lease.workspace
    }

    pub(super) fn since(&self) -> Option<i64> {
        duty::on_since(self.workspace())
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

    fn observe_runs(&mut self, items: &[RunItem]) -> Vec<RunItem> {
        items
            .iter()
            .filter(|item| {
                if let Some(task) = item.task.as_deref() {
                    self.record_repair(task);
                }
                self.seen_runs.insert(item.run.key())
            })
            .cloned()
            .collect()
    }

    fn record_repair(&mut self, task: &str) {
        match task_reference(Path::new(self.workspace()), task, true) {
            Ok(reference) => {
                self.repairs.insert(reference);
            }
            Err(error) => eprintln!("[duty] Cannot record a repair task: {error}"),
        }
    }
}

pub(super) fn coordinators(handles: &Handles, workspace: &str) -> BTreeSet<String> {
    handles
        .values()
        .filter(|handle| handle.task_watch.assistant().is_some())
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

pub(super) enum Reconsidered {
    Nothing,
    Requested,
    Live { session_id: String, notified: bool },
}

pub(super) struct Work {
    pub(super) items: Vec<OpenItem>,
    pub(super) runs: Vec<RunItem>,
}

pub(super) fn evaluate(
    handles: &mut Handles,
    slots: &std::sync::Arc<duty::Slots>,
    store: &Path,
    workspace: &str,
    epic: &str,
    work: Work,
) -> Reconsidered {
    let Work { items, runs } = work;
    let items = unwatched(handles, store, workspace, items);
    let to_start = duty::on_since(workspace).map_or_else(Vec::new, |since| {
        starts::candidates(handles, store, workspace, epic, since)
    });
    let planners = care::waiting(handles, store, workspace, epic);
    let live = handles.iter_mut().find(|(_, handle)| {
        handle
            .task_watch
            .duty
            .as_ref()
            .is_some_and(|duty| duty.workspace() == workspace && duty.epic() == epic)
    });
    if let Some((session_id, handle)) = live {
        let session_id = session_id.clone();
        let pending = Pending {
            items,
            runs,
            to_start,
            planners,
        };
        let notified = notify_live(handle, store, workspace, epic, pending);
        return Reconsidered::Live {
            session_id,
            notified,
        };
    }
    let unclaimed = planners.iter().any(|planner| planner.unclaimed);
    if (!items.is_empty() || !to_start.is_empty() || !runs.is_empty() || unclaimed)
        && slots.request(workspace, epic)
    {
        Reconsidered::Requested
    } else {
        Reconsidered::Nothing
    }
}

struct Pending {
    items: Vec<OpenItem>,
    runs: Vec<RunItem>,
    to_start: Vec<starts::Candidate>,
    planners: Vec<care::Waiting>,
}

fn notify_live(
    handle: &mut PiRpcSessionHandle,
    store: &Path,
    workspace: &str,
    epic: &str,
    pending: Pending,
) -> bool {
    let Pending {
        items,
        runs,
        to_start,
        planners,
    } = pending;
    let mut notified = false;
    let transcript = handle
        .task_watch
        .binding()
        .map(|binding| binding.transcript.clone());
    if let Some(duty) = handle.task_watch.duty.as_mut().filter(|d| !d.stopped()) {
        let arrived: Vec<_> = planners
            .iter()
            .filter(|planner| duty.seen_planners.insert(planner.creator.clone()))
            .map(|planner| planner_notice(epic, planner.request.as_deref()))
            .collect();
        let new = duty.observe(&items);
        let tasks = (!new.is_empty()).then(|| notice(epic, &new));
        let ready: Vec<_> = to_start
            .iter()
            .filter(|item| duty.seen_starts.insert(item.task.clone()))
            .filter_map(|item| item.task.rsplit('/').next())
            .collect();
        let opening = (!ready.is_empty()).then(|| {
            format!(
                "New tasks to start in {epic}: {}. Run `pivan-harness duty list`.",
                ready.join(", ")
            )
        });
        let failed = duty.observe_runs(&runs);
        let notices = tasks
            .into_iter()
            .chain(arrived)
            .chain(opening)
            .chain(failed.iter().map(|item| run_notice(epic, item)));
        for text in notices {
            notified |= handle.task_watch.enqueue(Queued::Notice(text));
        }
        if let Some(transcript) = transcript {
            match care::take(store, workspace, epic, &transcript) {
                Ok(taken) if taken.moved => {
                    handle.task_watch.restore_pending = true;
                    notified = true;
                }
                Ok(_) => {}
                Err(error) => eprintln!("[duty] {error}"),
            }
        }
    }
    notified
}

fn notice(epic: &str, items: &[OpenItem]) -> String {
    let tasks = items
        .iter()
        .filter_map(|item| item.task.rsplit('/').next())
        .collect::<Vec<_>>()
        .join(", ");
    format!("New duty work in {epic}: {tasks}. Run `pivan-harness duty list`.")
}

fn planner_notice(epic: &str, request: Option<&str>) -> String {
    let request = request.map_or_else(String::new, |id| format!(" (creator request {id})"));
    format!(
        "A task you look after is being planned in {epic}{request}. Its planner turns arrive here. Run `pivan-harness duty list`."
    )
}

fn run_notice(epic: &str, item: &RunItem) -> String {
    let run = &item.run;
    format!(
        "New duty work in {epic}: {} failed on {} in {} (run {}). Run `pivan-harness duty list`.",
        run.workflow, run.branch, run.repository, run.run_id
    )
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

pub(super) fn task_item(handles: &Handles, workspace: &str, item: &OpenItem) -> Value {
    let folder = Path::new(workspace).join(&item.task);
    let kanban = facts::read_kanban(&folder);
    json!({
        "task": item.task,
        "path": folder,
        "closedAt": chrono::DateTime::from_timestamp_millis(item.closed_at_ms)
            .map(|at| at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)),
        "reviewDecided": item.review_decided,
        "unprocessedFriction": item.unprocessed_friction,
        "sessions": sessions_on(handles, workspace, &item.task),
        "recordedFacts": facts::summarize(&folder, kanban.as_ref()),
    })
}

pub(super) fn list(
    handles: &mut Handles,
    sid: &str,
    store: &Path,
    (runs, runs_error): (Vec<RunItem>, Option<String>),
) -> Result<Value, String> {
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
        .map(|item| task_item(handles, &workspace, item))
        .collect();
    let to_start = since.filter(|_| on).map_or_else(Vec::new, |since| {
        starts::candidates(handles, store, &workspace, &epic, since)
    });
    let runs = if on { runs } else { Vec::new() };
    if let Some(duty) = handles
        .get_mut(sid)
        .and_then(|handle| handle.task_watch.duty.as_mut())
    {
        duty.observe(&found);
        duty.seen_starts
            .extend(to_start.iter().map(|item| item.task.clone()));
        duty.observe_runs(&runs);
    }
    let mut receipt = json!({"status":"ok", "epic":epic, "on":on, "items":items, "toStart":to_start, "failedRuns":runs});
    if let Some((error, fields)) = runs_error.zip(receipt.as_object_mut()) {
        fields.insert("failedRunsError".into(), error.into());
    }
    Ok(receipt)
}

pub(super) fn scope(handles: &Handles, sid: &str) -> Option<(String, String)> {
    let duty = handles.get(sid)?.task_watch.duty.as_deref()?;
    Some((duty.workspace().into(), duty.epic().into()))
}

fn active(handles: &Handles, sid: &str) -> Result<(String, String), String> {
    let duty = handles
        .get(sid)
        .and_then(|handle| handle.task_watch.duty.as_deref())
        .ok_or("Only a duty session can decide about a failed run")?;
    if duty.grant().is_none() {
        return Err("Duty is off or this session was stopped".into());
    }
    Ok((duty.workspace().into(), duty.epic().into()))
}

fn decisions_changed<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = app.emit("pivan:remote-ci-decisions-changed", ()) {
        eprintln!("[duty] Could not notify the UI: {error}");
    }
}

#[derive(Debug)]
pub(super) enum RunAction {
    Repair,
    Decline(String),
}

pub(super) fn decide_run<R: Runtime>(
    app: &AppHandle<R>,
    state: &Sessions,
    sid: &str,
    run_id: u64,
    action: RunAction,
) -> Result<Value, String> {
    let current = || {
        let handles = state
            .lock()
            .map_err(|error| format!("Task session registry unavailable: {error}"))?;
        active(&handles, sid)
    };
    let (workspace, epic) = current()?;
    let (items, error) = runs::items(&workspace, &epic);
    let item = items
        .into_iter()
        .find(|item| item.run.run_id == run_id)
        .ok_or_else(|| {
            error.unwrap_or_else(|| {
                format!("Run {run_id} is not an open duty item of {epic}; see `duty list`")
            })
        })?;
    current()?;
    let receipt = match action {
        RunAction::Decline(reason) => {
            runs::decline(&workspace, &item.run, &reason)?;
            json!({"status":"ok", "runId":run_id, "declined":true})
        }
        RunAction::Repair => {
            let result = runs::repair(&workspace, &epic, &item.run)?;
            let text = |pointer: &str| result.pointer(pointer).and_then(Value::as_str);
            let task = text("/taskPath")
                .filter(|task| Path::new(task).join("checklist.md").is_file())
                .ok_or_else(|| {
                    text("/publication/failure")
                        .or_else(|| text("/start/message"))
                        .or_else(|| text("/nextAction"))
                        .unwrap_or("The repair task was not created")
                        .to_owned()
                })?;
            if let Some(duty) = state
                .lock()
                .map_err(|error| format!("Task session registry unavailable: {error}"))?
                .get_mut(sid)
                .and_then(|handle| handle.task_watch.duty.as_mut())
            {
                duty.record_repair(task);
            }
            json!({"status":"ok", "runId":run_id, "task":task,
                "existing":result.get("replayed").and_then(Value::as_bool) == Some(true),
                "publication":text("/publication/state")})
        }
    };
    decisions_changed(app);
    Ok(receipt)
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

impl WatchSession {
    pub(crate) fn duty_epic(&self) -> Option<String> {
        self.duty.as_ref().map(|duty| duty.epic().to_owned())
    }

    pub(crate) fn stop_duty(&self) {
        if let Some(duty) = &self.duty {
            duty.stop();
            self.duty_changed();
        }
    }
}

pub(super) fn changed_notifier<R: Runtime>(
    app: AppHandle<R>,
    session_id: String,
) -> Box<dyn Fn() + Send + Sync> {
    Box::new(move || {
        if let Err(error) = app.emit("pi-rpc:duty-session-changed", &session_id) {
            eprintln!("[duty] Could not notify the UI: {error}");
        }
    })
}

#[derive(Serialize)]
pub(crate) struct SessionState {
    on: bool,
    stopped: bool,
}

pub(crate) fn session_state(
    session_id: &str,
    state: &RpcGlobalState,
) -> Result<Option<SessionState>, String> {
    let sessions = state.0.lock().map_err(|e| e.to_string())?;
    let Some(duty) = sessions
        .get(session_id)
        .and_then(|handle| handle.task_watch.duty.as_deref())
    else {
        return Ok(None);
    };
    if crate::workspace_ops::current_workspace_root()?.as_os_str() != duty.workspace() {
        return Err("The conversation's workspace is no longer active".into());
    }
    Ok(Some(SessionState {
        on: duty.since().is_some(),
        stopped: duty.stopped(),
    }))
}

pub(super) fn heard_planner(handles: &mut Handles, watcher: &Binding, creator: &str) {
    if let Some(duty) = handles
        .values_mut()
        .filter(|handle| super::owns_conversation(handle, watcher))
        .find_map(|handle| handle.task_watch.duty.as_mut())
    {
        duty.seen_planners.insert(creator.to_owned());
    }
}

pub(super) fn plan_announced(
    handles: &mut Handles,
    store: &Path,
    watcher: &Binding,
    creator: &str,
) {
    let Some((sid, workspace, epic)) = handles.iter().find_map(|(sid, handle)| {
        let duty = handle.task_watch.duty.as_deref()?;
        super::owns_conversation(handle, watcher).then(|| {
            (
                sid.clone(),
                duty.workspace().to_owned(),
                duty.epic().to_owned(),
            )
        })
    }) else {
        return;
    };
    let Some(since) = duty::on_since(&workspace) else {
        return;
    };
    let tasks = starts::planned(handles, store, &workspace, &epic, since, creator);
    if let Some(duty) = handles
        .get_mut(&sid)
        .and_then(|handle| handle.task_watch.duty.as_mut())
    {
        duty.seen_starts.extend(tasks);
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

pub(super) fn attach(
    handles: &mut Handles,
    sid: &str,
    lease: Lease,
    items: Vec<OpenItem>,
    runs: Vec<RunItem>,
) {
    let binding = handles
        .get(sid)
        .and_then(|handle| handle.task_watch.binding())
        .cloned();
    let (items, planners) = binding.map_or_else(Default::default, |binding: Binding| {
        let planners = care::take(
            &binding.store,
            &lease.workspace,
            &lease.epic,
            &binding.transcript,
        )
        .map_or_else(
            |error| {
                eprintln!("[duty] {error}");
                Vec::new()
            },
            |taken| taken.creators,
        );
        (
            unwatched(handles, &binding.store, &lease.workspace, items),
            planners,
        )
    });
    if let Some(handle) = handles.get_mut(sid) {
        let mut duty = DutySession::new(lease, sid, &items, &runs);
        duty.seen_planners.extend(planners);
        handle.task_watch.duty = Some(Box::new(duty));
    }
}

fn reconsider<R: Runtime>(
    app: &AppHandle<R>,
    state: &Sessions,
    workspace: &str,
    epic: &str,
    runs: Vec<RunItem>,
) -> Result<(), String> {
    if crate::workspace_ops::current_workspace_root()?.as_os_str() != workspace {
        return Err("The workspace is no longer active".into());
    }
    let since = duty::on_since(workspace).ok_or("Duty is off")?;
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
            Work { items, runs },
        )
    };
    match outcome {
        Reconsidered::Requested => {
            if let Err(error) = app.emit("pivan:duty-launch-requested", ()) {
                eprintln!("[duty] Could not request a launch: {error}");
            }
        }
        Reconsidered::Live {
            session_id,
            notified: true,
        } => super::delivery::schedule(
            state,
            &EventLoopEmitter::new(app.clone(), session_id.clone(), 0),
            &session_id,
        ),
        Reconsidered::Live { .. } | Reconsidered::Nothing => {}
    }
    Ok(())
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

fn autostart_epics(workspace: &str, creator: &str) -> BTreeSet<String> {
    store::path()
        .and_then(|path| {
            store::read(&path, workspace, |w| {
                w.autostarts()
                    .filter(|(_, p)| p.creator == creator)
                    .filter_map(|(task, _)| work::epic_of(task).map(str::to_owned))
                    .collect()
            })
        })
        .unwrap_or_else(|error| {
            eprintln!("[duty] {error}");
            BTreeSet::new()
        })
}

fn handle_trigger<R: Runtime>(app: &AppHandle<R>, state: &Sessions, trigger: Trigger) {
    let run = |workspace: &str, epic: &str, runs: Vec<RunItem>| {
        if let Err(error) = reconsider(app, state, workspace, epic, runs) {
            eprintln!("[duty] Could not reconsider {epic}: {error}");
        }
    };
    let current = || {
        crate::workspace_ops::current_workspace_root()
            .ok()
            .and_then(|root| root.to_str().map(str::to_owned))
    };
    let announce = |workspace: &str, scope| {
        if current().as_deref() == Some(workspace) {
            if let Err(error) = creator_ready::announce(app, state, workspace, scope) {
                eprintln!("[creator ready] {error}");
            }
        }
    };
    match trigger {
        Trigger::DecisionsChanged => decisions_changed(app),
        Trigger::PlannerWaiting { workspace, epic } => {
            run(&workspace, &epic, runs::items_or_report(&workspace, &epic));
        }
        Trigger::AllEpics => {
            let Some(workspace) = current() else { return };
            announce(&workspace, Scope::Workspace);
            let Some(since) = duty::on_since(&workspace) else {
                return;
            };
            let mut failed = runs::by_epic(&workspace, since);
            for epic in work::epics(Path::new(&workspace)) {
                let runs = failed.remove(&epic.id).unwrap_or_default();
                run(&workspace, &epic.id, runs);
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
            announce(workspace, Scope::Task(&task));
            let Some(epic) = work::epic_of(&task) else {
                return;
            };
            if duty::on_since(workspace).is_some_and(|since| {
                work::item(Path::new(workspace), &task, since).is_some()
                    || store::path()
                        .and_then(|path| {
                            store::read(&path, workspace, |w| {
                                w.publication(&task)
                                    .and_then(|p| p.opted_in_at)
                                    .is_some_and(|at| at > since)
                            })
                        })
                        .unwrap_or(false)
            }) {
                run(workspace, epic, runs::items_or_report(workspace, epic));
            }
        }
        Trigger::CreatorSettled {
            workspace,
            transcript,
        } => {
            announce(&workspace, Scope::Creator(&transcript));
            if current().as_deref() != Some(&workspace) || duty::on_since(&workspace).is_none() {
                return;
            }
            for epic in autostart_epics(&workspace, &transcript) {
                run(&workspace, &epic, runs::items_or_report(&workspace, &epic));
            }
        }
        Trigger::RunsFailed {
            workspace,
            runs: new,
        } => match runs::take_new_work(&workspace, &new) {
            Ok(work) => {
                for (epic, runs) in work {
                    run(&workspace, &epic, runs);
                }
            }
            Err(error) => eprintln!("[duty] {error}"),
        },
    }
}

#[cfg(test)]
#[path = "duty_tests.rs"]
mod tests;
