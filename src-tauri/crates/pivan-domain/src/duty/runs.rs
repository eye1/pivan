//! Failed protected-branch runs as duty items: which runs are known, which epic is
//! responsible and which still wait for a decision.

use crate::remote_ci::{current_context_row, valid_branch_health};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[cfg(test)]
mod tests;

/// One failed run attempt: repository, run ID, attempt.
pub type RunKey = (String, u64, u64);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FailedRun {
    pub run_id: u64,
    pub attempt: u64,
    pub repository: String,
    pub repository_id: u64,
    pub branch: String,
    pub workflow_id: u64,
    pub workflow: String,
    pub workflow_path: String,
    pub event: String,
    pub revision: String,
    pub url: String,
    pub failed_at: String,
}

impl FailedRun {
    pub fn key(&self) -> RunKey {
        (self.repository.clone(), self.run_id, self.attempt)
    }

    fn failed_at_ms(&self) -> Option<i64> {
        chrono::DateTime::parse_from_rfc3339(&self.failed_at)
            .ok()
            .map(|at| at.timestamp_millis())
    }

    /// The exact selection the Repair path inspects.
    pub fn locator(&self) -> Value {
        serde_json::json!({
            "scope": "protected-run-v2",
            "repository": self.repository,
            "repositoryId": self.repository_id,
            "runId": self.run_id,
            "attempt": self.attempt,
            "headSha": self.revision,
            "branch": self.branch,
            "event": self.event,
            "workflowId": self.workflow_id,
            "workflowPath": self.workflow_path,
            "workflowName": self.workflow,
        })
    }
}

fn field<'a>(value: &'a Value, pointer: &str) -> &'a Value {
    value.pointer(pointer).unwrap_or(&Value::Null)
}

fn failed_run(
    repository: &str,
    repository_id: u64,
    row: &Value,
    outcome: &Value,
) -> Option<FailedRun> {
    let text = |value: &Value, pointer: &str| {
        field(value, pointer)
            .as_str()
            .filter(|text| !text.is_empty())
            .map(str::to_owned)
    };
    Some(FailedRun {
        run_id: field(outcome, "/runId").as_u64()?,
        attempt: field(outcome, "/attempt").as_u64()?,
        repository: repository.into(),
        repository_id,
        branch: text(row, "/context/ref")?,
        workflow_id: field(row, "/context/workflowId").as_u64()?,
        workflow: text(outcome, "/name")?,
        workflow_path: text(outcome, "/path")?,
        event: text(row, "/context/event")?,
        revision: text(outcome, "/revision")?,
        url: text(outcome, "/url")?,
        failed_at: text(outcome, "/updatedAt")?,
    })
}

fn filled(value: &Value) -> bool {
    value.as_str().is_some_and(|text| !text.is_empty())
}

/// The failed runs known after one observation. A newer run of a workflow and branch
/// replaces the older one; a refused or missing read keeps what was known.
pub fn known_runs(previous: &[FailedRun], raw: &Value) -> Vec<FailedRun> {
    let repositories = match field(raw, "/repositories").as_array() {
        Some(repositories) if valid_branch_health(raw) => repositories,
        _ => return previous.to_vec(),
    };
    let mut runs = Vec::new();
    let mut observed = BTreeSet::new();
    for repo in repositories {
        let Some(name) = field(repo, "/repository").as_str() else {
            continue;
        };
        observed.insert(name);
        let eligibility = field(repo, "/eligibility/state").as_str();
        if eligibility == Some("inactive") {
            continue;
        }
        let uncertain = eligibility != Some("active")
            || filled(field(repo, "/error"))
            || filled(field(repo, "/eventError"))
            || filled(field(raw, "/error"));
        let (Some(branches), Some(contexts)) = (
            field(repo, "/branches").as_object(),
            field(repo, "/contexts").as_object(),
        ) else {
            continue;
        };
        let mut read = BTreeSet::new();
        for row in contexts
            .values()
            .filter(|row| current_context_row(row, branches))
        {
            read.insert((
                field(row, "/context/ref").as_str().unwrap_or_default(),
                field(row, "/context/workflowId")
                    .as_u64()
                    .unwrap_or_default(),
            ));
            let Some(repository_id) = field(repo, "/providerId").as_u64() else {
                continue;
            };
            runs.extend(
                field(row, "/failures")
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter(|(scope, _)| scope.starts_with("workflow:"))
                    .filter_map(|(_, outcome)| failed_run(name, repository_id, row, outcome)),
            );
        }
        if uncertain {
            runs.extend(
                previous
                    .iter()
                    .filter(|run| {
                        run.repository == name
                            && !read.contains(&(run.branch.as_str(), run.workflow_id))
                    })
                    .cloned(),
            );
        }
    }
    if field(raw, "/selectionIncomplete").as_bool() == Some(true) {
        runs.extend(
            previous
                .iter()
                .filter(|run| !observed.contains(run.repository.as_str()))
                .cloned(),
        );
    }
    runs
}

