use super::{
    launch_origin::LaunchOrigin, live_process::NativeLiveStream, session_launch::NativeStartup,
    task_sessions::save::Busy, EventLoopEmitter, PiRpcSessionHandle,
};
use pivan_domain::pi_history::{delivery::SessionDelivery, PiSessionDisplayType};
use pivan_domain::pi_live::task_watch::{
    delivery::Queued,
    turn::{self, Turn},
    IdleEvent, Payload, Role, Source,
};
use pivan_domain::task_authority::CoordinatorGrant;
use serde_json::Value;
use std::{
    collections::{BTreeSet, HashMap},
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::Runtime;

#[path = "task_watch/care.rs"]
mod care;
#[path = "task_watch/channel.rs"]
mod channel;
#[path = "task_watch/close.rs"]
pub(crate) mod close;
#[path = "task_watch/coordinator.rs"]
pub(crate) mod coordinator;
#[path = "task_watch/creator.rs"]
pub(crate) mod creator;
#[path = "task_watch/creator_ready.rs"]
mod creator_ready;
#[path = "task_watch/delivery.rs"]
mod delivery;
#[path = "task_watch/duty.rs"]
pub(crate) mod duty;
#[path = "task_watch/earlier_worker.rs"]
pub(crate) mod earlier_worker;
#[path = "task_watch/facts.rs"]
mod facts;
#[path = "task_watch/one_voice.rs"]
mod one_voice;
#[path = "task_watch/operator.rs"]
pub(crate) mod operator;
#[path = "task_watch/permission.rs"]
pub(crate) mod permission;
#[path = "task_watch/relations.rs"]
pub(crate) mod relations;
#[path = "task_watch/selection.rs"]
mod selection;
#[path = "task_watch/session_epic.rs"]
mod session_epic;
#[path = "task_watch/starts.rs"]
mod starts;
#[path = "task_watch/store.rs"]
mod store;

pub(super) use channel::attach;
pub(super) use delivery::schedule;
#[cfg(test)]
pub(super) use delivery::tests::deliver_for_test;
use delivery::Delivery;

type Sessions = Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>;
const MAX_PATH: usize = 4096;

#[derive(Default, PartialEq, Eq)]
enum InputHold {
    #[default]
    None,
    InitialPrompt,
    CoordinatorSelection,
    InPlaceSelection(uuid::Uuid),
}

#[derive(Default)]
pub(crate) struct WatchSession {
    binding: Option<Binding>,
    grant: Option<CoordinatorGrant>,
    creator_request_id: Option<String>,
    turn: Turn,
    queued: Vec<Queued>,
    delivery: Option<Delivery>,
    scheduled: bool,
    restore_pending: bool,
    identity_probe: Option<String>,
    pub(crate) display_type: Option<PiSessionDisplayType>,
    left: Option<Left>,
    pub(crate) duty: Option<Box<duty::DutySession>>,
    input_hold: InputHold,
    pub(crate) launch_model_pending: bool,
    channel: Option<channel::Listener>,
    pending_close: Option<close::Pending>,
    operator: operator::OperatorInput,
}

struct Left {
    transcript: String,
    copies_only: bool,
    on_duty: bool,
}

#[derive(Clone)]
struct Binding {
    workspace: String,
    transcript: String,
    store: PathBuf,
}

impl WatchSession {
    pub(super) fn configure(
        &mut self,
        session_id: &str,
        workspace: &Path,
        transcript: &str,
    ) -> Result<(), String> {
        let store = store::path()?;
        self.binding = Some(Binding {
            workspace: workspace
                .to_str()
                .ok_or("Invalid workspace path")?
                .to_owned(),
            transcript: transcript.to_owned(),
            store,
        });
        self.left = None;
        self.grant = Some(CoordinatorGrant {
            session_id: session_id.to_owned(),
            grant_id: new_grant_id(),
            duty: false,
        });
        self.restore_pending = true;
        Ok(())
    }

    fn assistant(&self) -> Option<CoordinatorGrant> {
        let kind = self.display_type.filter(|kind| kind.is_assistant())?;
        self.binding()?;
        let mut grant = self.grant.clone()?;
        grant.duty = kind == PiSessionDisplayType::Duty;
        Some(grant)
    }

    fn beside_duty(&self) -> bool {
        self.duty.is_none()
            && self
                .display_type
                .is_some_and(PiSessionDisplayType::is_assistant)
    }

    pub(super) fn leaving(&mut self, copy: bool) {
        self.retain_undelivered();
        if let Some(binding) = &mut self.binding {
            let transcript = std::mem::take(&mut binding.transcript);
            match &mut self.left {
                Some(left) => left.copies_only &= copy,
                None => {
                    self.left = Some(Left {
                        transcript,
                        copies_only: copy,
                        on_duty: self.duty.is_some(),
                    });
                }
            }
        }
        self.identity_probe = None;
        if self.duty.take().is_some() {
            relations::notify();
        }
        self.creator_request_id = None;
        self.turn = Turn::default();
        self.operator = operator::OperatorInput::default();
        self.scheduled = false;
        if matches!(
            self.input_hold,
            InputHold::CoordinatorSelection | InputHold::InPlaceSelection(_)
        ) {
            self.input_hold = InputHold::None;
        }
        self.channel = None;
    }

    pub(super) fn startup_input_sent(&mut self) {
        if self.input_hold == InputHold::InitialPrompt {
            self.input_hold = InputHold::None;
        }
    }

    pub(super) fn injected_turn(&self) -> bool {
        self.turn.injected()
    }

    pub(super) fn event_only(&self) -> bool {
        self.turn.event_only()
    }

    fn arrived(&mut self, transcript: &str) {
        let left = self.left.take();
        let Some(binding) = &mut self.binding else {
            return;
        };
        transcript.clone_into(&mut binding.transcript);
        let Some(left) = left.filter(|left| left.transcript != transcript) else {
            return;
        };
        let assisted = !left.on_duty
            && self
                .display_type
                .is_some_and(PiSessionDisplayType::is_assistant);
        if !left.copies_only {
            let saved = crate::pi_session_grouping::saved_display_type(
                Path::new(transcript),
                Path::new(&binding.workspace),
            );
            self.display_type = saved.or(self
                .display_type
                .filter(|kind| kind.side_session_role().is_some()));
        }
        if let Some(grant) = &mut self.grant {
            grant.grant_id = new_grant_id();
        }
        if assisted {
            crate::duty::trigger(crate::duty::Trigger::AllEpics);
        }
    }

    pub(super) fn transcript(&self) -> Option<&str> {
        self.binding().map(|binding| binding.transcript.as_str())
    }

    fn binding(&self) -> Option<&Binding> {
        self.binding
            .as_ref()
            .filter(|binding| !binding.transcript.is_empty())
    }
}

impl Drop for WatchSession {
    fn drop(&mut self) {
        if self.duty.is_some() {
            relations::notify();
        }
        if self.beside_duty() {
            crate::duty::trigger(crate::duty::Trigger::AllEpics);
        }
        if self.display_type == Some(PiSessionDisplayType::Creator) {
            if let Some(binding) = self.binding() {
                creator_settled(binding);
            }
        }
        self.retain_undelivered();
    }
}

fn creator_settled(binding: &Binding) {
    crate::duty::trigger(crate::duty::Trigger::CreatorSettled {
        workspace: binding.workspace.clone(),
        transcript: binding.transcript.clone(),
    });
}

impl PiRpcSessionHandle {
    pub(crate) fn note_busy(&self, busy: &mut Busy) -> Result<(), String> {
        let working = self.notification.busy
            || self.task_watch.input_hold != InputHold::None
            || self.task_watch.launch_model_pending
            || self
                .recovery
                .lock()
                .map_err(|error| error.to_string())?
                .selection_obstruction()
                .is_some();
        if !working {
            return Ok(());
        }
        let binding = self.task_watch.binding();
        busy.tasks.extend(self.task_path.as_ref().map(|task| {
            binding.map_or_else(
                || PathBuf::from(task),
                |binding| Path::new(&binding.workspace).join(task),
            )
        }));
        busy.files.extend(
            binding
                .and_then(|binding| Path::new(&binding.transcript).file_name()?.to_str())
                .map(str::to_owned),
        );
        Ok(())
    }

    pub(crate) fn watch_role(&self) -> Role {
        if let Some(role) = self
            .task_watch
            .display_type
            .and_then(PiSessionDisplayType::side_session_role)
        {
            role
        } else if self.task_created_channel.as_ref().is_some_and(|channel| {
            channel
                .lock()
                .is_ok_and(|channel| channel.is_live_planner())
        }) {
            Role::Planning
        } else {
            Role::Implementation
        }
    }
}

pub(crate) fn busy_work(sessions: &Sessions) -> Result<Busy, String> {
    let mut busy = Busy::default();
    for handle in sessions.lock().map_err(|error| error.to_string())?.values() {
        handle.note_busy(&mut busy)?;
    }
    Ok(busy)
}

fn task_reference(workspace: &Path, task: &str, existing: bool) -> Result<String, String> {
    let task_path = Path::new(task);
    let path = if task_path.is_absolute() {
        task_path.to_owned()
    } else {
        workspace.join(task_path)
    };
    let reference = path
        .strip_prefix(workspace)
        .ok()
        .and_then(Path::to_str)
        .filter(|reference| {
            reference.len() <= MAX_PATH
                && pivan_domain::task::identity::valid_task_reference(reference)
        })
        .ok_or("Use a canonical task path in this workspace (epics/E000N-*/TNNNN-*)")?;
    if existing && (!path.is_dir() || path.canonicalize().ok().as_deref() != Some(&path)) {
        return Err("Task directory is missing or not canonical; list subscriptions to inspect stale entries".into());
    }
    Ok(reference.to_owned())
}

fn new_grant_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Nanos, true)
}

