mod worktree_receipt_compat;
use super::{open_small, Node, MAX_ROOTS};
use pivan_domain::task::metadata::{checklist_lifecycle, ChecklistLifecycle};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;
pub(super) use worktree_receipt_compat::worktree_task;
pub(super) const ACTIVE_AGE: i64 = 15 * 60_000;
pub(super) const UNKNOWN_AGE: i64 = 6 * 60 * 60_000;
pub(super) const CLOSED_AGE: i64 = 24 * 60 * 60_000;
pub(super) const FINAL_WINDOW: i64 = 30 * 60_000;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(super) enum Life {
    #[default]
    Unknown,
    Active,
    Closed(String),
}
#[derive(Clone, Default, Serialize, Deserialize)]
pub(super) struct Policy {
    pub life: Life,
    pub final_episode: Option<String>,
    pub final_until: Option<i64>,
    pub selected: u64,
    pub dirty: bool,
}
impl Policy {
    pub(super) fn hint(&mut self, life: Life, now: i64) {
        if self.life == life {
            return;
        }
        match &life {
            Life::Closed(episode) => {
                if self.final_episode.as_ref() != Some(episode) {
                    self.final_episode = Some(episode.clone());
                    self.final_until = Some(now.saturating_add(FINAL_WINDOW));
                }
            }
            Life::Active => {
                self.final_until = None;
                self.final_episode = None;
            }
            Life::Unknown => (),
        }
        self.dirty |= matches!(life, Life::Active);
        self.life = life;
    }
    pub(super) fn age(&self) -> i64 {
        match self.life {
            Life::Unknown => UNKNOWN_AGE,
            Life::Active => ACTIVE_AGE,
            Life::Closed(_) => CLOSED_AGE,
        }
    }
    pub(super) fn complete(&mut self) {
        self.final_until = None;
        self.dirty = false;
    }
}

pub(super) fn millis(ms: i64) -> Duration {
    Duration::from_millis(ms.max(0).unsigned_abs())
}

pub(super) fn ms(duration: Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

pub(super) fn seconds([s, ns]: [i64; 2]) -> f64 {
    let exact = |n: i64| {
        let high = i32::try_from(n >> 32).unwrap_or(i32::MAX);
        let low = u32::try_from(n & 0xFFFF_FFFF).unwrap_or(u32::MAX);
        f64::from(high) * 4_294_967_296.0 + f64::from(low)
    };
    exact(s) + exact(ns) / 1e9
}

pub(super) fn task_life_cached(
    path: &Path,
    cache: &mut BTreeMap<PathBuf, (Node, Life)>,
    bytes: &mut usize,
) -> Option<Life> {
    let Some(file) = open_small(&path.join("checklist.md"), 64 * 1024) else {
        return Some(Life::Unknown);
    };
    let Ok(node) = Node::file(&file) else {
        return Some(Life::Unknown);
    };
    if let Some((old, life)) = cache.get(path) {
        if *old == node {
            return Some(life.clone());
        }
    }
    if *bytes < 64 * 1024 + 1 {
        return None;
    }
    let mut text = String::new();
    if file.take(64 * 1024 + 1).read_to_string(&mut text).is_err() || text.len() > 64 * 1024 {
        *bytes -= 64 * 1024 + 1;
        return Some(Life::Unknown);
    }
    *bytes -= text.len();
    let life = match checklist_lifecycle(&text) {
        ChecklistLifecycle::Unknown => Life::Unknown,
        ChecklistLifecycle::Active => Life::Active,
        ChecklistLifecycle::Closed(millis) => Life::Closed(millis.to_string()),
    };
    if cache.contains_key(path) || cache.len() < MAX_ROOTS {
        cache.insert(path.to_owned(), (node, life.clone()));
    }
    Some(life)
}

#[cfg(test)]
mod tests;
