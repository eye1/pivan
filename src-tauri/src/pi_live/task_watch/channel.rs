use super::{
    close, delivery, diagnostic, store, task_reference, Binding, EventLoopEmitter,
    PiRpcSessionHandle, Role, Sessions,
};
use crate::task_created::notification::{identity, Notification};
use pivan_domain::{pi_live::task_watch::delivery::Queued, task_authority::StartSelection};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    fs::{self, File},
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::Runtime;

const REQUEST_LIMIT: usize = 65536;
const TEXT_LIMIT: usize = 8192;

pub(super) struct Listener {
    directory: PathBuf,
    _watcher: Notification,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "kebab-case", deny_unknown_fields)]
enum Request {
    Subscribe {
        task: String,
    },
    Unsubscribe {
        task: String,
    },
    List,
    Delegation,
    DutyList,
    DutyClose {
        leave: Vec<String>,
    },
    DutyRepair {
        #[serde(rename = "runId")]
        run_id: u64,
    },
    DutyDecline {
        #[serde(rename = "runId")]
        run_id: u64,
        reason: String,
    },
    Close {
        task: Option<String>,
        #[serde(rename = "creatorRequestId")]
        creator_request_id: Option<String>,
        role: Option<Role>,
    },
    Message(Message),
    SessionEpic {
        #[serde(rename = "epicId")]
        epic_id: String,
    },
    Notify {
        task: Option<String>,
        session: Option<String>,
        text: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Message {
    task: Option<String>,
    creator_request_id: Option<String>,
    role: Option<Role>,
    pub(super) text: String,
    pub(super) selection: Option<StartSelection>,
    pub(super) coordinator_grant_id: Option<String>,
}

pub(super) struct Route {
    pub(super) target: String,
    pub(super) key: &'static str,
    pub(super) reference: String,
}

impl Route {
    pub(super) fn queued_receipt(&self, busy: bool) -> Map<String, Value> {
        let route = if busy { "steer" } else { "prompt" };
        Map::from_iter([
            ("status".into(), json!("ok")),
            ("delivery".into(), json!("queued")),
            ("route".into(), json!(route)),
            ("sessionId".into(), json!(self.target)),
            (self.key.into(), json!(self.reference)),
        ])
    }
}

type Handles = std::collections::HashMap<String, PiRpcSessionHandle>;

#[derive(Debug)]
enum FollowUp {
    Deliver(String),
    Close(close::Offer),
    Notify(crate::needs_you::Notification),
    Run {
        run_id: u64,
        action: super::duty::RunAction,
    },
    Unlocked(Unlocked),
}

enum Unlocked {
    DutyRead(Option<Vec<String>>),
    SessionEpic(String),
    Switch(Box<(super::selection::Attempt, Message, StartSelection)>),
}

impl std::fmt::Debug for Unlocked {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Unlocked")
    }
}

pub(super) fn read_json(path: &Path, limit: usize) -> Result<Value, String> {
    let file = File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|error| format!("Task session record is unavailable: {}", error.kind()))?;
    if !file
        .metadata()
        .is_ok_and(|meta| meta.is_file() && meta.len() <= limit as u64)
    {
        return Err("Invalid task session record file".into());
    }
    let mut buffer = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut buffer)
        .map_err(|error| format!("Cannot read task session record: {}", error.kind()))?;
    if buffer.len() > limit {
        return Err("Task session record is oversized".into());
    }
    serde_json::from_slice(&buffer)
        .map_err(|error| format!("Invalid task session record JSON: {:?}", error.classify()))
}

pub(super) fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|error| {
        format!(
            "Cannot encode task session response: {:?}",
            error.classify()
        )
    })?;
    crate::atomic_file::replace(path, &bytes)
        .map_err(|error| format!("Cannot save task session response: {}", error.kind()))
}

