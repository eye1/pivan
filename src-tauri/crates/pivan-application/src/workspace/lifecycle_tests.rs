use super::lifecycle::*;
use pivan_domain::workspace::lifecycle::{
    WorkspaceClonePlan, WorkspaceScaffoldPlan, WorkspaceValidationResult,
};
use pivan_domain::workspace::WorkspaceSummary;
use std::cell::RefCell;
use std::path::{Path, PathBuf};

#[derive(Default)]
struct Fixture {
    runtime: RefCell<Option<PathBuf>>,
    persisted: RefCell<Option<PathBuf>>,
    artifacts: RefCell<Vec<String>>,
    fail: &'static str,
}

fn validation(root: &Path, valid: bool) -> WorkspaceValidationResult {
    WorkspaceValidationResult {
        path: root.display().to_string(),
        valid,
        markers: vec![],
        errors: if valid {
            vec![]
        } else {
            vec!["missing markers".into()]
        },
    }
}

impl Selection for Fixture {
    fn runtime_root(&self) -> Option<PathBuf> {
        self.runtime.borrow().clone()
    }
    fn compatible_root(&self, root: &Path) -> bool {
        root != Path::new("stale")
    }
    fn persisted_root(&self) -> Option<PathBuf> {
        self.persisted.borrow().clone()
    }
    fn publish_runtime(&self, root: PathBuf) {
        *self.runtime.borrow_mut() = Some(root);
    }
    fn environment_root(&self) -> Option<String> {
        Some("environment".into())
    }
    fn resolve_environment_root(&self, path: &Path) -> Result<PathBuf, String> {
        Ok(path.to_path_buf())
    }
    fn validate(&self, root: &Path) -> WorkspaceValidationResult {
        validation(root, self.fail != "validation")
    }
    fn persist(&self, root: &Path) -> Result<(), String> {
        if self.fail == "persist" {
            return Err("persist failed".into());
        }
        *self.persisted.borrow_mut() = Some(root.to_path_buf());
        Ok(())
    }
    fn scan(&self, root: PathBuf) -> Result<WorkspaceSummary, String> {
        if self.fail == "scan" {
            return Err("scan failed".into());
        }
        Ok(WorkspaceSummary {
            root: root.display().to_string(),
            epics: vec![],
            repos: vec![],
            repositories_root: String::new(),
            historical_task_paths: Default::default(),
            current_user: pivan_domain::workspace::WorkspaceCurrentUser {
                name: None,
                error: None,
            },
        })
    }
    fn clear_persisted(&self) -> Result<(), String> {
        if self.fail == "clear" {
            return Err("clear failed".into());
        }
        *self.persisted.borrow_mut() = None;
        Ok(())
    }
    fn clear_runtime(&self) {
        *self.runtime.borrow_mut() = None;
    }
}

impl Setup for Fixture {
    fn expand_target(&self, raw: &str) -> PathBuf {
        raw.into()
    }
    fn clone_plan(&self, target: PathBuf, remote: String) -> WorkspaceClonePlan {
        WorkspaceClonePlan {
            remote,
            target_path: target.display().to_string(),
            parent_path: String::new(),
            command: vec![],
            can_clone: self.fail != "existing",
            target_exists: self.fail == "existing",
            errors: vec!["existing destination".into()],
        }
    }
    fn scaffold_plan(&self, target: PathBuf) -> WorkspaceScaffoldPlan {
        WorkspaceScaffoldPlan {
            target_path: target.display().to_string(),
            parent_path: String::new(),
            can_create: true,
            target_exists: false,
            target_empty: false,
            file_count: 1,
            directory_count: 0,
            entries: vec![],
            errors: vec![],
        }
    }
    fn run_clone(&self, _: &Path, _: &str) -> Result<(), String> {
        self.artifacts.borrow_mut().push("cloned artifact".into());
        if self.fail == "clone" {
            Err("clone failed; artifacts retained".into())
        } else {
            Ok(())
        }
    }
    fn materialize_scaffold(&self, _: &Path) -> Result<(), String> {
        self.artifacts.borrow_mut().push("scaffold artifact".into());
        Ok(())
    }
    fn initialize_git(&self, _: &Path) -> Result<(), String> {
        if self.fail == "git" {
            Err("git init failed".into())
        } else {
            Ok(())
        }
    }
}

#[test]
fn selection_failures_preserve_the_existing_partial_state_contract() {
    for fail in ["validation", "persist", "scan", ""] {
        let io = Fixture {
            fail,
            runtime: RefCell::new(Some("previous".into())),
            ..Fixture::default()
        };
        let result = select(&io, "selected".into());
        assert_eq!(result.is_ok(), fail.is_empty());
        assert_eq!(
            *io.persisted.borrow(),
            if matches!(fail, "validation" | "persist") {
                None
            } else {
                Some("selected".into())
            }
        );
        assert_eq!(
            *io.runtime.borrow(),
            Some(
                if fail.is_empty() {
                    "selected"
                } else {
                    "previous"
                }
                .into()
            )
        );
    }
}

#[test]
fn selection_precedence_and_failed_clear_keep_authority() {
    let mut io = Fixture {
        runtime: RefCell::new(Some("runtime".into())),
        persisted: RefCell::new(Some("durable".into())),
        ..Fixture::default()
    };
    assert_eq!(current_root(&io, true).unwrap(), Path::new("runtime"));
    *io.runtime.borrow_mut() = Some("stale".into());
    assert_eq!(current_root(&io, true).unwrap(), Path::new("durable"));
    io.fail = "clear";
    assert!(clear(&io).is_err());
    assert_eq!(*io.runtime.borrow(), Some("durable".into()));
    assert_eq!(*io.persisted.borrow(), Some("durable".into()));
    io.fail = "";
    clear(&io).unwrap();
    assert!(current_root(&io, false).is_err());
    assert_eq!(current_root(&io, true).unwrap(), Path::new("environment"));
    assert!(
        io.runtime.borrow().is_none(),
        "environment fallback is not published"
    );
}

#[test]
fn setup_confirmation_existing_destination_and_partial_artifacts() {
    let io = Fixture::default();
    assert!(clone_workspace(&io, "target", "remote".into(), false).is_err());
    assert!(create_scaffold(&io, "target", false).is_err());
    assert!(io.artifacts.borrow().is_empty());
    let io = Fixture {
        fail: "existing",
        ..Fixture::default()
    };
    assert!(clone_workspace(&io, "target", "remote".into(), true).is_err());
    assert!(io.artifacts.borrow().is_empty());
    for fail in ["clone", "validation", "scan"] {
        let io = Fixture {
            fail,
            ..Fixture::default()
        };
        let result = clone_workspace(&io, "target", "remote".into(), true);
        assert_eq!(&*io.artifacts.borrow(), &["cloned artifact"]);
        assert!(io.runtime.borrow().is_none());
        if fail == "validation" {
            assert!(!result.unwrap().selected);
        } else {
            assert!(result.is_err());
        }
        assert_eq!(io.persisted.borrow().is_some(), fail == "scan");
    }
    let io = Fixture {
        fail: "git",
        ..Fixture::default()
    };
    assert!(create_scaffold(&io, "target", true).is_err());
    assert_eq!(&*io.artifacts.borrow(), &["scaffold artifact"]);
    assert!(io.persisted.borrow().is_none());
}