fn owns_conversation(handle: &PiRpcSessionHandle, binding: &Binding) -> bool {
    handle.task_watch.binding().is_some_and(|live| {
        live.workspace == binding.workspace && live.transcript == binding.transcript
    })
}

fn progress<R: Runtime>(
    emitter: &EventLoopEmitter<R>,
    sid: &str,
    kind: &str,
    message: String,
    content: Option<String>,
    delivery: Option<SessionDelivery>,
) {
    super::events::emit_event(
        &emitter.app,
        "pi-rpc:progress",
        super::events::PiRpcEventPayload {
            session_id: sid.to_owned(),
            event_type: Some(kind.to_owned()),
            message: Some(message),
            content,
            delivery,
            ..Default::default()
        },
    );
}

pub(super) fn diagnostic<R: Runtime>(emitter: &EventLoopEmitter<R>, sid: &str, error: String) {
    progress(emitter, sid, "task_session_diagnostic", error, None, None);
}

pub(super) fn start<R: Runtime>(startup: &mut NativeStartup<'_, R>, transcript: &str) {
    let duty_lease = startup.duty.take();
    let resumed = startup.session_file_path.is_some();
    let resumed_epic = duty_lease
        .as_ref()
        .filter(|_| resumed)
        .map(|lease| (lease.workspace.clone(), lease.epic.clone()));
    let fresh_work = duty_lease
        .as_ref()
        .filter(|_| !resumed)
        .map(|lease| duty::Work {
            items: crate::duty::work::open_items(
                Path::new(&lease.workspace),
                &lease.epic,
                crate::duty::cutoff(&lease.workspace),
            ),
            runs: crate::duty::runs::items_or_report(&lease.workspace, &lease.epic),
        });
    let emitter = EventLoopEmitter::new(
        startup.app_handle.clone(),
        startup.session_id.to_owned(),
        startup.numeric_id,
    );
    let result = (|| {
        let mut handles = startup
            .state
            .lock()
            .map_err(|error| format!("Task session registry unavailable: {error}"))?;
        let coordinator_selection_pending = if let LaunchOrigin::TaskStart(claim) = startup.origin {
            handles
                .get(&claim.session_id)
                .and_then(|origin| origin.start_channel.as_ref())
                .and_then(|channel| channel.lock().ok())
                .is_none_or(|channel| channel.coordinator_choices_pending(&claim.request_id))
        } else {
            false
        };
        let Some(handle) = handles.get_mut(startup.session_id) else {
            return Ok(());
        };
        handle.task_watch.launch_model_pending = startup.hold_for_model;
        handle
            .task_watch
            .configure(startup.session_id, &startup.workspace_root, transcript)?;
        handle.task_watch.input_hold = if coordinator_selection_pending {
            InputHold::CoordinatorSelection
        } else if startup.session_prompt.is_some() || fresh_work.is_some() {
            InputHold::InitialPrompt
        } else {
            InputHold::None
        };
        if let Some(mut lease) = duty_lease {
            lease.keep();
            duty::attach(&mut handles, startup.session_id, lease, fresh_work);
        }
        if let LaunchOrigin::Creator(claim) = startup.origin {
            let binding = handles.get(&claim.session_id).and_then(|origin| {
                let binding = origin.task_watch.binding()?;
                let subscribe = origin
                    .start_channel
                    .as_ref()?
                    .lock()
                    .ok()?
                    .creator_subscription_choice(&claim.request_id)?;
                Some((binding.clone(), subscribe))
            });
            if let Some((binding, subscribe)) = binding {
                store::update(&binding.store, &binding.workspace, |w| {
                    w.delegate(
                        transcript.into(),
                        binding.transcript.clone(),
                        claim.request_id.clone(),
                        subscribe,
                    )
                })?;
                if let Some(creator) = handles.get_mut(startup.session_id) {
                    creator.task_watch.creator_request_id = Some(claim.request_id.clone());
                }
            }
        }
        Ok(())
    })();
    if let Err(error) = result.and_then(|()| attach(&startup.state, &emitter)) {
        diagnostic(&emitter, startup.session_id, error);
    }
    schedule(&startup.state, &emitter, startup.session_id);
    if let Some((workspace, epic)) = resumed_epic {
        crate::duty::trigger(crate::duty::Trigger::EpicWork { workspace, epic });
    }
}

