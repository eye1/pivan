use super::{now, store, task_reference, Binding, Role, WatchSession};
use crate::task_start::{recorded_worker_link, LiveOwner};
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
}

struct StateValue {
    revision: Uuid,
    grant: Option<Grant>,
}

#[derive(Clone)]
pub(super) struct Control {
    state: Arc<Mutex<StateValue>>,
    changed: Arc<dyn Fn() + Send + Sync>,
}

impl Control {
    pub(super) fn new<R: tauri::Runtime>(app: tauri::AppHandle<R>, session: String) -> Self {
        let control = Self::notifying(move || {
            if let Err(error) = app.emit("pi-rpc:operator-delegation-changed", &session) {
                eprintln!("[operator delegation] Could not notify UI: {error}");
            }
        });
        control.notify();
        control
    }

    fn notifying(changed: impl Fn() + Send + Sync + 'static) -> Self {
        Self {
            state: Arc::new(Mutex::new(StateValue {
                revision: Uuid::new_v4(),
                grant: None,
            })),
            changed: Arc::new(changed),
        }
    }

    pub(super) fn notify(&self) {
        (self.changed)();
    }

    pub(super) fn grant(&self) -> Option<Grant> {
        self.state.lock().ok()?.grant.clone()
    }

    pub(super) fn revoke(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.grant = None;
            state.revision = Uuid::new_v4();
        }
        self.notify();
    }

    fn view(&self) -> Result<View, String> {
        let state = self.state.lock().map_err(|e| e.to_string())?;
        Ok(View {
            revision: state.revision.to_string(),
            enabled: state.grant.is_some(),
        })
    }

    fn set(&self, revision: &str, enabled: bool, session_id: &str) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|e| e.to_string())?;
        if Uuid::parse_str(revision).ok() != Some(state.revision) {
            return Err("The session changed; check Act as operator before trying again".into());
        }
        state.revision = Uuid::new_v4();
        state.grant = enabled.then(|| Grant {
            session_id: session_id.into(),
            grant_id: Uuid::new_v4().simple().to_string(),
            enabled_at: now(),
        });
        drop(state);
        self.notify();
        Ok(())
    }
}

impl WatchSession {
    pub(crate) fn revoke_operator(&self) {
        if let Some(control) = &self.coordinator {
            control.revoke();
        }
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
    let sessions = state.0.lock().map_err(|e| e.to_string())?;
    let watch = sessions.get(session_id).map(|handle| &handle.task_watch);
    let live = watch.and_then(|watch| watch.binding().zip(watch.coordinator.as_ref()));
    let Some((binding, control)) = live else {
        return if change.is_some() {
            Err("Operator delegation requires a live conversation".into())
        } else {
            Ok(None)
        };
    };
    if super::super::current_workspace_root()?.as_os_str()
        != std::path::Path::new(&binding.workspace).as_os_str()
    {
        return Err("The conversation's workspace is no longer active".into());
    }
    if let Some(change) = change {
        control.set(&change.revision, change.enabled, session_id)?;
    }
    control.view().map(Some)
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
    origin_task: Option<String>,
    sessions: Vec<LiveSession>,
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
            for path in paths {
                w.subscribe(&path, &self.binding.transcript)?;
            }
            Ok(())
        })
    }
}

impl crate::task_start::CoordinatorAuthority for StartWatch {
    fn authorize(&self, request: &StartRequest) -> Result<Grant, String> {
        let require_grant = || {
            self.control
                .as_ref()
                .and_then(Control::grant)
                .filter(|grant| Some(&grant.grant_id) == request.coordinator_grant_id.as_ref())
                .ok_or_else(|| {
                    "Act as operator is off or this grant is no longer current".to_owned()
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
            .filter(|live| {
                live.task.as_deref().is_some_and(|path| {
                    task_reference(workspace, path, false).ok().as_deref() == Some(&relative)
                }) || saved.as_ref().is_some_and(|(rpc, transcript)| {
                    let same_transcript = transcript
                        .as_ref()
                        .is_some_and(|path| live.transcript.as_ref() == Some(path));
                    same_transcript
                        || (&live.id == rpc
                            && live.transcript.as_ref().zip(transcript.as_ref()).is_none())
                })
            })
            .min_by_key(|live| (live.role != Role::Implementation, live.id.as_str()))
            .map(|live| LiveOwner {
                session_id: live.id.clone(),
                role: live.role,
            })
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

pub(in super::super) fn watches_worker(
    sessions: &std::collections::HashMap<String, super::PiRpcSessionHandle>,
    sid: &str,
) -> bool {
    let Some((worker, path)) = sessions
        .get(sid)
        .and_then(|handle| handle.task_watch.binding().zip(handle.task_path.as_deref()))
    else {
        return false;
    };
    let mut delegated = sessions
        .values()
        .filter_map(|handle| {
            let watch = &handle.task_watch;
            let binding = watch.binding()?;
            (binding.workspace == worker.workspace && watch.coordinator.as_ref()?.grant().is_some())
                .then_some(&binding.transcript)
        })
        .peekable();
    if delegated.peek().is_none() {
        return false;
    }
    let Ok(task) = task_reference(Path::new(&worker.workspace), path, true) else {
        return false;
    };
    store::read(&worker.store, &worker.workspace, |watches| {
        delegated.any(|id| watches.contains(&task, id))
    })
    .unwrap_or(false)
}

#[cfg(test)]
#[path = "coordinator_tests.rs"]
mod tests;
