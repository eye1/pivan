use super::{
    care,
    channel::on_task,
    close::Target,
    coordinator::StartWatch,
    duty::DutySession,
    starts::{self, Admission},
    store, task_reference, Binding, PiRpcSessionHandle, Role, WatchSession,
};
use crate::{duty::work, task_start::StartClaim};
use pivan_domain::duty::{check_start, may_close, CloseTarget, ItemState, StartTarget};
use pivan_domain::task::worker_transcript::is_earlier_worker_than;
use pivan_domain::task_authority::{CoordinatorGrant as Grant, StartRequest};
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
};

type Handles = HashMap<String, PiRpcSessionHandle>;

impl WatchSession {
    pub(super) fn authority(&self) -> Option<Grant> {
        match &self.duty {
            Some(duty) => duty.grant(),
            None => self.assistant().cloned(),
        }
    }
}

pub(super) struct Caller<'a> {
    pub(super) grant: Grant,
    handle: &'a PiRpcSessionHandle,
    pub(super) duty: Option<&'a DutySession>,
}

impl<'a> Caller<'a> {
    pub(super) fn of(handle: &'a PiRpcSessionHandle) -> Option<Self> {
        Some(Self {
            grant: handle.task_watch.authority()?,
            handle,
            duty: handle.task_watch.duty.as_deref(),
        })
    }

    pub(super) fn sending(handle: Option<&'a PiRpcSessionHandle>) -> Result<Self, &'static str> {
        handle.and_then(Self::of).ok_or_else(|| {
            if handle.is_some_and(|handle| handle.task_watch.duty.is_some()) {
                "Duty is off for this epic or this session was stopped. No message was sent."
            } else {
                "Only an epic assistant can message other sessions. No message was sent."
            }
        })
    }

    fn reaches(&self, handles: &Handles, binding: &Binding, sid: &str) -> bool {
        self.duty.is_none_or(|duty| {
            duty.started(sid) || care::duty_cares_for(handles, binding, duty.epic(), sid)
        })
    }

    pub(super) fn may_select(&self, sid: &str) -> Result<(), &'static str> {
        if self.duty.is_some_and(|duty| !duty.started(sid)) {
            return Err("A duty session only changes models of sessions it started");
        }
        Ok(())
    }

    fn check_task(&self, binding: &Binding, task: &str) -> Result<(), String> {
        if self.duty.is_none() && !in_scope(binding, task)? {
            return Err("Task is outside this coordinator's created or subscribed tasks".into());
        }
        Ok(())
    }