pub(crate) fn release_launch_model_hold<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: &Sessions,
    sid: &str,
) -> Result<(), String> {
    {
        let mut handles = state.lock().map_err(|error| error.to_string())?;
        let handle = handles
            .get_mut(sid)
            .ok_or("Session closed before launch model confirmation")?;
        handle.task_watch.launch_model_pending = false;
    }
    schedule(state, &EventLoopEmitter::new(app, sid.into(), 0), sid);
    Ok(())
}

fn release_coordinator_selection<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: &Sessions,
    sid: &str,
    transcript: &str,
) {
    let released = state.lock().is_ok_and(|mut sessions| {
        sessions.get_mut(sid).is_some_and(|handle| {
            let watch = &mut handle.task_watch;
            if watch.input_hold == InputHold::CoordinatorSelection
                && watch
                    .binding()
                    .is_some_and(|binding| binding.transcript == transcript)
            {
                watch.input_hold = InputHold::None;
                return true;
            }
            false
        })
    });
    if released {
        schedule(state, &EventLoopEmitter::new(app, sid.into(), 0), sid);
    }
}

pub(crate) fn start_outcome<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: &Sessions,
    caller: String,
    operation: &str,
    result: &Value,
) {
    if operation == "finish"
        && result.get("status").and_then(Value::as_str) == Some("started")
        && result.get("coordinator").is_some()
        && result.get("selection").is_some()
    {
        if let Some((sid, transcript)) = result
            .pointer("/launchIdentity/0")
            .and_then(Value::as_str)
            .zip(result.pointer("/launchIdentity/1").and_then(Value::as_str))
        {
            release_coordinator_selection(app.clone(), state, sid, transcript);
        }
    }
    if let Some(message) = result.get("subscriptionWarning").and_then(Value::as_str) {
        let emitter = EventLoopEmitter::new(app, caller, 0);
        diagnostic(
            &emitter,
            &emitter.sid,
            format!("Task started or chain approved, but could not subscribe: {message}"),
        );
    }
}

