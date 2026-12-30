use super::{
    care,
    channel::on_task,
    close::Target,
    coordinator::StartWatch,
    store, task_reference, Binding, PiRpcSessionHandle, Role,
};
use pivan_domain::task::worker_transcript::is_earlier_worker_than;
use pivan_domain::task_authority::{CoordinatorGrant as Grant, StartRequest};
use std::{collections::HashMap, path::Path};

type Handles = HashMap<String, PiRpcSessionHandle>;

pub(super) struct Caller<'a> {
    pub(super) grant: Grant,
    handle: &'a PiRpcSessionHandle,
}

impl<'a> Caller<'a> {
    pub(super) fn of(handle: &'a PiRpcSessionHandle) -> Option<Self> {
        Some(Self {
            grant: handle.task_watch.assistant()?,
            handle,
        })
    }

    pub(super) fn sending(handle: Option<&'a PiRpcSessionHandle>) -> Result<Self, &'static str> {
        handle
            .and_then(Self::of)
            .ok_or("Only an epic assistant can message other sessions. No message was sent.")
    }

    fn check_task(binding: &Binding, task: &str) -> Result<(), String> {
        if !in_scope(binding, task)? {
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
        Ok(match (task, creator_request_id) {
            (Some(task), None) => {
                let task = task_reference(Path::new(&binding.workspace), task, true)?;
                Self::check_task(binding, &task)?;
                let sid = on_task(handles, binding, &task, role, None)?;
                (sid, "task", task)
            }
            (None, Some(request)) => (
                creator_target(handles, self.handle, binding, request, role)?,
                "creatorRequestId",
                request.to_owned(),
            ),
            _ => return Err("Supply exactly one task path or creator request ID".into()),
        })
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
                return Self::replaced_target(handles, binding, task, transcript.as_deref());
            }
        };
        match (task, creator_request_id, role) {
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
                Self::check_task(binding, &task)?;
                let sid = on_task(handles, binding, &task, role, history.as_deref()).map_err(
                    |reason| {
                        if reason.starts_with("No live session") {
                            "No live session for that task and role".into()
                        } else if reason.contains("before messaging") {
                            "More than one live session has that role".into()
                        } else {
                            reason
                        }
                    },
                )?;
                crate::task_start::check_worker_controls(task_path)?;
                Ok(sid)
            }
            (None, Some(request), None) => {
                creator_target(handles, self.handle, binding, request, None)
            }
            _ => Err("Supply a task and optional role, or a creator request ID".into()),
        }
    }

    fn replaced_target<'h>(
        handles: &'h Handles,
        binding: &Binding,
        task: &str,
        transcript: Option<&str>,
    ) -> Result<&'h str, String> {
        let workspace = Path::new(&binding.workspace);
        let task = task_reference(workspace, task, true)?;
        Self::check_task(binding, &task)?;
        let task_path = workspace.join(&task);
        let task_path = task_path.to_str().ok_or("Invalid target task path")?;
        crate::task_start::check_worker_controls(task_path)?;
        let no_follow_up = || "No live follow-up worker holds that task".to_owned();
        let Some((_, Some(recorded))) = crate::task_start::recorded_worker_link(task_path) else {
            return Err(no_follow_up());
        };
        let follow_up = on_task(handles, binding, &task, Some(Role::Implementation), None).map_err(
            |reason| {
                if reason.starts_with("No live session") {
                    no_follow_up()
                } else {
                    "More than one live implementation worker holds that task".into()
                }
            },
        )?;
        if handles[follow_up]
            .task_watch
            .binding()
            .map(|live| live.transcript.as_str())
            != Some(recorded.as_str())
        {
            return Err(no_follow_up());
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
