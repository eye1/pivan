use super::{now, store, task_reference, Binding, Role, WatchSession};
use crate::task_start::{recorded_worker_link, LiveOwner};
use pivan_domain::pi_live::task_watch::coordinator_notice::GrantEnd;
use pivan_domain::task_authority::{CoordinatorGrant as Grant, StartRequest};
use serde::Serialize;
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::Emitter;
use uuid::Uuid;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct View {
    revision: String,
    enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    duty: Option<DutyView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DutyView {
    workspace_root: String,
    epic_id: String,
    on: bool,
    stopped: bool,
}

struct StateValue {
    revision: Uuid,
    grant: Option<Grant>,
    ended: Option<GrantEnd>,
}

#[derive(Clone)]
pub(super) struct Control {
    state: Arc<Mutex<StateValue>>,
    changed: Arc<dyn Fn() + Send + Sync>,
    ended: Arc<dyn Fn(GrantEnd) + Send + Sync>,
}

impl Control {
    pub(super) fn new<R: tauri::Runtime>(app: tauri::AppHandle<R>, session: String) -> Self {
        let emitter = super::EventLoopEmitter::new(app.clone(), session.clone(), 0);
        let control = Self::notifying(
            move || {
                if let Err(error) = app.emit("pi-rpc:operator-delegation-changed", &session) {
                    eprintln!("[Coordinator mode] Could not notify UI: {error}");
                }
            },
            move |reason| super::diagnostic(&emitter, &emitter.sid, reason.notice()),
        );
        control.notify();
        control
    }

    fn notifying(
        changed: impl Fn() + Send + Sync + 'static,
        ended: impl Fn(GrantEnd) + Send + Sync + 'static,
    ) -> Self {
        Self {
            state: Arc::new(Mutex::new(StateValue {
                revision: Uuid::new_v4(),
                grant: None,
                ended: None,
            })),
            changed: Arc::new(changed),
            ended: Arc::new(ended),
        }
    }

    pub(super) fn notify(&self) {
        (self.changed)();
    }

    pub(super) fn grant(&self) -> Option<Grant> {
        self.state.lock().ok()?.grant.clone()
    }

    pub(super) fn revoke(&self) -> bool {
        let existed = self.state.lock().is_ok_and(|mut state| {
            state.revision = Uuid::new_v4();
            state.grant.take().is_some()
        });
        self.notify();
        if existed {
            crate::duty::trigger(crate::duty::Trigger::AllEpics);
        }
        existed
    }

    pub(super) fn notice_state(&self) -> Option<(bool, Option<GrantEnd>)> {
        let state = self.state.lock().ok()?;
        Some((state.grant.is_some(), state.ended))
    }

    fn view(&self) -> Result<View, String> {
        let state = self.state.lock().map_err(|e| e.to_string())?;
        Ok(View {
            revision: state.revision.to_string(),
            enabled: state.grant.is_some(),
            duty: None,
        })
    }

    fn set(&self, revision: &str, enabled: bool, session_id: &str) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|e| e.to_string())?;
        if Uuid::parse_str(revision).ok() != Some(state.revision) {
            return Err("The session changed; check Coordinator mode before trying again".into());
        }
        state.revision = Uuid::new_v4();
        state.ended = None;
        let ended = state.grant.is_some() && !enabled;
        state.grant = enabled.then(|| Grant {
            session_id: session_id.into(),
            grant_id: Uuid::new_v4().simple().to_string(),
            enabled_at: now(),
        });
        drop(state);
        self.notify();
        if ended {
            crate::duty::trigger(crate::duty::Trigger::AllEpics);
        }
        Ok(())
    }
}

impl WatchSession {
    pub(super) fn authority(&self) -> Option<Grant> {
        match &self.duty {
            Some(duty) => duty.grant(),
            None => self.coordinator.as_ref().and_then(Control::grant),
        }
    }

    pub(crate) fn clear_operator_grant(&self) -> bool {
        self.coordinator.as_ref().is_some_and(Control::revoke)
    }

