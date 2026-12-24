use super::super::accounting::{
    aggregate_allocations, committed_limit, MAX_DIRECTORY_IDS, MAX_IDENTITIES, MAX_MEMBERSHIPS,
    MAX_ROOTS,
};
use super::super::{
    policy, shallow, ByCategory, Category, Cycle, Node, Provenance, Record, RefreshFacts,
    RootFailure, RootSession, Sample, ScanCategory,
};
use super::CycleVars;
use crate::scheduler_observations::{StorageCapacity, StorageCapacityCount};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

struct CategoryStats {
    unknown: usize,
    historical: usize,
    oldest: Option<i64>,
    newest: Option<i64>,
    native_due: Option<Instant>,
    due_at: Option<i64>,
    clock_uncertain: bool,
    due: usize,
    errors: HashSet<&'static str>,
    reused_roots: usize,
}

impl RootSession {
    fn storage_capacity(&self) -> StorageCapacity {
        let (shared_files, shared_entries) = self.shared_recognition.borrow().committed_counts();
        let count = |used, limit| StorageCapacityCount { used, limit };
        StorageCapacity {
            folders: count(self.records.len(), MAX_ROOTS),
            directories: count(
                self.directory_index.borrow().committed_count(),
                MAX_DIRECTORY_IDS,
            ),
            shared_files: count(shared_files, MAX_IDENTITIES),
            shared_entries: count(shared_entries, MAX_MEMBERSHIPS),
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "cycle result needs all scan phase outputs and budget"
    )]
    pub(super) fn build_cycle_result(
        &self,
        vars: &CycleVars,
        rows: ByCategory<Category>,
        shared: usize,
        uncertain: usize,
        churn: bool,
        pending: usize,
        reused: usize,
        was_cancelled: bool,
        started: Instant,
        duration: Duration,
        max: usize,
        bootstrap: bool,
    ) -> Cycle {
        let complete = rows.iter().all(|r| r.status == "complete");
        let errors = self
            .records
            .iter()
            .filter_map(|(key, r)| r.error.map(|error| (key, r, error)));
        let warnings = errors.clone().filter(|(_, _, error)| error.warns());
        let warned = warnings.clone().count();
        let warning_cause = warnings
            .clone()
            .map(|(_, _, error)| error.reason())
            .find(|cause| committed_limit(cause))
            .or_else(|| {
                let mut causes = warnings.clone().map(|(_, _, error)| error.reason());
                let common = causes.next()?;
                causes.all(|cause| cause == common).then_some(common)
            });
        Cycle {
            rows,
            stage: if complete { "complete" } else { "collecting" },
            cause: if vars.failure || was_cancelled {
                vars.cause
            } else if !complete && vars.steps >= max {
                "entry-budget"
            } else if !complete && started.elapsed() >= duration {
                "time-budget"
            } else if pending > 0 || !complete {
                "coverage-pending"
            } else if vars.refreshed > 0 || vars.removed > 0 {
                "complete"
            } else {
                "no-work"
            },
            steps: vars.steps as u64,
            covered_steps: self
                .cursors
                .iter()
                .map(|w| w.walker.sweep_steps)
                .max()
                .unwrap_or(0),
            shared_inodes: shared,
            unresolved_shared: uncertain,
            outcome: if was_cancelled {
                "cancelled"
            } else if vars.failure {
                "failure"
            } else if complete && pending == 0 {
                "success"
            } else {
                "incomplete"
            },
            churn_observed: churn,
            refresh: Some(RefreshFacts {
                version: 1,
                mode: if bootstrap {
                    "bootstrap"
                } else {
                    "maintenance"
                },
                discovered: self.records.len(),
                capacity: self.storage_capacity(),
                refreshed: vars.refreshed,
                reused,
                removed: vars.removed,
                pending,
                failed: errors.clone().count(),
                warned,
                warning_cause,
                deferred: vars.hint_deferred,
                diagnostics: warnings
                    .chain(errors.filter(|(_, _, error)| !error.warns()))
                    .map(
                        |(key, r, error)| crate::scheduler_observations::StorageRootDiagnostic {
                            root_id: key.chars().take(20).collect(),
                            cause: error.reason(),
                            stage: r.failure_stage,
                            resource_limit: r.resource_limit,
                        },
                    )
                    .chain(self.category_errors.entries().filter_map(|(i, error)| {
                        error.map(
                            |cause| crate::scheduler_observations::StorageRootDiagnostic {
                                root_id: format!("catalog-{}", u8::from(i)),
                                cause,
                                stage: Some("catalog"),
                                resource_limit: None,
                            },
                        )
                    }))
                    .take(8)
                    .collect(),
                cache_state: self.cache_status,
                cache_write_error: self.cache.as_ref().is_some_and(|c| c.write_error),
                cache_error: self.cache.as_ref().and_then(|c| c.last_error),
            }),
        }
    }

