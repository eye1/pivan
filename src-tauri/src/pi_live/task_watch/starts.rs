use super::{close, duty, facts, store, task_reference, PiRpcSessionHandle};
use crate::duty::work;
use pivan_domain::{
    duty::{autostart_packet, start_held},
    pi_live::task_watch::{Publication, Role, Watches},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeSet, HashMap},
    path::Path,
};

type Handles = HashMap<String, PiRpcSessionHandle>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Candidate {
    pub(super) task: String,
    path: std::path::PathBuf,
    planner_session_path: String,
}

#[derive(Clone, Copy)]
pub(super) enum Admission<'a> {
    List,
    Root,
    Member,
    Spawn(&'a str),
}

#[derive(Clone)]
pub(super) struct Live {
    coordinators: BTreeSet<String>,
    busy_planners: BTreeSet<String>,
}

impl Live {
    pub(super) fn observe(handles: &Handles, workspace: &str) -> Self {
        let busy_planners = handles
            .values()
            .filter(|handle| handle.watch_role() == Role::Planning)
            .filter_map(|handle| handle.task_watch.binding().map(|binding| (handle, binding)))
            .filter(|(handle, binding)| {
                binding.workspace == workspace && close::check_idle(handle).is_err()
            })
            .map(|(_, binding)| binding.transcript.clone())
            .collect();
        Self {
            coordinators: duty::coordinators(handles, workspace),
            busy_planners,
        }
    }

    pub(super) fn watched(&self, watches: &Watches, task: &str) -> bool {
        watches
            .subscribers(task)
            .any(|subscriber| self.coordinators.contains(subscriber))
    }

    pub(super) fn planner_busy(&self, publication: &Publication) -> bool {
        self.busy_planners.contains(&publication.creator)
    }
}

fn untouched(metadata: &Value, mode: Admission<'_>) -> bool {
    if metadata.get("schemaVersion").and_then(Value::as_u64) != Some(1)
        || metadata
            .get("implementationStartedAt")
            .is_some_and(|at| !at.is_null())
        || metadata
            .get("historicalExecutionEvidence")
            .is_some_and(|history| !history.as_array().is_some_and(Vec::is_empty))
        || ["/scheduler/stopRequested", "/scheduler/pauseRequested"]
            .into_iter()
            .any(|key| metadata.pointer(key).and_then(Value::as_bool) == Some(true))
    {
        return false;
    }
    if let Admission::Spawn(rpc) = mode {
        return metadata
            .pointer("/scheduler/runState")
            .and_then(Value::as_str)
            == Some("preflight")
            && metadata
                .pointer("/scheduler/piSession")
                .and_then(Value::as_str)
                == Some(rpc)
            && metadata
                .pointer("/scheduler/attempt")
                .and_then(Value::as_u64)
                == Some(1);
    }
    [
        "/scheduler/runId",
        "/scheduler/attempt",
        "/scheduler/piSession",
        "/scheduler/piSessionPath",
        "/scheduler/started",
    ]
    .into_iter()
    .all(|key| metadata.pointer(key).is_none_or(Value::is_null))
        && matches!(
            metadata
                .pointer("/scheduler/runState")
                .and_then(Value::as_str),
            None | Some("idle")
        )
}

pub(super) fn eligible(
    workspace: &Path,
    watches: &Watches,
    live: &Live,
    task: &str,
    since: i64,
    mode: Admission<'_>,
) -> Option<Candidate> {
    let publication = watches.publication(task)?;
    if publication.opted_in_at? <= since
        || live.watched(watches, task)
        || live.planner_busy(publication)
    {
        return None;
    }
    task_reference(workspace, task, true).ok()?;
    let path = workspace.join(task);
    if crate::task_successor::directory_identity(&path).ok()? != publication.identity
        || !std::fs::symlink_metadata(path.join(".lock"))
            .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    {
        return None;
    }
    let checklist = work::read_optional(&path.join("checklist.md")).ok()??;
    if !autostart_packet(&checklist, matches!(mode, Admission::Member))
        || !untouched(&facts::read_kanban(&path)?, mode)
    {
        return None;
    }
    if matches!(mode, Admission::List)
        && start_held(
            &work::read_optional(&path.join("trace.md"))
                .ok()?
                .unwrap_or_default(),
        )
    {
        return None;
    }
    Some(Candidate {
        task: task.into(),
        path,
        planner_session_path: publication.creator.clone(),
    })
}

pub(super) fn candidates(
    handles: &Handles,
    path: &Path,
    workspace: &str,
    epic: &str,
    since: i64,
) -> Vec<Candidate> {
    listed(
        &Live::observe(handles, workspace),
        path,
        workspace,
        epic,
        since,
    )
}

pub(super) fn planned(
    handles: &Handles,
    path: &Path,
    workspace: &str,
    epic: &str,
    since: i64,
    creator: &str,
) -> Vec<String> {
    let mut live = Live::observe(handles, workspace);
    live.busy_planners.remove(creator);
    listed(&live, path, workspace, epic, since)
        .into_iter()
        .filter(|candidate| candidate.planner_session_path == creator)
        .map(|candidate| candidate.task)
        .collect()
}

fn listed(live: &Live, path: &Path, workspace: &str, epic: &str, since: i64) -> Vec<Candidate> {
    store::read(path, workspace, |watches| {
        watches
            .autostarts()
            .filter(|(task, _)| work::epic_of(task) == Some(epic))
            .filter_map(|(task, _)| {
                eligible(
                    Path::new(workspace),
                    watches,
                    live,
                    task,
                    since,
                    Admission::List,
                )
            })
            .collect()
    })
    .unwrap_or_else(|error| {
        eprintln!("[duty] {error}; cannot list tasks to start");
        Vec::new()
    })
}
