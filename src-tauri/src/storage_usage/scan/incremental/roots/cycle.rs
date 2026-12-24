mod report;

use super::super::{ByCategory, Category, Cycle, ScanBinding, ScanCategory, MAX_FRAMES, MAX_PATH};
use super::accounting::{Membership, MAX_DIRECTORY_IDS, MAX_IDENTITIES};
use super::catalog::Catalog;
use super::policy::Life;
use super::{
    cache, pin, policy, shallow, HashSet, Node, PhysicalIdentity, RootSession, Sample,
    BOOTSTRAP_STEPS, BOOTSTRAP_TIME, CATALOG_STEPS, MAINTENANCE_STEPS, MAINTENANCE_TIME,
    MAX_CURSORS, SLICE,
};
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
use std::path::{Component, Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

struct WalkerState {
    cause: &'static str,
    failure: bool,
    steps: usize,
    removed: usize,
    refreshed: usize,
    refreshed_keys: HashSet<String>,
    cycle_churn: bool,
    failed_keys: HashSet<String>,
}

impl WalkerState {
    fn new() -> Self {
        Self {
            cause: "no-work",
            failure: false,
            steps: 0,
            removed: 0,
            refreshed: 0,
            refreshed_keys: HashSet::new(),
            cycle_churn: false,
            failed_keys: HashSet::new(),
        }
    }
}

enum CursorAction {
    Continue,
    Proceed,
}

struct CycleVars {
    steps: usize,
    refreshed: usize,
    removed: usize,
    refreshed_keys: HashSet<String>,
    cycle_churn: bool,
    cause: &'static str,
    failure: bool,
    hint_deferred: usize,
}

impl CycleVars {
    fn new(unsafe_scope: bool) -> Self {
        Self {
            steps: 0,
            refreshed: 0,
            removed: 0,
            refreshed_keys: HashSet::new(),
            cycle_churn: false,
            cause: "no-work",
            failure: unsafe_scope,
            hint_deferred: 0,
        }
    }
}

impl RootSession {
    fn cancel_scan(&mut self, cancelled: &AtomicBool) -> Option<Cycle> {
        if cancelled.load(Ordering::Acquire) {
            self.cursors.clear();
            self.shallow = shallow::Observer::default();
            self.catalog = None;
            self.catalog_checked_at = None;
            self.catalog_due_mono = None;
            for r in self.records.values_mut() {
                r.admitted = false;
            }
            return Some(Cycle {
                rows: ByCategory::from_fn(|_| Category::unknown()),
                stage: "collecting",
                cause: "cancelled",
                steps: 0,
                covered_steps: 0,
                shared_inodes: 0,
                unresolved_shared: 0,
                outcome: "cancelled",
                churn_observed: false,
                refresh: None,
            });
        }
        None
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "session reset requires binding identity and cache state"
    )]
    fn reset_session_if_changed(
        &mut self,
        owned_binding: ScanBinding<PathBuf>,
        physical: Vec<Option<PhysicalIdentity>>,
        resolution_error: bool,
        cache_dir: Option<&Path>,
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        cancelled: &AtomicBool,
        now: i64,
        mono: Instant,
    ) {
        if self.binding.as_ref() != Some(&owned_binding)
            || (!resolution_error && self.physical_binding.as_ref() != Some(&physical))
        {
            *self = Self::default();
            self.binding = Some(owned_binding);
            self.physical_binding = Some(physical);
            self.cache_status = "memory-only";
            if let Some(path) = cache_dir {
                match cache::Cache::open(path, workspace, repositories, worktrees) {
                    Ok(mut cache) => {
                        if let Ok(records) = cache.load_cancelled(cancelled) {
                            self.records = records;
                            for r in self.records.values_mut() {
                                r.rebase(now, mono);
                            }
                            if self.rebuild_directory_index().is_err() {
                                self.records.clear();
                                self.directory_index = Rc::default();
                                self.shared_recognition = Rc::default();
                                cache.state = "rejected";
                            }
                        }
                        self.cache_status = cache.state;
                        self.cache = Some(cache);
                    }
                    Err(reason) => self.cache_status = reason,
                }
            }
        }
    }

    fn start_catalog_if_due(
        &mut self,
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        unsafe_scope: bool,
        now: i64,
        mono: Instant,
    ) {
        if self.catalog.is_none()
            && !unsafe_scope
            && self.catalog_checked_at.is_none_or(|at| {
                now < at
                    || now.saturating_sub(at) >= 300_000
                    || self.catalog_due_mono.is_some_and(|at| mono >= at)
            })
        {
            self.task_paths.clear();
            self.ambiguous_tasks.clear();
            for record in self.records.values_mut() {
                record.admitted = false;
            }
            self.catalog = Some(Catalog::new(
                workspace,
                repositories,
                worktrees,
                self.shared_recognition.clone(),
            ));
        }
    }

    fn process_catalog_completion(
        &mut self,
        removed: &mut usize,
        event_at: i64,
        now: i64,
        monotonic: &impl Fn() -> Instant,
    ) -> Result<(), &'static str> {
        let Some(c) = self.catalog.take() else {
            return Err("catalog-error");
        };
        self.catalog_checked_at = Some(event_at);
        self.catalog_due_mono = Some(monotonic() + Duration::from_secs(300));
        let before = self.records.len();
        let absent: Vec<_> = self
            .records
            .iter()
            .filter(|(k, r)| c.completed_categories[r.desc.category] && !c.seen.contains(*k))
            .map(|(k, _)| k.clone())
            .collect();
        for key in absent {
            let inadmissible_residual = self.records.get(&key).is_some_and(|record| {
                record.desc.category <= ScanCategory::Worktrees
                    && !record.desc.container
                    && !matches!(pin(&record.desc.path), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
            });
            if inadmissible_residual {
                if let Some(record) = self.records.get_mut(&key) {
                    record.admitted = false;
                    record.fail("unsafe-or-unreadable", event_at, monotonic());
                }
                self.checkpoint_dirty = true;
            } else {
                self.remove_record(&key);
            }
        }
        self.cursors
            .retain(|w| self.records.get(&w.key).is_some_and(|r| r.admitted));
        self.worktree_hints
            .retain(|key, _| self.records.contains_key(key));
        if !c.state.failed {
            self.life_hints
                .retain(|p, _| self.task_paths.values().any(|known| known == p));
        }
        *removed = before - self.records.len();
        self.initialized |= !c.state.failed;
        for i in ScanCategory::SWEEP {
            if c.completed_categories[i] {
                self.category_errors[i] = None;
                if !self.records.values().any(|r| r.desc.category == i) {
                    self.empty_checked[i] = Some(now);
                    if let Some(child) = i.disposable_child() {
                        self.empty_checked[child] = Some(now);
                    }
                }
            }
        }
        self.checkpoint_dirty |= *removed > 0;
        Ok(())
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "catalog phase requires budget, clock, and binding"
    )]
    fn run_catalog_phase(
        &mut self,
        vars: &mut CycleVars,
        unsafe_scope: bool,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        now: i64,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
    ) {
        let catalog_steps = if self.bootstrapped {
            CATALOG_STEPS
        } else {
            2 * CATALOG_STEPS
        };
        for _ in 0..catalog_steps.min(max) {
            if self.catalog.is_none() {
                break;
            }
            if unsafe_scope || cancelled.load(Ordering::Acquire) || started.elapsed() >= duration {
                break;
            }
            vars.steps += 1;
            let event_at = wall_clock();
            let event = self
                .catalog
                .as_mut()
                .ok_or("catalog-error")
                .and_then(|c| c.step(event_at));
            let mut catalog_reason = None;
            match event {
                Ok(event) => {
                    if let Some(prefix) = event.gone {
                        let gone: Vec<_> = self
                            .records
                            .iter()
                            .filter(|(_, r)| r.desc.path.starts_with(&prefix))
                            .map(|(key, _)| key.clone())
                            .collect();
                        vars.cycle_churn |= !gone.is_empty();
                        vars.removed += gone.len();
                        self.checkpoint_dirty |= !gone.is_empty();
                        for key in gone {
                            self.remove_record(&key);
                        }
                        self.task_paths.retain(|_, p| !p.starts_with(&prefix));
                    }
                    if let Some((key, path)) = event.task {
                        if self.task_paths.get(&key).is_some_and(|p| *p != path) {
                            self.task_paths.remove(&key);
                            self.ambiguous_tasks.insert(key);
                        } else if !self.ambiguous_tasks.contains(&key) {
                            self.task_paths.insert(key, path);
                        }
                    }
                    for desc in event.roots {
                        if let Err(e) = self.admit(desc) {
                            vars.cause = e;
                            vars.failure = true;
                            catalog_reason = Some(e);
                            break;
                        }
                    }
                    if let Some((desc, sample)) = event.sample {
                        if let Err(e) = self.commit(&desc.key(), sample, event_at, monotonic()) {
                            vars.cause = e;
                            vars.failure = true;
                            catalog_reason = Some(e);
                        }
                    }
                }
                Err(e) => {
                    vars.cause = e;
                    vars.failure = true;
                    catalog_reason = Some(e);
                }
            }
            vars.cycle_churn |= self.catalog.as_ref().is_some_and(|c| c.churn);
            if let Some(reason) = catalog_reason {
                if let Some(c) = &mut self.catalog {
                    c.abandon_current();
                    self.category_errors[c.last_category] = Some(reason);
                    for r in self
                        .records
                        .values_mut()
                        .filter(|r| r.desc.category == c.last_category)
                    {
                        r.admitted = false;
                    }
                }
            }
            if self.catalog.as_ref().is_some_and(|c| c.state.complete) {
                if let Err(e) =
                    self.process_catalog_completion(&mut vars.removed, event_at, now, &monotonic)
                {
                    vars.cause = e;
                    vars.failure = true;
                }
                break;
            }
        }
    }

    fn handle_errors_and_clock(
        &mut self,
        vars: &mut CycleVars,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        now: i64,
        mono: Instant,
    ) {
        if repositories.is_none() {
            self.category_errors[ScanCategory::MainRepos] = Some("unsafe-or-unreadable");
        }
        if worktrees.is_none() {
            self.category_errors[ScanCategory::Worktrees] = Some("unsafe-or-unreadable");
        }
        if let Some(error) = self.category_errors.iter().flatten().next() {
            vars.failure = true;
            vars.cause = error;
        }
        let rollback = self.last_wall.is_some_and(|previous| now < previous);
        let clock_shift = rollback
            || self
                .last_wall
                .zip(self.last_mono)
                .is_some_and(|(previous, at)| {
                    let elapsed = policy::ms(mono.saturating_duration_since(at));
                    now.saturating_sub(previous)
                        .saturating_sub(elapsed)
                        .unsigned_abs()
                        > 1000
                });
        self.last_wall = Some(now);
        self.last_mono = Some(mono);
        if clock_shift {
            for r in self.records.values_mut() {
                if let Some(sample) = &mut r.sample {
                    if !sample.clock_changed {
                        sample.clock_changed = true;
                        self.checkpoint_dirty = true;
                    }
                }
                if rollback && !r.desc.container {
                    r.policy.dirty = true;
                }
            }
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "hint phase requires budget, clock, and binding"
    )]
    fn run_hint_phase(
        &mut self,
        vars: &mut CycleVars,
        now: i64,
        mono: Instant,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        unsafe_scope: bool,
    ) {
        self.clear_expired_records(now, mono);
        let keys: Vec<_> = self.records.keys().cloned().collect();
        let count = keys.len();
        let hint_steps = (max - vars.steps) / 4;
        let mut hint_bytes = 16 * 1024 * 1024;
        let mut hint_reads = 0;
        let mut hint_positions = 0;
        for offset in 0..count {
            if hint_reads >= hint_steps
                || cancelled.load(Ordering::Acquire)
                || started.elapsed() >= duration / 4
            {
                break;
            }
            hint_positions += 1;
            let Some((key, r)) = keys
                .get((self.next_hint + offset) % keys.len())
                .and_then(|key| self.records.get(key).map(|r| (key, r)))
            else {
                continue;
            };
            if r.desc.container
                || !r.admitted
                || (matches!(
                    r.desc.category,
                    ScanCategory::Worktrees | ScanCategory::OtherScratch
                ) && (self.category_errors[ScanCategory::TaskFiles].is_some()
                    || self
                        .catalog
                        .as_ref()
                        .is_some_and(|c| !c.state.tasks_complete)))
            {
                continue;
            }
            let desc = r.desc.clone();
            vars.steps += 1;
            hint_reads += 1;
            let Some(hint) = self.lifecycle(&desc, now, mono, &mut hint_bytes) else {
                vars.hint_deferred += 1;
                continue;
            };
            if let Some(r) = self.records.get_mut(key) {
                self.checkpoint_dirty |= r.policy.life != hint;
                let reset_retry = matches!(&hint, Life::Active)
                    || matches!(&hint,Life::Closed(episode) if r.policy.final_episode.as_ref()!=Some(episode));
                if reset_retry && r.policy.life != hint {
                    r.retry_at = None;
                    r.retry_mono = None;
                }
                let old_final = r.policy.final_until;
                r.policy.hint(hint, now);
                if old_final != r.policy.final_until {
                    r.final_mono = r.policy.final_until.map(|until| {
                        mono + policy::millis(until.saturating_sub(now).min(policy::FINAL_WINDOW))
                    });
                }
            }
        }
        if !keys.is_empty() {
            self.next_hint = (self.next_hint + hint_positions) % keys.len();
        }
        vars.hint_deferred += self
            .records
            .values()
            .filter(|r| r.admitted && !r.desc.container)
            .count()
            .saturating_sub(hint_reads);
        for _ in 0..CATALOG_STEPS.min(max.saturating_sub(vars.steps) / 4) {
            if unsafe_scope || cancelled.load(Ordering::Acquire) || started.elapsed() >= duration {
                break;
            }
            vars.steps += 1;
            match self.shallow.step(&mut self.records) {
                Ok(false) => break,
                Ok(true) => self.checkpoint_dirty |= self.shallow.changed,
                Err(_) => {
                    self.checkpoint_dirty |= self.shallow.changed;
                    break;
                }
            }
        }
    }

    fn clear_expired_records(&mut self, now: i64, mono: Instant) {
        let expired: HashSet<_> = self
            .records
            .iter_mut()
            .filter_map(|(key, r)| {
                if r.sample.is_some()
                    && r.policy.final_until.is_some_and(|until| {
                        now > until || r.final_mono.is_some_and(|at| mono >= at)
                    })
                {
                    r.policy.final_until = None;
                    r.final_mono = None;
                    Some(key.clone())
                } else {
                    None
                }
            })
            .collect();
        if !expired.is_empty() {
            self.checkpoint_dirty = true;
            self.cursors.retain(|w| !expired.contains(&w.key));
        }
    }

    fn handle_new_cursor(
        &mut self,
        key: &str,
        state: &mut WalkerState,
        now: i64,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
    ) -> CursorAction {
        match self.start(key, wall_clock()) {
            Ok(w) => {
                state.steps += 1;
                self.cursors.push(w);
                CursorAction::Proceed
            }
            Err("root-missing") => {
                state.steps += 1;
                self.remove_record(key);
                state.removed += 1;
                self.checkpoint_dirty = true;
                CursorAction::Continue
            }
            Err(e) => {
                state.steps += 1;
                state.failed_keys.insert(key.to_owned());
                if let Some(r) = self.records.get_mut(key) {
                    r.fail(e, now, monotonic());
                    r.failure_stage = Some("start");
                }
                CursorAction::Continue
            }
        }
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "walk outcome needs commit context, clock, and walker state"
    )]
    fn handle_walk_outcome(
        &mut self,
        key: &str,
        index: usize,
        result: &Cycle,
        state: &mut WalkerState,
        now: i64,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
    ) {
        if result.outcome == "success" {
            let walk = self.cursors.remove(index);
            let sampled_at = wall_clock();
            let (content_changed, shallow) =
                self.records.get(key).map_or((false, None), |record| {
                    (
                        record.content_revision != walk.content_revision,
                        (record.desc.category < ScanCategory::DisposableScratch)
                            .then_some(walk.walker.shallow),
                    )
                });
            let sample = Sample {
                shallow,
                identity: walk.identity,
                start: walk.start.min(sampled_at),
                end: walk.end.max(sampled_at),
                sequence: 0,
                clock_changed: walk.clock_changed,
                non_shared_sample_bytes: ByCategory::from_fn(|i| {
                    walk.walker.rows[i].allocated_bytes.unwrap_or(0)
                }),
                shared: walk
                    .walker
                    .shared
                    .values()
                    .map(|s| Membership {
                        node: s.node,
                        category: s.owner,
                        uncertain: s.uncertain,
                    })
                    .collect(),
                directories: walk.walker.directories.iter().copied().collect(),
                churn: result.churn_observed,
            };
            if let Err(e) = self.commit(key, sample, sampled_at, monotonic()) {
                if e == "root-missing" {
                    self.remove_record(key);
                    state.removed += 1;
                    self.checkpoint_dirty = true;
                    return;
                }
                if let Some(r) = self.records.get_mut(key) {
                    r.fail(e, now, monotonic());
                    r.failure_stage = Some("commit");
                    r.resource_limit = (e == "resource-bound").then_some("accounting");
                }
                state.failed_keys.insert(key.to_owned());
            } else {
                if content_changed {
                    if let Some(record) = self.records.get_mut(key) {
                        record.policy.dirty = true;
                    }
                }
                state.refreshed += 1;
                state.refreshed_keys.insert(key.to_owned());
            }
        } else if result.cause == "root-missing" {
            self.cursors.remove(index);
            self.remove_record(key);
            state.removed += 1;
            self.checkpoint_dirty = true;
        } else if result.outcome == "failure" || result.outcome == "cancelled" {
            let walk = self.cursors.remove(index);
            if let Some(r) = self.records.get_mut(key) {
                r.fail(result.cause, now, monotonic());
                r.failure_stage = Some("walk");
                r.resource_limit = walk.walker.resource_limit;
            }
            state.failed_keys.insert(key.to_owned());
        }
    }

    fn cursor_resource_limit_reached(&mut self, state: &mut WalkerState) -> bool {
        let streams: usize = self.cursors.iter().map(|w| w.walker.frame_count()).sum();
        let directories: usize = self
            .cursors
            .iter()
            .map(|w| w.walker.directories.len())
            .sum();
        let shared: usize = self.cursors.iter().map(|w| w.walker.shared.len()).sum();
        if streams > MAX_FRAMES || directories > MAX_DIRECTORY_IDS || shared > MAX_IDENTITIES {
            state.cause = "resource-bound";
            state.failure = true;
            self.cursors.clear();
            return true;
        }
        false
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "walker phase requires budget, clock, and binding"
    )]
    fn run_walker_phase(
        &mut self,
        vars: &mut CycleVars,
        unsafe_scope: bool,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        now: i64,
        mono: Instant,
        wall_clock: &impl Fn() -> i64,
        monotonic: &impl Fn() -> Instant,
        binding: ScanBinding<&Path>,
    ) {
        let mut state = WalkerState::new();
        while !unsafe_scope
            && state.steps < max
            && started.elapsed() < duration
            && !cancelled.load(Ordering::Acquire)
        {
            let candidate = self
                .records
                .iter()
                .filter(|(key, r)| {
                    r.admitted
                        && !r.desc.container
                        && !state.failed_keys.contains(*key)
                        && !state.refreshed_keys.contains(*key)
                        && (self.cursors.iter().any(|w| &w.key == *key) || r.selectable(now, mono))
                        && (self.cursors.iter().any(|w| &w.key == *key)
                            || self.cursors.len() < MAX_CURSORS)
                })
                .min_by_key(|(_, r)| r.policy.selected)
                .map(|(k, _)| k.clone());
            let Some(key) = candidate else {
                break;
            };
            self.ordinal = self.ordinal.saturating_add(1);
            if let Some(r) = self.records.get_mut(&key) {
                r.policy.selected = self.ordinal;
            }
            if !self.cursors.iter().any(|w| w.key == key) {
                if let CursorAction::Continue =
                    self.handle_new_cursor(&key, &mut state, now, wall_clock, monotonic)
                {
                    continue;
                }
            }
            if state.steps >= max {
                break;
            }
            let Some(index) = self.cursors.iter().position(|w| w.key == key) else {
                state.cause = "catalog-error";
                state.failure = true;
                break;
            };
            let slice = (max - state.steps).min(SLICE);
            let (frames, directories, shared) = self.bounds(&key);
            let Some(walk) = self.cursors.get_mut(index) else {
                state.cause = "catalog-error";
                state.failure = true;
                break;
            };
            walk.walker.frame_limit = Some(frames);
            walk.walker.directory_limit = Some(directories);
            walk.walker.shared_limit = Some(shared);
            let result = walk.walker.cycle_with_budget(
                binding,
                cancelled,
                slice,
                duration.saturating_sub(started.elapsed()),
            );
            let sampled_wall = wall_clock();
            walk.clock_changed |= sampled_wall < walk.last_wall;
            walk.last_wall = sampled_wall;
            walk.start = walk.start.min(sampled_wall);
            walk.end = walk.end.max(sampled_wall);
            state.steps = state
                .steps
                .saturating_add(usize::try_from(result.steps).unwrap_or(usize::MAX));
            state.cycle_churn |= result.churn_observed;
            self.handle_walk_outcome(&key, index, &result, &mut state, now, wall_clock, monotonic);
            if result.steps == 0 && result.outcome == "incomplete" {
                break;
            }
            if self.cursor_resource_limit_reached(&mut state) {
                break;
            }
        }
        self.checkpoint_dirty |= !state.failed_keys.is_empty();
        vars.steps += state.steps;
        vars.removed += state.removed;
        vars.refreshed += state.refreshed;
        vars.refreshed_keys = state.refreshed_keys;
        vars.cycle_churn |= state.cycle_churn;
        if state.failure {
            vars.failure = true;
            vars.cause = state.cause;
        }
    }

    fn compute_physical_binding(
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
    ) -> (Vec<Option<PhysicalIdentity>>, bool) {
        let mut resolution_error = false;
        let physical: Vec<_> = [Some(workspace), repositories, worktrees]
            .into_iter()
            .map(|path| {
                path.filter(|p| {
                    p.as_os_str().len() <= MAX_PATH && p.is_absolute() && *p != Path::new("/")
                })
                .and_then(|p| match pin(p).and_then(|f| Node::file(&f)) {
                    Ok(n) => Some((n.device, n.inode, n.birth)),
                    Err(e) => {
                        if e.kind() != std::io::ErrorKind::NotFound {
                            resolution_error = true;
                        }
                        None
                    }
                })
            })
            .collect();
        (physical, resolution_error)
    }

    fn compute_unsafe_scope(
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
    ) -> bool {
        let roots: Vec<_> = [
            Some(workspace.join("epics")),
            Some(workspace.join("artifacts")),
            Some(workspace.join(WORKSPACE_SCRATCH_DIR)),
            repositories.map(Path::to_owned),
            worktrees.map(Path::to_owned),
        ]
        .into_iter()
        .flatten()
        .collect();
        !workspace.is_absolute()
            || workspace == Path::new("/")
            || workspace.as_os_str().len() > MAX_PATH
            || roots.iter().any(|p| {
                !p.is_absolute()
                    || p == Path::new("/")
                    || p.as_os_str().len() > MAX_PATH
                    || p.components()
                        .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
            })
            || roots.iter().enumerate().any(|(i, a)| {
                roots
                    .iter()
                    .skip(i + 1)
                    .any(|b| a.starts_with(b) || b.starts_with(a))
            })
    }

    fn initialize_binding_session<'bind>(
        &mut self,
        binding: ScanBinding<&'bind Path>,
        cache_dir: Option<&Path>,
        cancelled: &AtomicBool,
        now: i64,
        mono: Instant,
    ) -> (&'bind Path, Option<&'bind Path>, Option<&'bind Path>) {
        let workspace = binding.workspace;
        let repositories = binding.repositories;
        let worktrees = binding.worktrees;
        let owned_binding = binding.owned();
        let (physical, resolution_error) =
            Self::compute_physical_binding(workspace, repositories, worktrees);
        self.reset_session_if_changed(
            owned_binding,
            physical,
            resolution_error,
            cache_dir,
            workspace,
            repositories,
            worktrees,
            cancelled,
            now,
            mono,
        );
        (workspace, repositories, worktrees)
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "scan phases need: scope, budget, timing, binding, cancel"
    )]
    fn run_scan_phases<W, M>(
        &mut self,
        vars: &mut CycleVars,
        unsafe_scope: bool,
        cancelled: &AtomicBool,
        started: Instant,
        duration: Duration,
        max: usize,
        now: i64,
        mono: Instant,
        wall_clock: &W,
        monotonic: &M,
        binding: ScanBinding<&Path>,
        workspace: &Path,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
    ) where
        W: Fn() -> i64,
        M: Fn() -> Instant,
    {
        self.start_catalog_if_due(workspace, repositories, worktrees, unsafe_scope, now, mono);
        self.run_catalog_phase(
            vars,
            unsafe_scope,
            cancelled,
            started,
            duration,
            max,
            now,
            &wall_clock,
            &monotonic,
        );
        self.handle_errors_and_clock(vars, repositories, worktrees, now, mono);
        self.run_hint_phase(
            vars,
            now,
            mono,
            cancelled,
            started,
            duration,
            max,
            unsafe_scope,
        );
        let walker_max = max.saturating_sub(vars.steps);
        self.run_walker_phase(
            vars,
            unsafe_scope,
            cancelled,
            started,
            duration,
            walker_max,
            now,
            mono,
            &wall_clock,
            &monotonic,
            binding,
        );
    }

    pub(super) fn cycle_with_clock(
        &mut self,
        binding: ScanBinding<&Path>,
        cancelled: &AtomicBool,
        wall_clock: impl Fn() -> i64,
        monotonic: impl Fn() -> Instant,
        budget: Option<usize>,
        cache_dir: Option<&Path>,
    ) -> Cycle {
        let now = wall_clock();
        let mono = monotonic();
        let work_started = Instant::now();
        if let Some(c) = self.cancel_scan(cancelled) {
            return c;
        }
        let (workspace, repositories, worktrees) =
            self.initialize_binding_session(binding, cache_dir, cancelled, now, mono);
        let unsafe_scope = Self::compute_unsafe_scope(workspace, repositories, worktrees);
        let bootstrap = !self.bootstrapped;
        let max = budget.unwrap_or(if bootstrap {
            BOOTSTRAP_STEPS
        } else {
            MAINTENANCE_STEPS
        });
        let duration = if bootstrap {
            BOOTSTRAP_TIME
        } else {
            MAINTENANCE_TIME
        };
        let started = work_started;
        let mut vars = CycleVars::new(unsafe_scope);
        if unsafe_scope {
            vars.cause = "unsafe-or-unreadable";
        }
        self.run_scan_phases(
            &mut vars,
            unsafe_scope,
            cancelled,
            started,
            duration,
            max,
            now,
            mono,
            &wall_clock,
            &monotonic,
            binding,
            workspace,
            repositories,
            worktrees,
        );
        if self.initialized && self.records.values().all(|r| r.sample.is_some()) {
            self.bootstrapped = true;
        }
        let observed_now = wall_clock();
        let observed_mono = monotonic();
        let (partial, mut rows, shared, uncertain, churn) =
            self.compute_cycle_aggregates(&mut vars, observed_now);
        let reused = self
            .records
            .iter()
            .filter(|(key, r)| {
                !r.desc.container && r.sample.is_some() && !vars.refreshed_keys.contains(*key)
            })
            .count();
        self.populate_cycle_rows(
            &mut rows,
            &partial,
            &vars,
            observed_now,
            observed_mono,
            uncertain,
            unsafe_scope,
        );
        let was_cancelled =
            self.handle_post_scan_state(&mut vars, uncertain, cancelled, &monotonic);
        let pending = self.waiting_folders(observed_now, observed_mono);
        self.build_cycle_result(
            &vars,
            rows,
            shared,
            uncertain,
            churn,
            pending,
            reused,
            was_cancelled,
            started,
            duration,
            max,
            bootstrap,
        )
    }
}