    pub(super) fn compute_cycle_aggregates(
        &self,
        vars: &mut CycleVars,
        observed_now: i64,
    ) -> (
        BTreeMap<String, Sample>,
        ByCategory<Category>,
        usize,
        usize,
        bool,
    ) {
        let mut partial: BTreeMap<_, _> = self
            .cursors
            .iter()
            .filter(|w| self.records.get(&w.key).is_some_and(|r| r.sample.is_none()))
            .map(|w| {
                (
                    w.key.clone(),
                    Sample {
                        sequence: self.ordinal.saturating_add(1),
                        clock_changed: w.clock_changed || observed_now < w.last_wall,
                        ..w.sample(observed_now, w.walker.flags.churn_observed)
                    },
                )
            })
            .collect();
        let unresolved_categories = ByCategory::from_fn(|i| {
            self.records.values().any(|r| {
                r.desc.category < i && (r.sample.is_none() || !r.admitted || r.error.is_some())
            })
        });
        let sum = |partial: &BTreeMap<String, Sample>| {
            aggregate_allocations(
                self.records.iter().filter_map(|(k, r)| {
                    r.sample
                        .as_ref()
                        .or_else(|| partial.get(k))
                        .map(|s| (k.as_str(), s))
                }),
                |_| Ok(()),
            )
        };
        let mut totals = sum(&partial);
        if !partial.is_empty() && totals.as_ref().is_err_and(|e| committed_limit(e)) {
            partial.clear();
            totals = sum(&partial);
        }
        let mut shared = 0;
        let mut uncertain = 0;
        let mut churn = vars.cycle_churn;
        let mut rows = ByCategory::from_fn(|_| Category::empty());
        match totals {
            Ok(t) => {
                shared = t.shared;
                uncertain = t.uncertain;
                churn |= t.churn && vars.refreshed > 0;
                for ((i, row), bytes) in rows.entries_mut().zip(t.bytes) {
                    row.allocated_bytes = Some(if unresolved_categories[i] {
                        uncertain = (uncertain + t.shared_counts[i]).min(shared);
                        bytes - t.shared_bytes[i]
                    } else {
                        bytes
                    });
                }
            }
            Err(e) => {
                vars.failure = true;
                vars.cause = e;
                for row in rows.iter_mut() {
                    row.allocated_bytes = None;
                }
            }
        }
        (partial, rows, shared, uncertain, churn)
    }

    pub(super) fn waiting_folders(&self, now: i64, mono: Instant) -> usize {
        self.records
            .iter()
            .filter(|(key, r)| {
                !r.desc.container
                    && r.error.is_none()
                    && (r.due(now, mono) || self.cursors.iter().any(|w| &w.key == *key))
            })
            .count()
    }