pub(crate) fn bind_publications(
    workspace: &Path,
    creator: &Path,
    receipts: &[pivan_domain::task_authority::Receipt],
    acknowledged: u64,
) -> Result<(), String> {
    let mut publications = receipts
        .iter()
        .filter(|receipt| receipt.sequence > acknowledged)
        .map(|receipt| {
            let task = task_reference(workspace, &receipt.task_path, true)?;
            let identity = crate::task_successor::directory_identity(&workspace.join(&task))?;
            Ok::<_, String>((task, identity))
        })
        .collect::<Result<Vec<_>, _>>()?;
    if publications.is_empty() {
        return Ok(());
    }
    let root = workspace;
    let workspace = root.to_str().ok_or("Invalid creation workspace")?;
    let creator = creator.to_str().ok_or("Invalid creation transcript")?;
    let store = store::path()?;
    store::read(&store, workspace, |w| {
        publications.retain(|(task, _)| w.needs_creator_binding(task));
    })?;
    if publications.is_empty() {
        return Ok(());
    }
    store::update(&store, workspace, |w| {
        for (task, identity) in &publications {
            w.bind_creator(creator, task, identity)?;
        }
        Ok(())
    })?;
    for (task, _) in publications {
        crate::duty::note_change(root, &root.join(task));
    }
    Ok(())
}