pub(in super::super) fn attach<R: Runtime>(
    state: &Sessions,
    emitter: &EventLoopEmitter<R>,
) -> Result<(), String> {
    let mut handles = state
        .lock()
        .map_err(|error| format!("Task session registry unavailable: {error}"))?;
    let Some(handle) = handles.get_mut(&emitter.sid) else {
        return Ok(());
    };
    let Some(origin) = handle.start_channel.as_ref() else {
        return Ok(());
    };
    let origin = origin
        .lock()
        .map_err(|error| format!("Task session origin unavailable: {error}"))?;
    if origin.is_invalidated() {
        return Ok(());
    }
    let directory = origin.directory.join("session-watch-v1");
    if handle
        .task_watch
        .channel
        .as_ref()
        .is_some_and(|listener| listener.directory == directory)
    {
        return Ok(());
    }
    fs::create_dir(&directory)
        .map_err(|error| format!("Cannot create the task session inbox: {}", error.kind()))?;
    let weak = Arc::downgrade(state);
    let owner = emitter.clone();
    let folder = directory.clone();
    let expected = identity(&directory)?;
    let drain_expected = expected.clone();
    let dirty = Arc::new(AtomicBool::new(false));
    let permit = Arc::new(Mutex::new(()));
    let watcher = Notification::filtered(
        directory.clone(),
        expected,
        |name| request_id(name).is_some(),
        move |available| {
            if !available {
                diagnostic(
                    &owner,
                    &owner.sid,
                    "Task session inbox unavailable; reopen this conversation to reconnect.".into(),
                );
                return;
            }
            if dirty.swap(true, Ordering::AcqRel) {
                return;
            }
            let weak = weak.clone();
            let owner = owner.clone();
            let folder = folder.clone();
            let expected = drain_expected.clone();
            let dirty = dirty.clone();
            let permit = permit.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let Ok(_lock) = permit.lock() else { return };
                if !dirty.swap(false, Ordering::AcqRel) {
                    return;
                }
                let Some(state) = weak.upgrade() else { return };
                if identity(&folder).ok().as_ref() != Some(&expected) {
                    diagnostic(
                        &owner,
                        &owner.sid,
                        "Task session inbox was replaced; no request processed.".into(),
                    );
                    return;
                }
                if let Err(error) = drain(&state, &owner, &folder) {
                    diagnostic(&owner, &owner.sid, error);
                }
            });
        },
    )?;
    handle.task_watch.channel = Some(Listener {
        directory: directory.clone(),
        _watcher: watcher,
    });
    announce_capabilities(&directory)
}

fn announce_capabilities(directory: &Path) -> Result<(), String> {
    for (name, capability) in [
        ("capability.json", "taskSessionWatch"),
        ("creator-message.json", "creatorMessage"),
        ("message-selection.json", "taskMessageSelection"),
        ("session-close.json", "sessionClose"),
        ("session-epic.json", "sessionEpic"),
        ("duty.json", "dutySession"),
        ("notify.json", "sessionNotify"),
    ] {
        let record = Map::from_iter([(capability.to_owned(), json!(1))]);
        write_json(&directory.join(name), &Value::Object(record))?;
    }
    Ok(())
}

fn request_id(name: &str) -> Option<&str> {
    name.strip_prefix("request-")?
        .strip_suffix(".json")
        .filter(|id| pivan_domain::task_authority::creation::valid_id(id))
}

