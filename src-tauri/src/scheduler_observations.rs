use pivan_domain::task_retention::RetentionFailure;
use serde::Serialize;
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageRootDiagnostic {
    pub root_id: String,
    pub cause: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resource_limit: Option<&'static str>,
}
#[derive(Clone, Debug, Serialize)]
pub(crate) struct StorageCapacityCount {
    pub used: usize,
    pub limit: usize,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageCapacity {
    pub folders: StorageCapacityCount,
    pub directories: StorageCapacityCount,
    pub shared_files: StorageCapacityCount,
    pub shared_entries: StorageCapacityCount,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageRefreshFacts {
    pub version: u8,
    pub mode: &'static str,
    pub discovered: usize,
    pub capacity: StorageCapacity,
    pub refreshed: usize,
    pub reused: usize,
    pub removed: usize,
    pub pending: usize,
    pub failed: usize,
    pub warned: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning_cause: Option<&'static str>,
    pub deferred: usize,
    pub diagnostics: Vec<StorageRootDiagnostic>,
    pub cache_state: &'static str,
    pub cache_write_error: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_error: Option<&'static str>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageAttempt {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) sampling: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) churn_observed: Option<bool>,
    pub(crate) stage: &'static str,
    pub(crate) cause: &'static str,
    pub(crate) steps: u64,
    pub(crate) covered_steps: u64,
    pub(crate) shared_inodes: usize,
    pub(crate) unresolved_shared: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) refresh: Option<StorageRefreshFacts>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum AttemptDetails {
    StorageUsage(Box<StorageAttempt>),
    RetentionFailure(RetentionFailure),
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Attempt {
    id: u64,
    started_at: i64,
    finished_at: Option<i64>,
    outcome: Option<&'static str>,
    #[serde(flatten)]
    details: Option<AttemptDetails>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Observation {
    job_id: String,
    workspace_root: Option<String>,
    instance: &'static str,
    generation: u64,
    active: bool,
    schedule: String,
    current: Option<Attempt>,
    latest: Option<Attempt>,
}
#[derive(Default)]
struct Registry {
    sequence: u64,
    cells: Vec<Observation>,
}
static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
fn registry() -> &'static Mutex<Registry> {
    REGISTRY.get_or_init(Mutex::default)
}
#[derive(Clone)]
pub(crate) struct Observer {
    generation: u64,
}
impl Registry {
    fn prune(&mut self) {
        let mut remove = self
            .cells
            .iter()
            .filter(|cell| !cell.active)
            .count()
            .saturating_sub(32);
        self.cells.retain(|cell| {
            if !cell.active && remove > 0 {
                remove -= 1;
                false
            } else {
                true
            }
        });
    }
    fn observe(
        &mut self,
        job: &str,
        root: Option<&str>,
        active: bool,
        schedule: String,
    ) -> Observer {
        let latest = self
            .cells
            .iter()
            .find(|cell| cell.job_id == job && cell.workspace_root.as_deref() == root)
            .and_then(|cell| cell.latest.clone());
        for cell in &mut self.cells {
            if cell.job_id == job {
                cell.active = false;
                cell.current = None;
            }
        }
        self.cells
            .retain(|cell| !(cell.job_id == job && cell.workspace_root.as_deref() == root));
        self.sequence += 1;
        self.cells.push(Observation {
            job_id: job.into(),
            workspace_root: root.map(str::to_owned),
            instance: "workspace",
            generation: self.sequence,
            active,
            schedule,
            current: None,
            latest,
        });
        self.prune();
        Observer {
            generation: self.sequence,
        }
    }
    fn begin(&mut self, generation: u64, now: i64) -> Option<u64> {
        let cell = self
            .cells
            .iter_mut()
            .find(|cell| cell.generation == generation && cell.active && cell.current.is_none())?;
        self.sequence += 1;
        cell.current = Some(Attempt {
            id: self.sequence,
            started_at: now,
            finished_at: None,
            outcome: None,
            details: None,
        });
        Some(self.sequence)
    }
    fn finish(
        &mut self,
        generation: u64,
        id: Option<u64>,
        outcome: &'static str,
        now: i64,
        details: Option<AttemptDetails>,
    ) {
        let Some(cell) = self
            .cells
            .iter_mut()
            .find(|cell| cell.generation == generation)
        else {
            return;
        };
        if id.is_none() || cell.current.as_ref().map(|run| run.id) != id {
            return;
        }
        let Some(mut run) = cell.current.take() else {
            return;
        };
        run.finished_at = Some(now);
        run.outcome = Some(outcome);
        run.details = details.filter(|detail| {
            matches!(
                (cell.job_id.as_str(), outcome, detail),
                ("storage-usage", _, AttemptDetails::StorageUsage(_))
                    | ("retention", "failure", AttemptDetails::RetentionFailure(_))
            )
        });
        cell.latest = Some(run);
    }
}
pub(crate) fn observe(
    job: &str,
    root: Option<&str>,
    active: bool,
    schedule: impl Into<String>,
) -> Observer {
    registry()
        .lock()
        .ok()
        .map(|mut state| state.observe(job, root, active, schedule.into()))
        .unwrap_or(Observer { generation: 0 })
}
pub(crate) fn inactive(job: &str) {
    if let Ok(mut state) = registry().lock() {
        for cell in &mut state.cells {
            if cell.job_id == job {
                cell.active = false;
                if let Some(mut run) = cell.current.take() {
                    run.finished_at = Some(chrono::Utc::now().timestamp_millis());
                    run.outcome = Some("cancelled");
                    cell.latest = Some(run);
                }
            }
        }
        state.prune();
    }
}
impl Observer {
    pub(crate) fn start(&self) -> Option<u64> {
        registry()
            .lock()
            .ok()?
            .begin(self.generation, chrono::Utc::now().timestamp_millis())
    }
    pub(crate) fn finish_storage(
        &self,
        id: Option<u64>,
        outcome: &'static str,
        detail: StorageAttempt,
    ) {
        self.finish_with_details(
            id,
            outcome,
            Some(AttemptDetails::StorageUsage(Box::new(detail))),
        );
    }
    pub(crate) fn finish_retention(
        &self,
        id: Option<u64>,
        outcome: &'static str,
        detail: Option<RetentionFailure>,
    ) {
        self.finish_with_details(id, outcome, detail.map(AttemptDetails::RetentionFailure));
    }
    pub(crate) fn finish(&self, id: Option<u64>, outcome: &'static str) {
        self.finish_with_details(id, outcome, None);
    }
    fn finish_with_details(
        &self,
        id: Option<u64>,
        outcome: &'static str,
        details: Option<AttemptDetails>,
    ) {
        if let Ok(mut state) = registry().lock() {
            state.finish(
                self.generation,
                id,
                outcome,
                chrono::Utc::now().timestamp_millis(),
                details,
            );
        }
    }
}
pub(crate) fn snapshot() -> Result<Vec<Observation>, String> {
    registry()
        .lock()
        .map(|state| state.cells.clone())
        .map_err(|_e| "Native scheduler collection unavailable".into())
}

#[cfg(test)]
mod tests;
