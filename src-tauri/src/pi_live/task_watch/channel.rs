use super::{
    close, delivery, diagnostic, operator, permission::Caller, store, task_reference, Binding,
    EventLoopEmitter, PiRpcSessionHandle, Role, Sessions,
};
use crate::task_created::notification::{identity, Notification};
use pivan_domain::task_authority::StartSelection;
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
    CloseReplaced {
        task: String,
        transcript: Option<String>,
    },
    Message(Message),
    SessionEpic {
        #[serde(rename = "epicId")]
        epic_id: String,
    },
    SessionBrief {
        path: PathBuf,
        #[serde(rename = "openQuestions")]
        open_questions: Option<u32>,
    },
    Notify {
        task: Option<String>,
        session: Option<String>,
        text: String,
    },
}

#[derive(Debug, Deserialize)]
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
    pub(super) duty: bool,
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
    DutyRead,
    SessionEpic(String),
    SessionBrief(PathBuf, Option<u32>),
    Switch(Box<Message>, StartSelection),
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
        ("session-close-replaced.json", "sessionCloseReplaced"),
        ("session-epic.json", "sessionEpic"),
        ("session-brief.json", "sessionBrief"),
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
            Some(FollowUp::Deliver(target)) => {
                operator::announce_waiting(state, &emitter.app, &target);
                delivery::schedule(state, emitter, &target);
            }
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
            Some(
                FollowUp::DutyRead
                | FollowUp::SessionEpic(_)
                | FollowUp::SessionBrief(..)
                | FollowUp::Switch(..),
            )
            | None => {}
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
    match follow_up {
        Some(FollowUp::DutyRead) => {
            drop(handles);
            Ok((duty_read(state, &emitter.sid, &binding)?, None))
        }
        Some(FollowUp::SessionEpic(epic_id)) => {
            drop(handles);
            let receipt = super::session_epic::attach(state, emitter, &binding, &epic_id)?;
            Ok((receipt, None))
        }
        Some(FollowUp::SessionBrief(path, open_questions)) => {
            let handle = handles
                .get_mut(&emitter.sid)
                .ok_or("The calling conversation is no longer live")?;
            let on_duty = handle.task_watch.duty.is_some();
            check_open_questions(on_duty, open_questions)?;
            handle
                .recovery
                .lock()
                .map_err(|error| {
                    format!("Session state unavailable ({error}); retry session-brief")
                })?
                .publish_grouping();
            let Some(path) = crate::pi_session_grouping::link_brief(
                Path::new(&binding.transcript),
                Path::new(&binding.workspace),
                &path,
                on_duty,
            )?
            else {
                return Ok((
                    json!({"status":"unknown", "message":"The app could not confirm the saved brief. Running session-brief again is safe."}),
                    None,
                ));
            };
            if let (Some(count), Ok(mut recovery)) = (open_questions, handle.recovery.lock()) {
                recovery.report_open_questions(count);
            }
            let refresh = json!({"type":"get_state", "id":uuid::Uuid::new_v4().to_string()});
            if let Err(error) = handle.send_raw(&refresh.to_string()) {
                diagnostic(emitter, &emitter.sid, error);
            }
            Ok((json!({"status":"ok", "path":path}), None))
        }
        Some(FollowUp::Switch(message, selection)) => {
            let attempt = super::selection::Attempt::reserve(
                &mut handles,
                &emitter.sid,
                binding,
                &message,
                &selection,
            )?;
            drop(handles);
            Ok((attempt.run(state, emitter, &message, &selection), None))
        }
        follow_up => Ok((receipt, follow_up)),
    }
}

fn check_open_questions(on_duty: bool, count: Option<u32>) -> Result<(), &'static str> {
    match (on_duty, count) {
        (true, None) => Err("A duty session states how many questions on its page wait for the operator: add --open-questions <n>, 0 when none."),
        (false, Some(_)) => Err("Only a duty session reports --open-questions."),
        _ => Ok(()),
    }
}