fn drain<R: Runtime>(
    state: &Sessions,
    emitter: &EventLoopEmitter<R>,
    dir: &Path,
) -> Result<(), String> {
    for entry in fs::read_dir(dir)
        .map_err(|error| format!("Task session inbox unreadable: {}", error.kind()))?
        .take(512)
    {
        let entry =
            entry.map_err(|error| format!("Task session request unavailable: {}", error.kind()))?;
        let name = entry.file_name();
        let Some(id) = name.to_str().and_then(request_id) else {
            continue;
        };
        let outcome = dir.join(format!("outcome-{id}.json"));
        let claim = dir.join(format!("claim-{id}.json"));
        if outcome.exists() || claim.exists() {
            continue;
        }
        fs::rename(entry.path(), &claim).map_err(|error| {
            format!("Could not claim the task session request: {}", error.kind())
        })?;
        let result = read_json(&claim, REQUEST_LIMIT)
            .and_then(|value| {
                serde_json::from_value(value).map_err(|error| {
                    format!("Invalid task session request: {:?}", error.classify())
                })
            })
            .and_then(|request| process(state, emitter, dir, request));
        let (body, wake) = match result {
            Ok(result) => result,
            Err(error) => (json!({"status":"rejected", "message":error}), None),
        };
        match wake {
            Some(FollowUp::Deliver(target)) => delivery::schedule(state, emitter, &target),
            Some(FollowUp::Close(offer)) => {
                offer.dispatch(state, emitter, outcome);
                continue;
            }
            Some(FollowUp::Notify(notification)) => {
                tauri::async_runtime::spawn_blocking(move || {
                    if let Err(error) = write_json(&outcome, &notification.deliver()) {
                        eprintln!("[needs-you] {error}");
                    }
                });
                continue;
            }
            Some(FollowUp::Run { run_id, action }) => {
                let (app, state, sid) = (emitter.app.clone(), state.clone(), emitter.sid.clone());
                tauri::async_runtime::spawn_blocking(move || {
                    let body = super::duty::decide_run(&app, &state, &sid, run_id, action)
                        .unwrap_or_else(|error| json!({"status":"rejected", "message":error}));
                    if let Err(error) = write_json(&outcome, &body) {
                        eprintln!("[duty] {error}");
                    }
                });
                continue;
            }
            Some(FollowUp::Unlocked(_)) | None => {}
        }
        write_json(&outcome, &body)?;
    }
    Ok(())
}

fn process<R: Runtime>(
    state: &Sessions,
    emitter: &EventLoopEmitter<R>,
    dir: &Path,
    request: Request,
) -> Result<(Value, Option<FollowUp>), String> {
    let mut handles = state
        .lock()
        .map_err(|error| format!("Task session registry unavailable: {error}"))?;
    let handle = handles
        .get(&emitter.sid)
        .filter(|handle| {
            handle
                .task_watch
                .channel
                .as_ref()
                .is_some_and(|listener| listener.directory == dir)
        })
        .ok_or("The calling conversation is no longer live; no action taken")?;
    let binding = handle
        .task_watch
        .binding()
        .ok_or("Wait for the app to confirm this conversation's identity")?
        .clone();
    if super::super::current_workspace_root()?.as_os_str()
        != Path::new(&binding.workspace).as_os_str()
    {
        return Err("The calling conversation's workspace is no longer active".into());
    }
    let (receipt, follow_up) = apply(&mut handles, &emitter.sid, &binding, request)?;
    drop(handles);
    match follow_up {
        Some(FollowUp::Unlocked(Unlocked::DutyRead(leave))) => {
            duty_read(state, &emitter.sid, &binding, leave)
        }
        Some(FollowUp::Unlocked(Unlocked::SessionEpic(epic_id))) => {
            let receipt = super::session_epic::attach(state, emitter, &binding, &epic_id)?;
            Ok((receipt, None))
        }
        Some(FollowUp::Unlocked(Unlocked::Switch(switch))) => {
            let (attempt, message, selection) = *switch;
            Ok((attempt.run(state, emitter, &message, &selection), None))
        }
        follow_up => Ok((receipt, follow_up)),
    }
}

fn duty_read(
    state: &Sessions,
    sid: &str,
    binding: &Binding,
    leave: Option<Vec<String>>,
) -> Result<(Value, Option<FollowUp>), String> {
    let lock = || {
        state
            .lock()
            .map_err(|error| format!("Task session registry unavailable: {error}"))
    };
    let scope = super::duty::scope(&*lock()?, sid);
    let failed = scope.map_or_else(
        || (Vec::new(), None),
        |(workspace, epic)| crate::duty::runs::items(&workspace, &epic),
    );
    let mut handles = lock()?;
    let Some(leave) = leave else {
        let mut receipt = super::duty::list(&mut handles, sid, &binding.store, failed)?;
        let creators = super::duty::creator_sources(&handles, sid);
        drop(handles);
        if let Some(fields) = receipt.as_object_mut() {
            fields.insert("creators".into(), super::duty::creators(creators));
        }
        return Ok((receipt, None));
    };
    let (failed, error) = failed;
    if let Some(error) = error {
        eprintln!("[duty] {error}");
    }
    Ok(
        match close::prepare_leave(&mut handles, sid, binding, leave, failed) {
            Ok(offer) => (Value::Null, Some(FollowUp::Close(offer))),
            Err(reason) => (close::refused(None, &reason), None),
        },
    )
}

