//! The failed protected runs the Remote CI monitor last saw, and what duty may do with them.
//! Facts come from a helper process, so never call these under the session registry lock.

use super::{enabled_epics, trigger, Trigger};
use crate::app_operations::{self, Operation};
use pivan_domain::duty::runs::{
    known_runs, new_runs, run_items, FailedRun, RunFacts, RunItem, RunKey,
};
use pivan_domain::remote_ci::RemoteCiMonitorSnapshot;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::{LazyLock, Mutex, MutexGuard},
};

static KNOWN: LazyLock<Mutex<BTreeMap<String, Vec<FailedRun>>>> = LazyLock::new(Default::default);

fn memory() -> MutexGuard<'static, BTreeMap<String, Vec<FailedRun>>> {
    KNOWN
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Remember one observation. Only a run attempt that was not known before is news.
pub(crate) fn observe(snapshot: &RemoteCiMonitorSnapshot) {
    let workspace = snapshot.workspace_root.clone();
    let new: BTreeSet<RunKey> = {
        let mut memory = memory();
        let previous = memory.remove(&workspace).unwrap_or_default();
        let next = known_runs(&previous, &snapshot.raw);
        let new = new_runs(&previous, &next);
        memory.insert(workspace.clone(), next);
        new
    };
    if !new.is_empty() {
        trigger(Trigger::RunsFailed {
            workspace,
            runs: new,
        });
    }
}

pub(crate) fn known(workspace: &str) -> Vec<FailedRun> {
    memory().get(workspace).cloned().unwrap_or_default()
}

pub(crate) fn facts<'a>(
    workspace: &str,
    epics: impl IntoIterator<Item = &'a String>,
    runs: &[FailedRun],
) -> Result<RunFacts, String> {
    let query = json!({
        "epics": epics.into_iter().collect::<Vec<_>>(),
        "runs": runs.iter().map(|run| json!({
            "repository": run.repository, "runId": run.run_id, "attempt": run.attempt,
        })).collect::<Vec<_>>(),
    });
    let payload = json!({"query": query.to_string()});
    let result = app_operations::call(Path::new(workspace), Operation::RemoteCiRunFacts(&payload))?;
    serde_json::from_value(result).map_err(|error| format!("Invalid run facts: {error}"))
}

/// The open run items of one epic.
pub(crate) fn items(workspace: &str, epic: &str) -> Result<Vec<RunItem>, String> {
    let on = enabled_epics(workspace);
    let runs = known(workspace);
    if !on.contains_key(epic) || runs.is_empty() {
        return Ok(Vec::new());
    }
    run_items(&on, &facts(workspace, on.keys(), &runs)?, &runs, epic)
}

pub(crate) fn items_or_report(workspace: &str, epic: &str) -> Vec<RunItem> {
    items(workspace, epic).unwrap_or_else(|error| {
        eprintln!("[duty] {error}");
        Vec::new()
    })
}

/// The epics on Duty that hold one of these run attempts as an open item.
pub(crate) fn holders(workspace: &str, keys: &BTreeSet<RunKey>) -> Result<Vec<String>, String> {
    let on = enabled_epics(workspace);
    if on.is_empty() {
        return Ok(Vec::new());
    }
    let runs = known(workspace);
    let facts = facts(workspace, on.keys(), &runs)?;
    let mut epics = Vec::new();
    for epic in on.keys() {
        let items = run_items(&on, &facts, &runs, epic)?;
        if items.iter().any(|item| keys.contains(&item.run.key())) {
            epics.push(epic.clone());
        }
    }
    Ok(epics)
}

/// The epics that take over an open run from `left`, whose Duty was just switched off.
pub(crate) fn heirs(workspace: &str, left: &str, since: i64) -> Result<Vec<String>, String> {
    let on = enabled_epics(workspace);
    let runs = known(workspace);
    if on.is_empty() || runs.is_empty() {
        return Ok(Vec::new());
    }
    let mut before = on.clone();
    before.insert(left.to_owned(), since);
    let facts = facts(workspace, before.keys(), &runs)?;
    let held: BTreeSet<_> = run_items(&before, &facts, &runs, left)?
        .iter()
        .map(|item| item.run.key())
        .collect();
    let mut heirs = Vec::new();
    for epic in on.keys() {
        let items = run_items(&on, &facts, &runs, epic)?;
        if items.iter().any(|item| held.contains(&item.run.key())) {
            heirs.push(epic.clone());
        }
    }
    Ok(heirs)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Decision {
    repository: String,
    run_id: u64,
    attempt: u64,
    reason: String,
}

/// The "no repair needed" reasons of the known runs, for the Remote CI report.
pub(crate) fn decisions(workspace: &str) -> Result<Vec<Decision>, String> {
    let runs = known(workspace);
    if runs.is_empty() {
        return Ok(Vec::new());
    }
    Ok(facts(workspace, [], &runs)?
        .runs
        .into_iter()
        .filter_map(|fact| {
            Some(Decision {
                reason: fact.declined?,
                repository: fact.repository,
                run_id: fact.run_id,
                attempt: fact.attempt,
            })
        })
        .collect())
}

pub(crate) fn decline(workspace: &str, run: &FailedRun, reason: &str) -> Result<Value, String> {
    let decision = json!({
        "repository": run.repository, "repositoryId": run.repository_id,
        "runId": run.run_id, "attempt": run.attempt, "reason": reason,
    });
    let payload = json!({"decision": decision.to_string()});
    app_operations::call(
        Path::new(workspace),
        Operation::DeclineRemoteCiRun(&payload),
    )
}

/// Create the run's one repair task in `epic` through the Repair path, without a worker.
pub(crate) fn repair(workspace: &str, epic: &str, run: &FailedRun) -> Result<Value, String> {
    let root = Path::new(workspace);
    let folder = crate::pi_session_grouping::epic_folder(root, epic)
        .ok_or_else(|| format!("No epic {epic} in this workspace"))?;
    let locator = json!({"runLocator": run.locator().to_string()});
    let inspection = app_operations::call(root, Operation::InspectRemoteCiRepair(&locator))?;
    let is_own = |entry: &Value, key: &str| {
        entry.get(key).and_then(Value::as_str).map(Path::new) == Some(folder.as_path())
    };
    let listed = |key: &str| {
        inspection
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
    };
    if !listed("epics").any(|entry| is_own(entry, "path")) {
        return Err(listed("destinationDiagnostics")
            .find(|entry| is_own(entry, "epicPath"))
            .and_then(|entry| entry.get("message").and_then(Value::as_str))
            .map_or_else(
                || format!("Repair cannot use {epic} for this run"),
                str::to_owned,
            ));
    }
    let payload = json!({
        "epicPath": folder,
        "selection": inspection.get("selection"),
        "action": "create-only",
    });
    crate::git_ops::create_remote_ci_repair(root, &payload)
}

#[cfg(test)]
pub(crate) mod test_support;
