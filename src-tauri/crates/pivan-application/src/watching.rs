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
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn routes_contract_and_rejects_before_observation() {
        let scope = WatchScope::new("/ws".into(), Some("/repos".into()), Some("/trees".into()));
        for path in [
            "/old/README.md",
            "/ws/repos/repo/.git/HEAD",
            "/repos/repo/src/a.rs",
            "/trees/repo/task/src/a.rs",
            "/ws/.pivan-state-log/a",
            "/ws/target/a",
            "/ws/.git/objects/a",
        ] {
            let observed = Cell::new(false);
            assert_eq!(
                route(&scope, Path::new(path), || {
                    observed.set(true);
                    PathState::File
                }),
                None,
                "{path}"
            );
            assert!(!observed.get(), "excluded path was observed: {path}");
        }
        for (path, state, name, kind) in [
            (
                "/ws/epics/task/checklist.md",
                PathState::File,
                "file-changed",
                "modified",
            ),
            (
                "/ws/epics/task",
                PathState::Directory,
                "directory-changed",
                "modified",
            ),
            (
                "/ws/deleted.md",
                PathState::Missing,
                "file-changed",
                "deleted",
            ),
            (
                "/repos/repo",
                PathState::Directory,
                "directory-changed",
                "modified",
            ),
            (
                "/trees/repo/task",
                PathState::Missing,
                "file-changed",
                "deleted",
            ),
            (
                "/repos/repo/.git/HEAD",
                PathState::File,
                "git-metadata-changed",
                "modified",
            ),
            (
                "/repos/repo/.git/worktrees/task/index",
                PathState::Missing,
                "git-metadata-changed",
                "deleted",
            ),
        ] {
            assert_eq!(
                route(&scope, Path::new(path), || state),
                Some(EventRoute { name, kind })
            );
        }
        assert_eq!(
            route(&scope, Path::new("/ws/a"), || PathState::Unavailable),
            None
        );
    }

    #[test]
    fn replacement_scope_rejects_old_workspace_and_selected_external_root_still_wins() {
        let scope = WatchScope::new("/repos/selected".into(), Some("/repos".into()), None);
        assert!(route(&scope, Path::new("/repos/selected/src/a.rs"), || {
            PathState::File
        })
        .is_some());
        assert!(route(&scope, Path::new("/previous/a.rs"), || PathState::File).is_none());
    }
}