pub(super) fn subscribe(binding: &Binding, task: &str) -> Result<String, String> {
    let path = task_reference(Path::new(&binding.workspace), task, true)?;
    store::update(&binding.store, &binding.workspace, |w| {
        w.subscribe(&path, &binding.transcript)
    })?;
    Ok(path)
}

fn list_subscriptions(binding: &Binding) -> Result<Value, String> {
    let workspace = Path::new(&binding.workspace);
    let subscriptions = store::read(&binding.store, &binding.workspace, |w| {
        w.tasks(&binding.transcript)
            .map(|task| {
                json!({
                    "task": task,
                    "stale": task_reference(workspace, task, true).is_err(),
                    "creator": false
                })
            })
            .chain(
                w.creator_requests(&binding.transcript)
                    .map(|id| json!({"creatorRequestId": id, "creator": true})),
            )
            .collect::<Vec<_>>()
    })?;
    let duty_on = crate::duty::on_since(&binding.workspace).is_some();
    Ok(json!({"status":"ok", "subscriptions":subscriptions, "dutyOn":duty_on}))
}

fn apply(
    handles: &mut std::collections::HashMap<String, PiRpcSessionHandle>,
    sid: &str,
    binding: &Binding,
    request: Request,
) -> Result<(Value, Option<FollowUp>), String> {
    let workspace = Path::new(&binding.workspace);
    let result = match request {
        Request::Subscribe { task } => json!({"status":"ok", "task":subscribe(binding, &task)?}),
        Request::Unsubscribe { task } => {
            let task = task_reference(workspace, &task, false)?;
            let removed = store::update(&binding.store, &binding.workspace, |w| {
                Ok(w.unsubscribe(&task, &binding.transcript))
            })?;
            if let Some(handle) = handles.get_mut(sid) {
                handle.task_watch.discard_events(&task);
            }
            if removed {
                crate::duty::trigger(crate::duty::Trigger::AllEpics);
            }
            json!({"status":"ok", "task":task, "removed":removed})
        }
        Request::List => list_subscriptions(binding)?,
        Request::Delegation => {
            let grant = handles
                .get(sid)
                .and_then(|handle| handle.task_watch.authority());
            json!({"status":"ok", "enabled":grant.is_some(), "grantId":grant.map(|grant| grant.grant_id)})
        }
        Request::Close {
            task,
            creator_request_id,
            role,
        } => {
            let target = close::Target {
                task,
                creator_request_id,
                role,
            };
            match close::prepare(handles, sid, binding, target) {
                Ok(offer) => return Ok((Value::Null, Some(FollowUp::Close(offer)))),
                Err(reason) => close::refused(None, &reason),
            }
        }
        Request::DutyList => return Ok(unlocked(Unlocked::DutyRead(None))),
        Request::DutyClose { leave } => return Ok(unlocked(Unlocked::DutyRead(Some(leave)))),
        Request::DutyRepair { run_id } => {
            return Ok(decide(run_id, super::duty::RunAction::Repair));
        }
        Request::DutyDecline { run_id, reason } => {
            return Ok(decide(run_id, super::duty::RunAction::Decline(reason)));
        }
        Request::Notify {
            task,
            session,
            text,
        } => {
            let target =
                notification_target(handles, sid, binding, task.as_deref(), session.as_deref())?;
            let notice = crate::needs_you::Notification::new(target, &text)?;
            return Ok((Value::Null, Some(FollowUp::Notify(notice))));
        }
        Request::SessionEpic { epic_id } => return Ok(unlocked(Unlocked::SessionEpic(epic_id))),
        Request::Message(message) => {
            if let Some(selection) = message.selection.clone() {
                let attempt = super::selection::Attempt::reserve(
                    handles,
                    sid,
                    binding.clone(),
                    &message,
                    &selection,
                )?;
                let switch = Box::new((attempt, message, selection));
                return Ok(unlocked(Unlocked::Switch(switch)));
            }
            if message.coordinator_grant_id.is_some() {
                return Err(
                    "Option-bearing messages require confirmed selection before delivery".into(),
                );
            }
            let route = message.route(handles, sid, binding)?;
            let duty = handles
                .get(sid)
                .is_some_and(|handle| handle.task_watch.duty.is_some());
            let handle = handles
                .get_mut(&route.target)
                .ok_or("Target session no longer live")?;
            if !handle.task_watch.enqueue(Queued::Message {
                sender: sid.to_owned(),
                text: message.text,
                duty,
            }) {
                return Err("Target session inbox is full; wait for it to drain before sending a new message".into());
            }
            let receipt = Value::Object(route.queued_receipt(handle.notification.busy));
            return Ok((receipt, Some(FollowUp::Deliver(route.target))));
        }
    };
    Ok((result, None))
}