struct IdleAudience {
    task: String,
    creator_request_id: Option<String>,
    subscribers: BTreeSet<String>,
}

fn idle_audience(
    handle: &PiRpcSessionHandle,
    binding: &Binding,
    role: Role,
    listener: Option<&care::Listener>,
) -> Result<Option<IdleAudience>, String> {
    let task = handle
        .task_path
        .as_deref()
        .map(|task| task_reference(Path::new(&binding.workspace), task, true))
        .transpose()?;
    let delegated = handle
        .task_watch
        .creator_request_id
        .as_ref()
        .filter(|_| role == Role::Planning);
    store::read(&binding.store, &binding.workspace, |w| {
        let task = task.or_else(|| {
            listener?;
            w.published_by(&binding.transcript)
                .next()
                .map(str::to_owned)
        });
        if let Some(task) = task {
            let mut subscribers: BTreeSet<_> = w.subscribers(&task).cloned().collect();
            if let Some(listener) = listener {
                if let Some(assistant) = &listener.assistant {
                    subscribers.remove(assistant);
                }
                subscribers.extend(listener.watcher.clone());
            }
            return Some(IdleAudience {
                task,
                creator_request_id: None,
                subscribers,
            });
        }
        let (request, watcher) = match listener {
            Some(listener) => (listener.request.clone()?, listener.watcher.clone()?),
            None => {
                let (registered, caller) = w.creator_watch(&binding.transcript)?;
                (registered == delegated?).then(|| (registered.to_owned(), caller.to_owned()))?
            }
        };
        Some(IdleAudience {
            task: String::new(),
            creator_request_id: Some(request),
            subscribers: BTreeSet::from([watcher]),
        })
    })
}

impl<R: Runtime, B: Read, C: FnMut() -> u64> NativeLiveStream<'_, R, B, C> {
    pub(super) fn settle_task_watch(&mut self, ended: pivan_application::pi_live::Settlement) {
        let source = &self.emitter.sid;
        match route_idle(&self.state, source, self.child.id(), ended) {
            Ok(wake) => {
                for target in wake {
                    delivery::schedule(&self.state, &self.emitter, &target);
                }
            }
            Err(error) => diagnostic(&self.emitter, source, error),
        }
        delivery::schedule(&self.state, &self.emitter, source);
    }
}

fn route_idle(
    state: &Sessions,
    sid: &str,
    child_pid: u32,
    ended: pivan_application::pi_live::Settlement,
) -> Result<Vec<String>, String> {
    use pivan_application::pi_live::Settlement;
    let mut handles = state
        .lock()
        .map_err(|error| format!("Task session registry unavailable: {error}"))?;
    let Some(handle) = handles
        .get_mut(sid)
        .filter(|handle| handle.child_pid == child_pid)
    else {
        return Ok(Vec::new());
    };
    let Some((mut ended_with, response)) = handle.task_watch.turn.settle(ended == Settlement::Stop)
    else {
        return Ok(Vec::new());
    };
    if ended == Settlement::Error {
        ended_with = "error";
    }
    let Some(binding) = handle.task_watch.binding().cloned() else {
        return Ok(Vec::new());
    };
    let role = handle.watch_role();
    if role == Role::Planning {
        creator_settled(&binding);
    }
    let listener = if role.is_side_session() {
        None
    } else {
        care::listener(&handles, &binding)?
    };
    let role = if listener.is_some() {
        Role::Planning
    } else {
        role
    };
    let Some(handle) = handles.get(sid) else {
        return Ok(Vec::new());
    };
    let Some(IdleAudience {
        task,
        creator_request_id,
        mut subscribers,
    }) = idle_audience(handle, &binding, role, listener.as_ref())?
    else {
        return Ok(Vec::new());
    };
    subscribers.remove(&binding.transcript);
    one_voice::leave_to_duty(&handles, &binding, &task, &mut subscribers)?;
    let mut wake = match &listener {
        Some(listener) => heard_by_watcher(
            &mut handles,
            &binding,
            listener,
            (ended_with == "normal").then_some(&response),
            &mut subscribers,
        )?,
        None => Vec::new(),
    };
    let event = idle_event(
        &binding,
        task,
        creator_request_id,
        sid,
        role,
        ended_with,
        response,
    );
    if let Some(planner) = handles.get_mut(sid) {
        planner.task_watch.operator.settled(event.time.clone());
    }
    let retained = deliver_idle(&mut handles, sid, &binding, subscribers, &event, &mut wake);
    drop(handles);
    if let Some(epic) = listener.and_then(|listener| listener.waiting_epic) {
        crate::duty::trigger(crate::duty::Trigger::EpicWork {
            workspace: binding.workspace,
            epic,
        });
    }
    retained.map(|()| wake)
}