    pub(crate) fn announce_grant_end(&self, reason: GrantEnd) {
        if let Some(control) = &self.coordinator {
            if let Ok(mut state) = control.state.lock() {
                if state.grant.is_none() {
                    state.ended = Some(reason);
                }
            }
            (control.ended)(reason);
        }
    }

    pub(crate) fn revoke_operator(&self, reason: GrantEnd) {
        if reason == GrantEnd::Stop {
            self.stop_duty();
        }
        if self.clear_operator_grant() {
            self.announce_grant_end(reason);
        }
    }

    pub(in super::super) fn defer_identity_grant_end(
        &mut self,
        command: &'static str,
        id: Option<serde_json::Value>,
        reason: GrantEnd,
    ) {
        self.identity_grant_end = Some((command, id, reason));
    }

    pub(in super::super) fn finish_identity_grant_end(
        &mut self,
        command: &str,
        id: Option<&serde_json::Value>,
        changed: bool,
    ) -> Option<GrantEnd> {
        let pending = self.identity_grant_end.as_ref()?;
        if pending.0 != command || pending.1.as_ref() != id {
            return None;
        }
        let (_, _, reason) = self.identity_grant_end.take()?;
        let reason = if changed { reason } else { GrantEnd::Ended };
        if let Some(control) = &self.coordinator {
            if let Ok(mut state) = control.state.lock() {
                if state.grant.is_none() {
                    state.ended = Some(reason);
                }
            }
        }
        Some(reason)
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Change {
    revision: String,
    enabled: bool,
}

pub(crate) fn view_or_set(
    session_id: &str,
    change: Option<Change>,
    state: &super::super::RpcGlobalState,
) -> Result<Option<View>, String> {
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    let Some(handle) = sessions.get_mut(session_id) else {
        return if change.is_some() {
            Err("Coordinator mode requires a live conversation".into())
        } else {
            Ok(None)
        };
    };
    let watch = &handle.task_watch;
    let Some((binding, control)) = watch.binding().zip(watch.coordinator.as_ref()) else {
        return if change.is_some() {
            Err("Coordinator mode requires a live conversation".into())
        } else {
            Ok(None)
        };
    };
    if super::super::current_workspace_root()?.as_os_str()
        != std::path::Path::new(&binding.workspace).as_os_str()
    {
        return Err("The conversation's workspace is no longer active".into());
    }
    if let Some(duty) = watch.duty.as_deref() {
        if change.is_some() {
            return Err("A duty session has no Coordinator mode".into());
        }
        let mut view = control.view()?;
        view.duty = Some(DutyView {
            workspace_root: duty.workspace().into(),
            epic_id: duty.epic().into(),
            on: duty.since().is_some(),
            stopped: duty.stopped(),
        });
        return Ok(Some(view));
    }
    let view = if let Some(change) = change {
        control.set(&change.revision, change.enabled, session_id)?;
        let view = control.view()?;
        if handle.notification.busy {
            handle.send_coordinator_notice();
        }
        view
    } else {
        control.view()?
    };
    Ok(Some(view))
}

struct LiveSession {
    id: String,
    task: Option<String>,
    transcript: Option<String>,
    role: Role,
}

pub(crate) struct StartWatch {
    binding: Binding,
    control: Option<Control>,
    duty: Option<super::duty::Snapshot>,
    origin_task: Option<String>,
    sessions: Vec<LiveSession>,
}

impl LiveSession {
    fn is_on(&self, workspace: &Path, relative: &str) -> bool {
        self.task.as_deref().is_some_and(|path| {
            task_reference(workspace, path, false).ok().as_deref() == Some(relative)
        })
    }

    fn owner(&self) -> LiveOwner {
        LiveOwner {
            session_id: self.id.clone(),
            role: self.role,
        }
    }
}

impl StartWatch {
    pub(crate) fn for_channel(
        state: &super::super::RpcGlobalState,
        sid: &str,
        origin: &super::super::SharedStartChannel,
    ) -> Option<Self> {
        let handles = state.0.lock().ok()?;
        let handle = handles.get(sid)?;
        if !Arc::ptr_eq(handle.start_channel.as_ref()?, origin) {
            return None;
        }
        let binding = handle.task_watch.binding()?.clone();
        let sessions = handles
            .iter()
            .filter_map(|(id, live)| {
                let observed = live.task_watch.binding();
                if observed.is_some_and(|target| target.workspace != binding.workspace) {
                    return None;
                }
                Some(LiveSession {
                    id: id.clone(),
                    task: live.task_path.clone(),
                    transcript: observed.map(|target| target.transcript.clone()),
                    role: live.watch_role(),
                })
            })
            .collect();
        Some(Self {
            binding,
            control: handle.task_watch.coordinator.clone(),
            duty: super::duty::snapshot(&handles, sid),
            origin_task: handle.task_path.clone(),
            sessions,
        })
    }

    pub(crate) fn subscribe(&self, tasks: &[&str]) -> Result<(), String> {
        let paths = tasks
            .iter()
            .map(|task| task_reference(Path::new(&self.binding.workspace), task, true))
            .collect::<Result<Vec<_>, _>>()?;
        store::update(&self.binding.store, &self.binding.workspace, |w| {
            w.subscribe_all(&paths, &self.binding.transcript)
        })
    }
}

impl crate::task_start::CoordinatorAuthority for StartWatch {
    fn authorize(&self, request: &StartRequest) -> Result<Grant, String> {
        if let Some(duty) = &self.duty {
            if request.coordinator_grant_id.as_ref() != Some(&duty.grant.grant_id) {
                return Err("This duty grant is no longer current".into());
            }
            duty.check_start(&request.action, &request.target)?;
            return Ok(duty.grant.clone());
        }
        let require_grant = || {
            self.control
                .as_ref()
                .and_then(Control::grant)
                .filter(|grant| Some(&grant.grant_id) == request.coordinator_grant_id.as_ref())
                .ok_or_else(|| {
                    "Coordinator mode is off or this grant is no longer current".to_owned()
                })
        };
        require_grant()?;
        if let Some(task) = &self.origin_task {
            crate::task_start::check_worker_controls(task)?;
        }
        self.check_scope(&request.target)?;
        for member in &request.snapshot {
            self.check_scope(&member.task_path)?;
        }
        require_grant()
    }

    fn live_owner(&self, task: &str) -> Option<LiveOwner> {
        let workspace = Path::new(&self.binding.workspace);
        let relative = task_reference(workspace, task, false).ok()?;
        let saved = recorded_worker_link(task);
        self.sessions
            .iter()
            .filter(|live| live.role != Role::Review)
            .filter(|live| {
                live.is_on(workspace, &relative)
                    || saved.as_ref().is_some_and(|(rpc, transcript)| {
                        let same_transcript = transcript
                            .as_ref()
                            .is_some_and(|path| live.transcript.as_ref() == Some(path));
                        same_transcript
                            || (&live.id == rpc
                                && live.transcript.as_ref().zip(transcript.as_ref()).is_none())
                    })
            })
            .min_by_key(|live| (live.role != Role::Implementation, live.id.as_str()))
            .map(LiveSession::owner)
    }

    fn live_reviewer(&self, task: &str) -> Option<LiveOwner> {
        let workspace = Path::new(&self.binding.workspace);
        let relative = task_reference(workspace, task, false).ok()?;
        self.sessions
            .iter()
            .find(|live| live.role == Role::Review && live.is_on(workspace, &relative))
            .map(LiveSession::owner)
    }

    fn check_scope(&self, task: &str) -> Result<(), String> {
        let relative = task_reference(Path::new(&self.binding.workspace), task, true)?;
        let (subscribed, created) = scope(&self.binding, &relative)?;
        if subscribed || created {
            Ok(())
        } else {
            Err(format!(
                "Task {relative} is outside this coordinator's created or subscribed tasks"
            ))
        }
    }
}

pub(super) fn scope(binding: &Binding, task: &str) -> Result<(bool, bool), String> {
    let identity =
        crate::task_successor::directory_identity(&Path::new(&binding.workspace).join(task))?;
    store::read(&binding.store, &binding.workspace, |w| {
        (
            w.contains(task, &binding.transcript),
            w.created(task, &binding.transcript, &identity),
        )
    })
}

#[cfg(test)]
#[path = "coordinator_tests.rs"]
mod tests;