    pub(super) fn handle_post_scan_state(
        &mut self,
        vars: &mut CycleVars,
        uncertain: usize,
        cancelled: &AtomicBool,
        monotonic: &impl Fn() -> Instant,
    ) -> bool {
        let was_cancelled = cancelled.load(Ordering::Acquire);
        if was_cancelled {
            self.cursors.clear();
            self.shallow = shallow::Observer::default();
            self.catalog = None;
            vars.cause = "cancelled";
        }
        if uncertain > 0 {
            let mut identities: HashMap<(u64, u64), Node> = HashMap::new();
            let mut changed = HashSet::new();
            for r in self.records.values() {
                if let Some(s) = &r.sample {
                    for m in &s.shared {
                        if m.uncertain {
                            changed.insert(m.node.identity());
                        }
                        if identities
                            .insert(m.node.identity(), m.node)
                            .is_some_and(|old| old != m.node)
                        {
                            changed.insert(m.node.identity());
                        }
                    }
                }
            }
            for r in self.records.values_mut() {
                if r.sample.as_ref().is_some_and(|s| {
                    s.shared
                        .iter()
                        .any(|m| changed.contains(&m.node.identity()))
                }) {
                    r.policy.dirty = true;
                }
            }
            self.checkpoint_dirty = true;
        }
        if let Some(cache) = &mut self.cache {
            if self.checkpoint_dirty {
                cache.changed();
                self.checkpoint_dirty = false;
            }
            if !was_cancelled {
                cache.checkpoint(&self.records, cancelled, monotonic()).ok();
            }
            self.cache_status = cache.state;
        }
        was_cancelled
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "cycle row population distributes per-category outputs"
    )]
    pub(super) fn populate_cycle_rows(
        &self,
        rows: &mut ByCategory<Category>,
        partial: &BTreeMap<String, Sample>,
        vars: &CycleVars,
        observed_now: i64,
        observed_mono: Instant,
        uncertain: usize,
        unsafe_scope: bool,
    ) {
        for (category, row) in rows.entries_mut() {
            self.populate_category_row(
                row,
                category,
                partial,
                vars,
                observed_now,
                observed_mono,
                uncertain,
                unsafe_scope,
            );
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "per-category row population needs: row, stats, budget, timing, flags"
    )]
    fn populate_category_row(
        &self,
        row: &mut Category,
        category: ScanCategory,
        partial: &BTreeMap<String, Sample>,
        vars: &CycleVars,
        observed_now: i64,
        observed_mono: Instant,
        uncertain: usize,
        unsafe_scope: bool,
    ) {
        let relevant: Vec<_> = self
            .records
            .values()
            .filter(|r| {
                r.desc.category == category
                    || (category == ScanCategory::DisposableScratch
                        && r.desc.category == ScanCategory::OtherScratch)
            })
            .collect();
        let category_error = self.category_errors[category.unit_owner()];
        let stats = self.compute_category_stats(
            &relevant,
            partial,
            &vars.refreshed_keys,
            category_error,
            observed_now,
            observed_mono,
        );
        let CategoryStats {
            unknown,
            historical,
            oldest,
            newest,
            native_due,
            due_at,
            clock_uncertain,
            due,
            errors,
            reused_roots,
        } = stats;
        row.observed_at = oldest.or(if relevant.is_empty() {
            self.empty_checked[category]
        } else {
            None
        });
        row.provenance = Some(Provenance {
            version: 1,
            oldest_at: row.observed_at,
            newest_at: newest.or(row.observed_at),
            due_at,
            roots: relevant.len(),
            unknown_roots: unknown,
            reused_roots,
            historical_roots: historical,
            native_due,
            clock_uncertain,
        });
        row.stale = due > 0 || historical > 0 || !errors.is_empty() || unsafe_scope;
        row.retained = due > 0 && relevant.iter().any(|r| r.sample.is_some());
        if unknown > 0
            || historical > 0
            || !self.initialized
            || !errors.is_empty()
            || self.catalog.is_some()
            || uncertain > 0
            || unsafe_scope
            || due > 0
        {
            row.status = "partial";
            row.reasons.push(if historical > 0 {
                "cache-verification-pending"
            } else {
                "coverage-pending"
            });
        }
        for error in errors {
            if row.reasons.len() < 8 {
                row.reasons.push(error);
            }
        }
        if uncertain > 0 {
            row.reasons.push("shared-links-uncertain");
        }
        if oldest.is_none() && !relevant.is_empty() || (!self.initialized && oldest.is_none()) {
            row.allocated_bytes = None;
        }
        if clock_uncertain {
            row.reasons.push("measurement-clock-changed");
        }
        row.reasons.truncate(8);
        row.issues = u32::try_from(row.reasons.len()).unwrap_or(u32::MAX);
    }

    fn compute_category_stats(
        &self,
        relevant: &[&Record],
        partial: &BTreeMap<String, Sample>,
        refreshed_keys: &HashSet<String>,
        category_error: Option<&'static str>,
        observed_now: i64,
        observed_mono: Instant,
    ) -> CategoryStats {
        let unknown = relevant.iter().filter(|r| r.sample.is_none()).count();
        let historical = relevant.iter().filter(|r| !r.admitted).count();
        let oldest = relevant
            .iter()
            .filter_map(|r| {
                r.sample
                    .as_ref()
                    .or_else(|| partial.get(&r.desc.key()))
                    .map(|s| s.start)
            })
            .min();
        let newest = relevant
            .iter()
            .filter_map(|r| {
                r.sample
                    .as_ref()
                    .or_else(|| partial.get(&r.desc.key()))
                    .map(|s| s.end)
            })
            .max();
        let native_due = relevant
            .iter()
            .filter(|r| !r.desc.container)
            .filter_map(|r| r.deadline(observed_mono))
            .min();
        let due_at = native_due.map(|at| {
            observed_now.saturating_add(policy::ms(at.saturating_duration_since(observed_mono)))
        });
        let clock_uncertain = relevant
            .iter()
            .filter_map(|r| r.sample.as_ref().or_else(|| partial.get(&r.desc.key())))
            .any(|s| s.clock_changed);
        let due = relevant
            .iter()
            .filter(|r| {
                !r.desc.container
                    && (r.error.is_some()
                        || r.due(observed_now, observed_mono)
                        || self.cursors.iter().any(|w| w.key == r.desc.key()))
            })
            .count();
        let mut errors = relevant
            .iter()
            .filter_map(|r| r.error.map(RootFailure::reason))
            .collect::<HashSet<_>>();
        if let Some(error) = category_error {
            errors.insert(error);
        }
        let reused_roots = relevant
            .iter()
            .filter(|r| {
                !r.desc.container && r.sample.is_some() && !refreshed_keys.contains(&r.desc.key())
            })
            .count();
        CategoryStats {
            unknown,
            historical,
            oldest,
            newest,
            native_due,
            due_at,
            clock_uncertain,
            due,
            errors,
            reused_roots,
        }
    }
}