    pub(super) fn message_target<'h>(
        &self,
        handles: &'h Handles,
        binding: &Binding,
        task: Option<&str>,
        creator_request_id: Option<&str>,
        role: Option<Role>,
    ) -> Result<(&'h str, &'static str, String), String> {
        let found = match (task, creator_request_id) {
            (Some(task), None) => {
                let task = task_reference(Path::new(&binding.workspace), task, true)?;
                self.check_task(binding, &task)?;
                let sid = on_task(handles, binding, &task, role, None, |id| {
                    self.reaches(handles, binding, id)
                })?;
                (sid, "task", task)
            }
            (None, Some(request)) => (
                creator_target(handles, self.handle, binding, request, role)?,
                "creatorRequestId",
                request.to_owned(),
            ),
            _ => return Err("Supply exactly one task path or creator request ID".into()),
        };
        if !self.reaches(handles, binding, found.0) {
            return Err(
                "A duty session only messages sessions it started and planners it looks after. No message was sent."
                    .into(),
            );
        }
        Ok(found)
    }

    pub(super) fn close_target<'h>(
        &self,
        handles: &'h Handles,
        binding: &Binding,
        target: &Target,
    ) -> Result<&'h str, String> {
        let (task, creator_request_id, role) = match target {
            Target::Helper {
                task,
                creator_request_id,
                role,
            } => (task, creator_request_id, *role),
            Target::Replaced { task, transcript } => {
                return self.replaced_target(handles, binding, task, transcript.as_deref());
            }
        };
        let sid = match (task, creator_request_id, role) {
            (Some(task), None, role) => {
                let workspace = Path::new(&binding.workspace);
                let task = task_reference(workspace, task, true)?;
                let task_path = workspace.join(&task);
                let task_path = task_path.to_str().ok_or("Invalid target task path")?;
                let history = if role == Some(Role::Planning) {
                    None
                } else {
                    crate::task_start::recorded_worker_link(task_path)
                        .and_then(|(_, history)| history)
                };
                self.check_task(binding, &task)?;
                let sid = on_task(handles, binding, &task, role, history.as_deref(), |_| true)
                    .map_err(|reason| match self.duty {
                        None if reason.starts_with("No live session") => {
                            "No live session for that task and role".into()
                        }
                        None if reason.contains("before messaging") => {
                            "More than one live session has that role".into()
                        }
                        _ => reason,
                    })?;
                crate::task_start::check_worker_controls(task_path)?;
                sid
            }
            (None, Some(request), None) => {
                creator_target(handles, self.handle, binding, request, None)?
            }
            _ => return Err("Supply a task and optional role, or a creator request ID".into()),
        };
        if let Some(duty) = self.duty {
            let role = handles
                .get(sid)
                .ok_or("Target session no longer live")?
                .watch_role();
            let ours =
                duty.started(sid) || care::duty_cares_for(handles, binding, duty.epic(), sid);
            if !may_close(CloseTarget::Helper(role), ours) {
                return Err(
                    "A duty session closes only its reviewers, friction sessions, creators and planners it looks after"
                        .into(),
                );
            }
        }
        Ok(sid)
    }

    fn replaced_target<'h>(
        &self,
        handles: &'h Handles,
        binding: &Binding,
        task: &str,
        transcript: Option<&str>,
    ) -> Result<&'h str, String> {
        let workspace = Path::new(&binding.workspace);
        let task = task_reference(workspace, task, true)?;
        self.check_task(binding, &task)?;
        let task_path = workspace.join(&task);
        let task_path = task_path.to_str().ok_or("Invalid target task path")?;
        crate::task_start::check_worker_controls(task_path)?;
        let no_follow_up = || "No live follow-up worker holds that task".to_owned();
        let Some((_, Some(recorded))) = crate::task_start::recorded_worker_link(task_path) else {
            return Err(no_follow_up());
        };
        let follow_up = on_task(
            handles,
            binding,
            &task,
            Some(Role::Implementation),
            None,
            |_| true,
        )
        .map_err(|reason| {
            if reason.starts_with("No live session") {
                no_follow_up()
            } else {
                "More than one live implementation worker holds that task".into()
            }
        })?;
        if handles[follow_up]
            .task_watch
            .binding()
            .map(|live| live.transcript.as_str())
            != Some(recorded.as_str())
        {
            return Err(no_follow_up());
        }
        if self
            .duty
            .is_some_and(|duty| !may_close(CloseTarget::ReplacedWorker, duty.started(follow_up)))
        {
            return Err("Duty can close a replaced worker only if this Duty session started the live follow-up".into());
        }
        let mut candidates = handles.iter().filter_map(|(id, handle)| {
            let live = handle.task_watch.binding()?;
            (id != follow_up
                && handle.task_path.is_none()
                && handle.watch_role() == Role::Implementation
                && live.workspace == binding.workspace
                && transcript.is_none_or(|path| path == live.transcript)
                && is_earlier_worker_than(task_path, &live.transcript, &recorded))
            .then_some((id.as_str(), live.transcript.as_str()))
        });
        let Some((id, first)) = candidates.next() else {
            return Err("No live replaced worker matches that task and transcript".into());
        };
        if let Some((_, second)) = candidates.next() {
            if transcript.is_some() {
                return Err("More than one live tab has that transcript; leave them open or close the exact tab manually".into());
            }
            let mut paths = vec![first, second];
            paths.extend(candidates.map(|(_, path)| path));
            paths.sort_unstable();
            paths.dedup();
            return Err(format!("More than one live replaced worker; read its final reply and select one with --transcript. Candidates: {paths:?}"));
        }
        Ok(id)
    }
}