/// The run attempts of `next` that were not known before; only these are news.
pub fn new_runs(previous: &[FailedRun], next: &[FailedRun]) -> BTreeSet<RunKey> {
    let seen: BTreeSet<_> = previous.iter().map(FailedRun::key).collect();
    next.iter()
        .map(FailedRun::key)
        .filter(|key| !seen.contains(key))
        .collect()
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct EpicRepositories {
    #[serde(default)]
    pub repositories: Vec<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairOwner {
    pub task_path: Option<String>,
    /// Created without a start and not started since.
    pub open: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunFact {
    pub repository: String,
    pub run_id: u64,
    pub attempt: u64,
    pub repair: Option<RepairOwner>,
    pub declined: Option<String>,
}

/// What catalogs and repair records say about the known runs.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct RunFacts {
    pub epics: BTreeMap<String, EpicRepositories>,
    pub runs: Vec<RunFact>,
}

impl RunFacts {
    fn about(&self, run: &FailedRun) -> Option<&RunFact> {
        self.runs.iter().find(|fact| {
            fact.run_id == run.run_id
                && fact.attempt == run.attempt
                && fact.repository == run.repository
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunItem {
    #[serde(flatten)]
    pub run: FailedRun,
    /// The repair task that was created and not started.
    pub task: Option<String>,
}

/// Of the epics with Duty on that list the repository, the one on longest.
pub fn responsible<'a>(
    on: &'a BTreeMap<String, i64>,
    facts: &RunFacts,
    repository: &str,
) -> Option<&'a str> {
    on.iter()
        .filter(|(epic, _)| {
            facts.epics.get(*epic).is_some_and(|listed| {
                listed
                    .repositories
                    .iter()
                    .any(|name| name.eq_ignore_ascii_case(repository))
            })
        })
        .min_by_key(|(epic, since)| (**since, *epic))
        .map(|(epic, _)| epic.as_str())
}

/// The open run items of `epic`. An unreadable catalog of any epic on Duty yields none:
/// none is safer than two responsible epics.
pub fn run_items(
    on: &BTreeMap<String, i64>,
    facts: &RunFacts,
    runs: &[FailedRun],
    epic: &str,
) -> Result<Vec<RunItem>, String> {
    for name in on.keys() {
        match facts.epics.get(name) {
            Some(EpicRepositories { error: None, .. }) => {}
            listed => {
                let reason = listed.and_then(|listed| listed.error.as_deref());
                return Err(format!(
                    "Cannot read the repository catalog of {name}: {}. No failed run is a duty item until it can be read",
                    reason.unwrap_or("no result")
                ));
            }
        }
    }
    let Some(since) = on.get(epic) else {
        return Ok(Vec::new());
    };
    let mut items: Vec<_> = runs
        .iter()
        .filter(|run| responsible(on, facts, &run.repository) == Some(epic))
        .filter(|run| run.failed_at_ms().is_some_and(|at| at > *since))
        .filter_map(|run| {
            let fact = facts.about(run)?;
            if fact.declined.is_some() || fact.repair.as_ref().is_some_and(|repair| !repair.open) {
                return None;
            }
            Some(RunItem {
                run: run.clone(),
                task: fact
                    .repair
                    .as_ref()
                    .and_then(|repair| repair.task_path.clone()),
            })
        })
        .collect();
    items.sort_by(|a, b| (&a.run.failed_at, a.run.run_id).cmp(&(&b.run.failed_at, b.run.run_id)));
    Ok(items)
}
