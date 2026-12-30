use super::{permission::check_member_scope, store, task_reference, Binding, Role};
use crate::task_start::{awaits_follow_up, recorded_worker_link, LiveOwner};
use pivan_domain::task_authority::{CoordinatorGrant as Grant, EarlierWorker, StartRequest};
use std::{path::Path, sync::Arc};

struct LiveSession {
    id: String,
    task: Option<String>,
    transcript: Option<String>,
    role: Role,
    idle: bool,
}

pub(crate) struct StartWatch {
    pub(super) binding: Binding,
    pub(super) assistant: Option<Grant>,
    pub(super) duty: Option<super::permission::Snapshot>,
    pub(super) origin_task: Option<String>,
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
                    idle: super::close::check_idle(live).is_ok(),
                })
            })
            .collect();
        Some(Self {
            binding,
            assistant: handle.task_watch.assistant().cloned(),
            duty: super::permission::snapshot(&handles, sid),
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

impl StartWatch {
    fn workers<'a>(&'a self, task: &str) -> impl Iterator<Item = &'a LiveSession> {
        let workspace = Path::new(&self.binding.workspace);
        let relative = task_reference(workspace, task, false).ok();
        let saved = recorded_worker_link(task);
        let planning_origin = relative.as_ref().and_then(|task| {
            store::read(&self.binding.store, &self.binding.workspace, |w| {
                w.publication(task).map(|p| p.creator.clone())
            })
            .ok()
            .flatten()
        });
        self.sessions
            .iter()
            .filter(|live| {
                !live.role.is_side_session() && !(live.role == Role::Planning && live.idle)
            })
            .filter(move |live| {
                relative.as_deref().is_some_and(|relative| {
                    live.is_on(workspace, relative)
                        || (live.role == Role::Planning
                            && live
                                .transcript
                                .as_ref()
                                .zip(planning_origin.as_ref())
                                .is_some_and(|(live, origin)| live == origin))
                        || saved.as_ref().is_some_and(|(rpc, transcript)| {
                            let same_transcript = transcript
                                .as_ref()
                                .is_some_and(|path| live.transcript.as_ref() == Some(path));
                            same_transcript
                                || (&live.id == rpc
                                    && live.transcript.as_ref().zip(transcript.as_ref()).is_none())
                        })
                })
            })
    }
}

impl crate::task_start::CoordinatorAuthority for StartWatch {
    fn authorize(&self, request: &StartRequest) -> Result<Grant, String> {
        self.permit(request)
    }

    fn earlier_worker(&self, task: &str) -> Option<EarlierWorker> {
        if !awaits_follow_up(task) {
            return None;
        }
        let mut workers = self.workers(task);
        let (only, None) = (workers.next()?, workers.next()) else {
            return None;
        };
        (only.role == Role::Implementation && only.idle).then(|| EarlierWorker {
            session_id: only.id.clone(),
            transcript: only.transcript.clone().unwrap_or_default(),
        })
    }

    fn live_owner(&self, task: &str) -> Option<LiveOwner> {
        self.workers(task)
            .min_by_key(|live| (live.role != Role::Implementation, live.id.as_str()))
            .map(LiveSession::owner)
    }

    fn live_side_session(&self, task: &str, action: &str) -> Option<LiveOwner> {
        let workspace = Path::new(&self.binding.workspace);
        let relative = task_reference(workspace, task, false).ok()?;
        self.sessions
            .iter()
            .find(|live| live.role.label() == action && live.is_on(workspace, &relative))
            .map(LiveSession::owner)
    }

    fn check_named(&self, task: &str) -> Result<(), String> {
        self.duty
            .as_ref()
            .map_or(Ok(()), |duty| duty.check_named(task))
    }

    fn check_scope(&self, task: &str) -> Result<(), String> {
        if let Some(duty) = &self.duty {
            duty.check_autostart(task, super::starts::Admission::Member)
        } else {
            check_member_scope(&self.binding, task)
        }
    }
}

#[cfg(test)]
#[path = "coordinator_tests.rs"]
mod tests;