fn heard_by_watcher(
    handles: &mut HashMap<String, PiRpcSessionHandle>,
    binding: &Binding,
    listener: &care::Listener,
    final_reply: Option<&turn::Response>,
    subscribers: &mut BTreeSet<String>,
) -> Result<Vec<String>, String> {
    let Some(watcher) = listener.watcher.as_deref() else {
        return Ok(Vec::new());
    };
    let target = Binding {
        transcript: watcher.to_owned(),
        ..binding.clone()
    };
    duty::heard_planner(handles, &target, &binding.transcript);
    let Some(reply) = final_reply else {
        return Ok(Vec::new());
    };
    if !creator_ready::settle(binding, watcher, reply)? {
        return Ok(Vec::new());
    }
    subscribers.remove(watcher);
    let wake = restore(handles, binding, watcher);
    duty::plan_announced(handles, &binding.store, &target, &binding.transcript);
    Ok(wake.into_iter().collect())
}

fn deliver_idle(
    handles: &mut HashMap<String, PiRpcSessionHandle>,
    sid: &str,
    binding: &Binding,
    subscribers: BTreeSet<String>,
    event: &IdleEvent,
    wake: &mut Vec<String>,
) -> Result<(), String> {
    let mut offline = Vec::new();
    for subscriber in subscribers {
        let target = Binding {
            transcript: subscriber.clone(),
            ..binding.clone()
        };
        if let Some((target_sid, handle)) = handles
            .iter_mut()
            .find(|(target_sid, handle)| *target_sid != sid && owns_conversation(handle, &target))
        {
            if handle
                .task_watch
                .enqueue(Queued::Event(Box::new(event.clone())))
            {
                wake.push(target_sid.clone());
            } else {
                offline.push(subscriber);
                handle.task_watch.restore_pending = true;
            }
        } else {
            offline.push(subscriber);
        }
    }
    if offline.is_empty() {
        return Ok(());
    }
    store::update(&binding.store, &binding.workspace, |w| {
        for subscriber in offline {
            w.retain(&subscriber, event.clone());
        }
        Ok(())
    })
}

fn restore(
    handles: &mut HashMap<String, PiRpcSessionHandle>,
    binding: &Binding,
    transcript: &str,
) -> Option<String> {
    let target = Binding {
        transcript: transcript.to_owned(),
        ..binding.clone()
    };
    handles
        .iter_mut()
        .find(|(_, handle)| owns_conversation(handle, &target))
        .map(|(sid, handle)| {
            handle.task_watch.restore_pending = true;
            sid.clone()
        })
}

fn idle_event(
    binding: &Binding,
    task: String,
    creator_request_id: Option<String>,
    sid: &str,
    role: Role,
    ended_with: &str,
    response: turn::Response,
) -> IdleEvent {
    let folder = (!task.is_empty()).then(|| Path::new(&binding.workspace).join(&task));
    let kanban = folder.as_deref().and_then(facts::read_kanban);
    let lane = kanban
        .as_ref()
        .and_then(|value| value["currentLane"].as_str())
        .filter(|lane| lane.len() <= 64)
        .map(str::to_owned);
    let recorded_facts = folder
        .as_deref()
        .and_then(|folder| facts::for_idle(role, folder, kanban.as_ref()));
    IdleEvent {
        version: 1,
        kind: "session.idle".into(),
        id: uuid::Uuid::new_v4().to_string(),
        time: now(),
        source: Source {
            task_id: task
                .rsplit('/')
                .next()
                .unwrap_or_default()
                .chars()
                .take(5)
                .collect(),
            task,
            creator_request_id,
            session_id: sid.to_owned(),
            role,
        },
        payload: Payload {
            lane,
            ended_with: ended_with.into(),
            last_response: response.text,
            truncated: response.truncated,
            transcript: binding.transcript.clone(),
            recorded_facts,
        },
    }
}

#[cfg(test)]
#[path = "task_watch/tests.rs"]
mod tests;
