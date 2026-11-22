//! Route one native path observation. Admission precedes stat; delivery stays
//! outer and errors are reported there. No subscription or workspace lifetime.
use pivan_domain::watching::{classify, EventRoute, PathState, WatchScope};
use std::path::Path;

pub fn route(
    scope: &WatchScope,
    path: &Path,
    observe: impl FnOnce() -> PathState,
) -> Option<EventRoute> {
    if !scope.accepts(path) {
        return None;
    }
    classify(path, observe())
}

#[cfg(test)]
mod tests;