fn creator_target<'a>(
    handles: &'a Handles,
    caller: &PiRpcSessionHandle,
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
    if role.is_some_and(|role| role != Role::Planning) {
        return Err(unavailable());
    }
    let delegated = caller.start_channel.as_ref().is_some_and(|channel| {
        channel
            .lock()
            .is_ok_and(|origin| origin.creator_message_allowed(request))
    });
    let creator = if delegated {
        handles
            .get_key_value(&format!("guided-create-task-request-{request}"))
            .filter(|(_, creator)| {
                creator.task_watch.creator_request_id.as_deref() == Some(request)
            })
    } else {
        care::planner(handles, binding, request)
    };
    let (id, creator) = creator.ok_or_else(unavailable)?;
    let target = creator
        .task_watch
        .binding()
        .filter(|target| target.workspace == binding.workspace)
        .filter(|_| creator.task_path.is_none() && !creator.watch_role().is_side_session())
        .ok_or_else(unavailable)?;
    let watched = store::read(&binding.store, &binding.workspace, |w| {
        w.creator_watch(&target.transcript) == Some((request, binding.transcript.as_str()))
    })?;
    if !watched {
        return Err(unavailable());
    }
    Ok(id)
}

pub(super) fn in_scope(binding: &Binding, task: &str) -> Result<bool, String> {
    let identity =
        crate::task_successor::directory_identity(&Path::new(&binding.workspace).join(task))?;
    store::read(&binding.store, &binding.workspace, |w| {
        w.contains(task, &binding.transcript) || w.created(task, &binding.transcript, &identity)
    })
}

pub(super) fn check_member_scope(binding: &Binding, task: &str) -> Result<(), String> {
    let relative = task_reference(Path::new(&binding.workspace), task, true)?;
    if in_scope(binding, &relative)? {
        Ok(())
    } else {
        Err(format!(
            "Task {relative} is outside this coordinator's created or subscribed tasks"
        ))
    }
}

impl StartWatch {
    pub(super) fn permit(&self, request: &StartRequest) -> Result<Grant, String> {
        if let Some(duty) = &self.duty {
            if request.coordinator_grant_id.as_ref() != Some(&duty.grant.grant_id) {
                return Err("This duty grant is no longer current".into());
            }
            if request.action == "approve-chain" {
                duty.check_autostart(&request.target, Admission::Root)?;
                for member in &request.snapshot {
                    duty.check_autostart(&member.task_path, Admission::Member)?;
                }
            } else {
                duty.check_start(&request.action, &request.target)?;
            }
            return Ok(duty.grant.clone());
        }
        let grant = self.assistant.as_ref().ok_or_else(|| {
            if request.action == "resume" {
                "Only an epic assistant can use `--resume`; otherwise use the task's Resume control."
            } else {
                "Only an epic assistant can do this without `--operator-message` naming the task."
            }
        })?;
        if request.coordinator_grant_id.as_ref() != Some(&grant.grant_id) {
            return Err("This session's conversation changed; nothing was started".into());
        }
        if let Some(task) = &self.origin_task {
            crate::task_start::check_worker_controls(task)?;
        }
        check_member_scope(&self.binding, &request.target)?;
        for member in &request.snapshot {
            check_member_scope(&self.binding, &member.task_path)?;
        }
        Ok(grant.clone())
    }
}