fn unlocked(work: Unlocked) -> (Value, Option<FollowUp>) {
    (Value::Null, Some(FollowUp::Unlocked(work)))
}

fn decide(run_id: u64, action: super::duty::RunAction) -> (Value, Option<FollowUp>) {
    (Value::Null, Some(FollowUp::Run { run_id, action }))
}

fn notification_target(
    handles: &Handles,
    sid: &str,
    binding: &Binding,
    task: Option<&str>,
    session: Option<&str>,
) -> Result<crate::needs_you::Target, String> {
    let session_id = session.unwrap_or(sid);
    let target = handles
        .get(session_id)
        .filter(|handle| {
            handle
                .task_watch
                .binding()
                .is_some_and(|target| target.workspace == binding.workspace)
        })
        .ok_or("No matching live session in this workspace; no notification was sent")?;
    let workspace = Path::new(&binding.workspace);
    let task = match task {
        Some(path) => Some(task_reference(workspace, path, true)?),
        None => target
            .task_path
            .as_deref()
            .and_then(|path| task_reference(workspace, path, true).ok()),
    };
    Ok(crate::needs_you::Target {
        workspace: binding.workspace.clone(),
        session_id: session_id.to_owned(),
        task,
    })
}

impl Message {
    pub(super) fn route(
        &self,
        handles: &Handles,
        sid: &str,
        binding: &Binding,
    ) -> Result<Route, String> {
        let caller = handles.get(sid);
        let duty = caller.and_then(|handle| handle.task_watch.duty.as_deref());
        let grant = caller
            .and_then(|handle| handle.task_watch.authority())
            .ok_or(if duty.is_some() {
                "Duty is off for this epic or this session was stopped. No message was sent."
            } else {
                "Coordinator mode is off; ask the operator to turn it on in this session. No message was sent."
            })?;
        if self.selection.is_some() && self.coordinator_grant_id.as_deref() != Some(&grant.grant_id)
        {
            return Err(
                "Model and thinking choices require the current Coordinator mode grant".into(),
            );
        }
        if self.text.trim().is_empty() || self.text.len() > TEXT_LIMIT {
            return Err("Supply nonblank message text (maximum 8192 UTF-8 bytes) on stdin".into());
        }
        let (target, key, reference) =
            match (self.task.as_deref(), self.creator_request_id.as_deref()) {
                (Some(task), None) => {
                    let task = task_reference(Path::new(&binding.workspace), task, true)?;
                    let target = match duty {
                        Some(duty) => on_task(handles, binding, &task, self.role, None, |id| {
                            duty.started(id)
                        })?,
                        None => task_target(handles, binding, &task, self.role, None)?,
                    };
                    (target, "task", task)
                }
                (None, Some(request)) => (
                    creator_target(handles, caller, binding, request, self.role)?,
                    "creatorRequestId",
                    request.to_owned(),
                ),
                _ => return Err("Supply exactly one task path or creator request ID".into()),
            };
        if duty.is_some_and(|duty| !duty.started(target)) {
            return Err(
                "A duty session only messages sessions it started. No message was sent.".into(),
            );
        }
        if let Some(path) = caller.and_then(|handle| handle.task_path.as_deref()) {
            crate::task_start::check_worker_controls(path)?;
        }
        if let Some(path) = handles
            .get(target)
            .and_then(|handle| handle.task_path.as_deref())
        {
            crate::task_start::check_worker_controls(path)?;
        }
        Ok(Route {
            target: target.to_owned(),
            key,
            reference,
        })
    }
}

