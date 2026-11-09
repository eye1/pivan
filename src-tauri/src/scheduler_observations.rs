//! Bounded process-memory execution facts. No IO, scheduling or authority on reads.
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
/// Versioned storage-only refresh facts; interpreted only for this attempt.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageRefreshFacts {
    pub version: u8,
    pub mode: &'static str,
    pub discovered: usize,
    pub refreshed: usize,
    pub reused: usize,
    pub removed: usize,
    pub pending: usize,
    pub deferred: usize,
    pub diagnostics: Vec<StorageRootDiagnostic>,
    pub cache_state: &'static str,
    pub cache_write_error: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_error: Option<&'static str>,
}
/// Bounded facts captured from this storage cycle, never a later Files snapshot.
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
pub(crate) struct Attempt {
    id: u64,
    started_at: i64,
    finished_at: Option<i64>,
    outcome: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    storage_usage: Option<StorageAttempt>,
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
        // Native jobs have one authoritative lifetime, unlike grouped frontend sessions.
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
            storage_usage: None,
        });
        Some(self.sequence)
    }
    fn finish(&mut self, generation: u64, id: Option<u64>, outcome: &'static str, now: i64) {
        self.finish_with_details(generation, id, outcome, now, None);
    }
    fn finish_with_details(
        &mut self,
        generation: u64,
        id: Option<u64>,
        outcome: &'static str,
        now: i64,
        storage: Option<StorageAttempt>,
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
        run.storage_usage = storage.filter(|_| cell.job_id == "storage-usage");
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
        if let Ok(mut state) = registry().lock() {
            state.finish_with_details(
                self.generation,
                id,
                outcome,
                chrono::Utc::now().timestamp_millis(),
                Some(detail),
            );
        }
    }
    pub(crate) fn finish(&self, id: Option<u64>, outcome: &'static str) {
        if let Ok(mut state) = registry().lock() {
            state.finish(
                self.generation,
                id,
                outcome,
                chrono::Utc::now().timestamp_millis(),
            );
        }
    }
}
pub(crate) fn snapshot() -> Result<Vec<Observation>, String> {
    registry()
        .lock()
        .map(|state| state.cells.clone())
        .map_err(|_| "Native scheduler collection unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn storage_detail_is_exact_attempt_bound_and_does_not_reclassify_other_jobs() {
        let mut state = Registry::default();
        let old = state.observe("storage-usage", Some("A"), true, "cadence".into());
        let first = state.begin(old.generation, 10);
        let detail = || {
            Some(StorageAttempt {
                sampling: Some("best-effort-v1"),
                churn_observed: Some(true),
                stage: "collecting",
                cause: "entry-budget",
                steps: 7,
                covered_steps: 21,
                shared_inodes: 2,
                unresolved_shared: 2,
                refresh: None,
            })
        };
        state.finish_with_details(old.generation, first, "incomplete", 20, detail());
        let next = state.observe("storage-usage", Some("A"), true, "cadence".into());
        let second = state.begin(next.generation, 30);
        state.finish_with_details(old.generation, first, "success", 40, detail());
        let cell = &state.cells[0];
        assert_eq!(cell.latest.as_ref().unwrap().outcome, Some("incomplete"));
        assert_eq!(
            cell.latest
                .as_ref()
                .unwrap()
                .storage_usage
                .as_ref()
                .unwrap()
                .covered_steps,
            21
        );
        assert_eq!(cell.current.as_ref().unwrap().id, second.unwrap());
        state.finish_with_details(
            next.generation,
            second,
            "failure",
            50,
            Some(StorageAttempt {
                sampling: None, // Historical strict-sweep detail remains readable.
                churn_observed: None,
                stage: "verifying",
                cause: "unsafe-or-unreadable",
                steps: 1,
                covered_steps: 1,
                shared_inodes: 0,
                unresolved_shared: 0,
                refresh: None,
            }),
        );
        assert_eq!(
            state.cells[0]
                .latest
                .as_ref()
                .unwrap()
                .storage_usage
                .as_ref()
                .unwrap()
                .cause,
            "unsafe-or-unreadable"
        );
        let other = state.observe("retention", Some("A"), true, "cadence".into());
        let attempt = state.begin(other.generation, 60);
        state.finish_with_details(other.generation, attempt, "failure", 70, detail());
        let cell = state
            .cells
            .iter()
            .find(|c| c.job_id == "retention")
            .unwrap();
        assert_eq!(cell.latest.as_ref().unwrap().outcome, Some("failure"));
        assert!(cell.latest.as_ref().unwrap().storage_usage.is_none());
    }
    #[test]
    fn reads_do_not_start_and_identity_not_clock_orders_completion() {
        let mut state = Registry::default();
        let observer = state.observe("job", Some("A"), true, "3 min".into());
        assert!(state.cells[0].current.is_none());
        let first = state.begin(observer.generation, 100).unwrap();
        state.finish(observer.generation, Some(first), "failure", 90);
        let next = state.begin(observer.generation, 80).unwrap();
        assert_eq!(
            state.cells[0].latest.as_ref().unwrap().outcome,
            Some("failure")
        );
        state.finish(observer.generation, Some(first), "success", 200);
        assert_eq!(state.cells[0].current.as_ref().unwrap().id, next);
        state.finish(observer.generation, Some(next), "success", 70);
        assert_eq!(state.cells[0].latest.as_ref().unwrap().id, next);
    }
    #[test]
    fn replacement_rejects_old_completion_retains_inactive_result_and_bounds_retired_roots() {
        let mut state = Registry::default();
        let old = state.observe("job", Some("A"), true, "schedule".into());
        let run = state.begin(old.generation, 0);
        let new = state.observe("job", Some("A"), true, "schedule".into());
        state.finish(old.generation, run, "success", 1);
        assert!(state.cells[0].latest.is_none());
        let run = state.begin(new.generation, 2);
        state.finish(new.generation, run, "failure", 3);
        state.observe("job", Some("A"), false, "schedule".into());
        assert_eq!(
            state.cells[0].latest.as_ref().unwrap().outcome,
            Some("failure")
        );
        for i in 0..100 {
            state.observe("job", Some(&i.to_string()), true, "schedule".into());
        }
        assert_eq!(state.cells.len(), 33);
        assert_eq!(state.cells.iter().filter(|cell| cell.active).count(), 1);
    }
}
