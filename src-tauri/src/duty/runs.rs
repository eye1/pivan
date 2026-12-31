use super::{cutoff, trigger, work, Trigger};
use crate::app_operations::{self, Operation};
use pivan_domain::duty::runs::{
    known_runs, new_runs, owner_order, run_items, FailedRun, RunFacts, RunItem, RunKey, RunWork,
};
use pivan_domain::remote_ci::RemoteCiMonitorSnapshot;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::{LazyLock, Mutex, MutexGuard},
};

#[derive(Default)]
struct ObservedRuns {
    latest: Vec<FailedRun>,
    pending: BTreeSet<RunKey>,
}

static OBSERVED: LazyLock<Mutex<BTreeMap<String, ObservedRuns>>> = LazyLock::new(Default::default);

fn memory() -> MutexGuard<'static, BTreeMap<String, ObservedRuns>> {
    OBSERVED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) fn observe(snapshot: &RemoteCiMonitorSnapshot) {
    if let Some(next) = observation_trigger(&snapshot.workspace_root, &snapshot.raw) {
        trigger(next);
    }
}

pub(crate) fn observation_trigger(workspace: &str, raw: &Value) -> Option<Trigger> {
    let mut memory = memory();
    let observed = memory.entry(workspace.to_owned()).or_default();
    let next = known_runs(&observed.latest, raw);
    let current: BTreeSet<_> = next.iter().map(FailedRun::key).collect();
    observed.pending.retain(|key| current.contains(key));
    observed.pending.extend(new_runs(&observed.latest, &next));
    observed.latest = next;
    (!observed.pending.is_empty()).then(|| Trigger::RunsFailed {
        workspace: workspace.to_owned(),
        runs: observed.pending.clone(),
    })
}

fn known(workspace: &str) -> Vec<FailedRun> {
    memory()
        .get(workspace)
        .map(|observed| observed.latest.clone())
        .unwrap_or_default()
}

fn facts(workspace: &str, epics: &[&str], runs: &[FailedRun]) -> Result<RunFacts, String> {
    let query = json!({
        "epics": epics,
        "runs": runs.iter().map(|run| json!({
            "repository": run.repository, "runId": run.run_id, "attempt": run.attempt,
        })).collect::<Vec<_>>(),
    });
    let payload = json!({"query": query.to_string()});
    let result = app_operations::call(Path::new(workspace), Operation::RemoteCiRunFacts(&payload))?;
    serde_json::from_value(result).map_err(|error| format!("Invalid run facts: {error}"))
}

fn read_work(workspace: &str, runs: &[FailedRun], since: i64) -> Result<RunWork, String> {
    let runs: Vec<_> = runs
        .iter()
        .filter(|run| run.failed_after(since))
        .cloned()
        .collect();
    if runs.is_empty() {
        return Ok(RunWork::default());
    }
    let epics = work::epics(Path::new(workspace));
    let order = owner_order(&epics);
    let facts = facts(workspace, &order, &runs)?;
    Ok(run_items(&order, &facts, &runs, since))
}

pub(crate) fn by_epic(workspace: &str, since: i64) -> BTreeMap<String, Vec<RunItem>> {
    match read_work(workspace, &known(workspace), since) {
        Ok(work) => {
            if let Some(error) = work.error {
                eprintln!("[duty] {error}");
            }
            work.items
        }
        Err(error) => {
            eprintln!("[duty] {error}");
            BTreeMap::new()
        }
    }
}

pub(crate) fn items(workspace: &str, epic: &str) -> (Vec<RunItem>, Option<String>) {
    match read_work(workspace, &known(workspace), cutoff(workspace)) {
        Ok(mut work) => (work.items.remove(epic).unwrap_or_default(), work.error),
        Err(error) => (Vec::new(), Some(error)),
    }
}

pub(crate) fn repairable(workspace: &str, epic: &str) -> (Vec<RunItem>, Option<String>) {
    match read_work(workspace, &known(workspace), cutoff(workspace)) {
        Ok(mut work) => {
            let mut runs = work.items.remove(epic).unwrap_or_default();
            runs.extend(work.declined.remove(epic).unwrap_or_default());
            (runs, work.error)
        }
        Err(error) => (Vec::new(), Some(error)),
    }
}

pub(crate) fn items_or_report(workspace: &str, epic: &str) -> Vec<RunItem> {
    let (items, error) = items(workspace, epic);
    if let Some(error) = error {
        eprintln!("[duty] {error}");
    }
    items
}

pub(crate) fn take_new_work(
    workspace: &str,
    keys: &BTreeSet<RunKey>,
) -> Result<BTreeMap<String, Vec<RunItem>>, String> {
    let runs = known(workspace);
    let RunWork {
        mut items,
        unowned,
        error,
        ..
    } = read_work(workspace, &runs, cutoff(workspace))?;
    if let Some(error) = error {
        eprintln!("[duty] {error}");
    }
    let mut memory = memory();
    let Some(observed) = memory.get_mut(workspace) else {
        return Ok(BTreeMap::new());
    };
    let claimed: BTreeSet<_> = runs
        .iter()
        .map(FailedRun::key)
        .filter(|key| keys.contains(key) && !unowned.contains(key) && observed.pending.remove(key))
        .collect();
    let current: BTreeSet<_> = observed.latest.iter().map(FailedRun::key).collect();
    items.retain(|_, items| {
        items.retain(|item| current.contains(&item.run.key()));
        items.iter().any(|item| claimed.contains(&item.run.key()))
    });
    Ok(items)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Decision {
    repository: String,
    run_id: u64,
    attempt: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    repair_task_path: Option<String>,
}

pub(crate) fn decisions(workspace: &str) -> Result<Vec<Decision>, String> {
    let runs = known(workspace);
    if runs.is_empty() {
        return Ok(Vec::new());
    }
    Ok(facts(workspace, &[], &runs)?
        .runs
        .into_iter()
        .filter_map(|fact| {
            let repair_task_path = fact.repair.and_then(|owner| owner.task_path);
            let reason = fact.declined;
            (repair_task_path.is_some() || reason.is_some()).then_some(Decision {
                reason,
                repair_task_path,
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
    });
    crate::git_ops::create_remote_ci_repair(root, &payload)
}

#[cfg(test)]
pub(crate) mod test_support;