pub(super) fn task_target<'a>(
    handles: &'a std::collections::HashMap<String, PiRpcSessionHandle>,
    binding: &Binding,
    task: &str,
    role: Option<Role>,
    recorded_worker_history: Option<&str>,
) -> Result<&'a str, String> {
    let (subscribed, created) = super::coordinator::scope(binding, task)?;
    if !(subscribed || created) {
        return Err("Task is outside this coordinator's created or subscribed tasks".into());
    }
    on_task(
        handles,
        binding,
        task,
        role,
        recorded_worker_history,
        |_| true,
    )
}

pub(super) fn on_task<'a>(
    handles: &'a std::collections::HashMap<String, PiRpcSessionHandle>,
    binding: &Binding,
    task: &str,
    role: Option<Role>,
    recorded_worker_history: Option<&str>,
    admitted: impl Fn(&str) -> bool,
) -> Result<&'a str, String> {
    let workspace = Path::new(&binding.workspace);
    select_target(
        handles.iter().filter_map(|(id, handle)| {
            let target = handle.task_watch.binding()?;
            if target.workspace != binding.workspace || !admitted(id) {
                return None;
            }
            match handle.task_path.as_deref() {
                Some(path)
                    if task_reference(workspace, path, true).ok().as_deref() == Some(task) =>
                {
                    Some((id.as_str(), handle.watch_role()))
                }
                None if recorded_worker_history == Some(target.transcript.as_str())
                    && handle.watch_role() == Role::Implementation =>
                {
                    Some((id.as_str(), Role::Implementation))
                }
                _ => None,
            }
        }),
        role,
    )
}

pub(super) fn creator_target<'a>(
    handles: &'a std::collections::HashMap<String, PiRpcSessionHandle>,
    caller: Option<&PiRpcSessionHandle>,
    binding: &Binding,
    request: &str,
    role: Option<Role>,
) -> Result<&'a str, String> {
    if !pivan_domain::task_authority::creation::valid_id(request) {
        return Err("Invalid creator request ID".into());
    }
    let unavailable = || {
        "No live session for that watched creator request; use the task path after publication"
            .to_owned()
    };
    if matches!(role, Some(Role::Implementation | Role::Review))
        || !caller
            .and_then(|handle| handle.start_channel.as_ref())
            .is_some_and(|channel| {
                channel
                    .lock()
                    .is_ok_and(|origin| origin.creator_message_allowed(request))
            })
    {
        return Err(unavailable());
    }
    let id = format!("guided-create-task-request-{request}");
    let (id, creator) = handles.get_key_value(&id).ok_or_else(unavailable)?;
    let target = creator
        .task_watch
        .binding()
        .filter(|target| target.workspace == binding.workspace)
        .filter(|_| creator.task_path.is_none() && creator.watch_role() == Role::Planning)
        .filter(|_| creator.task_watch.creator_request_id.as_deref() == Some(request))
        .ok_or_else(unavailable)?;
    let watched = store::read(&binding.store, &binding.workspace, |w| {
        w.creator_watch(&target.transcript) == Some((request, binding.transcript.as_str()))
    })?;
    if !watched {
        return Err(unavailable());
    }
    Ok(id)
}

fn select_target<'a>(
    candidates: impl Iterator<Item = (&'a str, Role)>,
    role: Option<Role>,
) -> Result<&'a str, String> {
    let mut matches =
        candidates.filter(|(_, candidate)| role.is_none_or(|role| role == *candidate));
    let Some((id, _)) = matches.next() else {
        return Err("No live session for that task and role; task-message never starts or reopens a session".into());
    };
    if matches.next().is_some() {
        return Err(if role.is_none() {
            "More than one live session; specify --role planning, implementation or review"
        } else {
            "More than one live session has that role; close the duplicate before messaging"
        }
        .into());
    }
    Ok(id)
}

#[cfg(test)]
#[path = "channel/tests.rs"]
mod tests;