fn duty_read(state: &Sessions, sid: &str, binding: &Binding) -> Result<Value, String> {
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
    let mut receipt = super::duty::list(&mut handles, sid, &binding.store, failed)?;
    let creators = super::duty::creator_sources(&handles, sid);
    let planners = super::care::planners(&handles, binding)?;
    drop(handles);
    if let Some(fields) = receipt.as_object_mut() {
        fields.insert("creators".into(), super::duty::creators(creators));
        fields.insert("planners".into(), planners.into());
    }
    Ok(receipt)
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
            return Ok(close_offer(
                handles,
                sid,
                binding,
                close::Target::Helper {
                    task,
                    creator_request_id,
                    role,
                },
            ))
        }
        Request::CloseReplaced { task, transcript } => {
            return Ok(close_offer(
                handles,
                sid,
                binding,
                close::Target::Replaced { task, transcript },
            ))
        }
        Request::DutyList => return Ok(later(FollowUp::DutyRead)),
        Request::DutyRepair { run_id } => {
            let action = super::duty::RunAction::Repair;
            return Ok(later(FollowUp::Run { run_id, action }));
        }
        Request::DutyDecline { run_id, reason } => {
            let action = super::duty::RunAction::Decline(reason);
            return Ok(later(FollowUp::Run { run_id, action }));
        }
        Request::Notify {
            task,
            session,
            text,
        } => {
            let target =
                notification_target(handles, sid, binding, task.as_deref(), session.as_deref())?;
            let notice = crate::needs_you::Notification::new(target, &text)?;
            return Ok(later(FollowUp::Notify(notice)));
        }
        Request::SessionEpic { epic_id } => return Ok(later(FollowUp::SessionEpic(epic_id))),
        Request::SessionBrief {
            path,
            open_questions,
        } => return Ok(later(FollowUp::SessionBrief(path, open_questions))),
        Request::Message(message) => {
            if let Some(selection) = message.selection.clone() {
                return Ok(later(FollowUp::Switch(Box::new(message), selection)));
            }
            if message.coordinator_grant_id.is_some() {
                return Err(
                    "Option-bearing messages require confirmed selection before delivery".into(),
                );
            }
            let route = message.route(handles, sid, binding)?;
            let receipt = operator::queue_message(handles, sid, &route, message.text)?;
            return Ok((receipt, Some(FollowUp::Deliver(route.target))));
        }
    };
    Ok((result, None))
}

fn later(follow_up: FollowUp) -> (Value, Option<FollowUp>) {
    (Value::Null, Some(follow_up))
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
        let caller = Caller::sending(handles.get(sid))?;
        if self.selection.is_some()
            && self.coordinator_grant_id.as_deref() != Some(&caller.grant.grant_id)
        {
            return Err("This session's conversation changed; nothing was sent".into());
        }
        if self.text.trim().is_empty() || self.text.len() > TEXT_LIMIT {
            return Err("Supply nonblank message text (maximum 8192 UTF-8 bytes) on stdin".into());
        }
        let (target, key, reference) = caller.message_target(
            handles,
            binding,
            self.task.as_deref(),
            self.creator_request_id.as_deref(),
            self.role,
        )?;
        if self.selection.is_some() {
            caller.may_select(target)?;
        }
        for handle in [sid, target].into_iter().filter_map(|id| handles.get(id)) {
            close::worker_controls(handle)?;
        }
        Ok(Route {
            target: target.to_owned(),
            key,
            reference,
            duty: caller.duty.is_some(),
        })
    }
}

fn close_offer(
    handles: &mut Handles,
    sid: &str,
    binding: &Binding,
    target: close::Target,
) -> (Value, Option<FollowUp>) {
    match close::prepare(handles, sid, binding, target) {
        Ok(offer) => later(FollowUp::Close(offer)),
        Err(reason) => (close::refused(None, &reason), None),
    }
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
            "More than one live session; specify --role planning, implementation, review or friction"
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
