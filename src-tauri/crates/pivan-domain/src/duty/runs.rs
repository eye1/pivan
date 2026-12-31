use crate::remote_ci::{current_context_row, valid_branch_health};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[cfg(test)]
mod tests;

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

    pub fn failed_after(&self, since_ms: i64) -> bool {
        chrono::DateTime::parse_from_rfc3339(&self.failed_at)
            .is_ok_and(|at| at.timestamp_millis() > since_ms)
    }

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
    pub task: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EpicStanding {
    pub id: String,
    pub finished: bool,
    pub tasks: usize,
}

pub fn owner_order(epics: &[EpicStanding]) -> Vec<&str> {
    let mut open: Vec<_> = epics.iter().filter(|epic| !epic.finished).collect();
    open.sort_by(|a, b| b.tasks.cmp(&a.tasks).then_with(|| a.id.cmp(&b.id)));
    open.into_iter().map(|epic| epic.id.as_str()).collect()
}

fn owner<'a>(
    order: &[&'a str],
    facts: &RunFacts,
    repository: &str,
) -> Result<Option<&'a str>, String> {
    for epic in order {
        match facts.epics.get(*epic) {
            Some(listed) if listed.error.is_none() => {
                if listed
                    .repositories
                    .iter()
                    .any(|name| name.eq_ignore_ascii_case(repository))
                {
                    return Ok(Some(epic));
                }
            }
            listed => {
                let reason = listed.and_then(|listed| listed.error.as_deref());
                return Err(format!(
                    "Cannot read the repository catalog of {epic}: {}. A failed run it could own is no duty item until it can be read",
                    reason.unwrap_or("no result")
                ));
            }
        }
    }
    Ok(None)
}

#[derive(Debug, Default)]
pub struct RunWork {
    pub items: BTreeMap<String, Vec<RunItem>>,
    pub declined: BTreeMap<String, Vec<RunItem>>,
    pub unowned: BTreeSet<RunKey>,
    pub error: Option<String>,
}

pub fn run_items(order: &[&str], facts: &RunFacts, runs: &[FailedRun], since_ms: i64) -> RunWork {
    let mut runs: Vec<_> = runs
        .iter()
        .filter(|run| run.failed_after(since_ms))
        .collect();
    runs.sort_by(|a, b| (&a.failed_at, a.run_id).cmp(&(&b.failed_at, b.run_id)));
    let mut work = RunWork::default();
    for run in runs {
        let epic = match owner(order, facts, &run.repository) {
            Ok(Some(epic)) => epic,
            Ok(None) => continue,
            Err(error) => {
                work.unowned.insert(run.key());
                work.error = Some(error);
                continue;
            }
        };
        let Some(fact) = facts.about(run) else {
            continue;
        };
        if fact.repair.as_ref().is_some_and(|repair| !repair.open) {
            continue;
        }
        let runs = if fact.declined.is_some() {
            &mut work.declined
        } else {
            &mut work.items
        };
        runs.entry(epic.into()).or_default().push(RunItem {
            run: run.clone(),
            task: fact
                .repair
                .as_ref()
                .and_then(|repair| repair.task_path.clone()),
        });
    }
    work
}