#[derive(Clone)]
pub(super) struct Snapshot {
    grant: Grant,
    active: bool,
    workspace: String,
    epic: String,
    seen: BTreeSet<String>,
    repairs: BTreeSet<String>,
    live: starts::Live,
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
        repairs: duty.repairs.clone(),
        live: starts::Live::observe(handles, duty.workspace()),
        store: handle.task_watch.binding()?.store.clone(),
    })
}

impl Snapshot {
    fn active_since(&self) -> Result<i64, String> {
        if !self.active {
            return Err("Duty is off or this session was stopped".into());
        }
        crate::duty::on_since(&self.workspace).ok_or_else(|| "Duty is off".into())
    }

    pub(super) fn check_autostart(&self, task: &str, mode: Admission<'_>) -> Result<(), String> {
        let workspace = Path::new(&self.workspace);
        let task = task_reference(workspace, task, true)?;
        let since = self.active_since()?;
        if !matches!(mode, Admission::Member) && work::epic_of(&task) != Some(self.epic.as_str()) {
            return Err(format!("Task {task} is outside this duty session's epic"));
        }
        let eligible = store::read(&self.store, &self.workspace, |watches| {
            starts::eligible(workspace, watches, &self.live, &task, since, mode).is_some()
        })?;
        if eligible {
            Ok(())
        } else {
            Err(format!("Task {task} is not eligible for Duty Autostart"))
        }
    }

    fn epic_task(&self, task: &str) -> Result<String, String> {
        let task = task_reference(Path::new(&self.workspace), task, true)?;
        if work::epic_of(&task) != Some(self.epic.as_str()) {
            return Err(format!("Task {task} is outside this duty session's epic"));
        }
        Ok(task)
    }

    pub(super) fn check_named(&self, task: &str) -> Result<(), String> {
        let task = self.epic_task(task)?;
        let watched = store::read(&self.store, &self.workspace, |watches| {
            self.live.watched(watches, &task)
        })?;
        if watched {
            return Err(format!(
                "Task {task} is watched by a live epic assistant, so Duty cannot start it"
            ));
        }
        Ok(())
    }

    pub(super) fn check_start(&self, action: &str, task: &str) -> Result<(), String> {
        self.check_action(action, task, Admission::Root)
    }

    fn check_action(&self, action: &str, task: &str, mode: Admission<'_>) -> Result<(), String> {
        let since = self.active_since()?;
        let workspace = Path::new(&self.workspace);
        let task = self.epic_task(task)?;
        let (coordinator_watched, autostart) =
            store::read(&self.store, &self.workspace, |watches| {
                (
                    self.live.watched(watches, &task),
                    action == "start"
                        && starts::eligible(workspace, watches, &self.live, &task, since, mode)
                            .is_some(),
                )
            })?;
        if autostart {
            return Ok(());
        }
        let not_started = work::is_not_started(workspace, &task);
        let item = if work::item(workspace, &task, since).is_some() {
            ItemState::Current
        } else if self.seen.contains(&task) && !not_started {
            ItemState::Earlier
        } else {
            ItemState::Never
        };
        check_start(
            action,
            StartTarget {
                item,
                done: work::is_done(workspace, &task),
                coordinator_watched,
                unstarted_repair: self.repairs.contains(&task) && not_started,
            },
        )
        .map_err(str::to_owned)
    }
}

pub(crate) fn check_spawn(
    handles: &Handles,
    claim: &StartClaim,
    task: &str,
    role: Role,
    rpc: &str,
) -> Result<(), String> {
    let Some(duty) = snapshot(handles, &claim.session_id) else {
        return Ok(());
    };
    let operator_named = handles
        .get(&claim.session_id)
        .and_then(|handle| handle.start_channel.as_ref())
        .and_then(|channel| channel.lock().ok())
        .is_some_and(|channel| channel.operator_named(&claim.request_id));
    if operator_named {
        return duty.check_named(task);
    }
    duty.check_action(
        if role.is_side_session() {
            role.label()
        } else {
            "start"
        },
        task,
        Admission::Spawn(rpc),
    )
}
