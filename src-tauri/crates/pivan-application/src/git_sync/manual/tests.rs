use super::*;
use std::cell::RefCell;

struct Commit {
    effects: RefCell<Vec<&'static str>>,
    fail: &'static str,
    selected: RefCell<Vec<String>>,
}
impl Commit {
    fn step(&self, name: &'static str) -> Result<(), String> {
        self.effects.borrow_mut().push(name);
        if self.fail == name {
            Err(format!("failed {name}"))
        } else {
            Ok(())
        }
    }
}
impl ManualCommit for Commit {
    fn changed_count(&self, _: &Path) -> Result<usize, String> {
        self.step("status")?;
        Ok(1)
    }
    fn stage_all(&self, _: &Path) -> Result<(), String> {
        self.step("stage all")
    }
    fn commit_all(&self, _: &Path, message: &str) -> Result<(), String> {
        assert_eq!(message, "wip: commit all uncommitted files");
        self.step("commit all")
    }
    fn push_default(&self, _: &Path) -> Result<(), String> {
        self.step("push")
    }
    fn short_head(&self, _: &Path) -> Result<String, String> {
        self.step("head")?;
        Ok(" abc\n".into())
    }
    fn subject(&self, _: &Path) -> Result<String, String> {
        self.step("subject")?;
        Ok(" subject\n".into())
    }
    fn selected_changes(&self, _: &Path, paths: &[String]) -> Result<Vec<String>, String> {
        assert_eq!(paths, &["new.md"]);
        self.step("selected status")?;
        Ok(vec!["old.md".into(), "new.md".into()])
    }
    fn stage_selected(&self, _: &Path, paths: &[String]) -> Result<(), String> {
        *self.selected.borrow_mut() = paths.to_vec();
        self.step("stage selected")
    }
    fn selected_staged(&self, _: &Path, paths: &[String]) -> Result<bool, String> {
        assert_eq!(paths, &*self.selected.borrow());
        self.step("selected staged")?;
        Ok(true)
    }
    fn commit_selected(&self, _: &Path, paths: &[String], message: &str) -> Result<(), String> {
        assert_eq!(paths, &*self.selected.borrow());
        assert_eq!(message, "selected message");
        self.step("commit selected")
    }
}

#[test]
fn manual_push_failure_does_not_retry_or_read_success_metadata() {
    let git = Commit {
        effects: RefCell::new(Vec::new()),
        fail: "push",
        selected: RefCell::new(Vec::new()),
    };
    assert_eq!(
        commit_all(&git, Path::new("/fixture"), None),
        Err("failed push".into())
    );
    assert_eq!(
        *git.effects.borrow(),
        vec!["status", "stage all", "commit all", "push"]
    );
}

#[test]
fn manual_selected_rename_uses_expanded_paths_but_reports_requested_count() {
    let git = Commit {
        effects: RefCell::new(Vec::new()),
        fail: "",
        selected: RefCell::new(Vec::new()),
    };
    assert_eq!(
        commit_selected(
            &git,
            Path::new("/fixture"),
            &["new.md".into()],
            "selected message"
        )
        .unwrap(),
        "Committed and pushed abc (1 selected file). subject"
    );
    assert_eq!(
        *git.effects.borrow(),
        vec![
            "selected status",
            "stage selected",
            "selected staged",
            "commit selected",
            "push",
            "head",
            "subject"
        ]
    );
    assert_eq!(*git.selected.borrow(), vec!["old.md", "new.md"]);
}

#[test]
fn failed_selected_commit_retains_staging_and_never_pushes() {
    let git = Commit {
        effects: RefCell::new(Vec::new()),
        fail: "commit selected",
        selected: RefCell::new(Vec::new()),
    };
    assert_eq!(
        commit_selected(
            &git,
            Path::new("/fixture"),
            &["new.md".into()],
            "selected message"
        ),
        Err("failed commit selected".into())
    );
    assert_eq!(
        *git.effects.borrow(),
        vec![
            "selected status",
            "stage selected",
            "selected staged",
            "commit selected"
        ]
    );
    assert_eq!(*git.selected.borrow(), vec!["old.md", "new.md"]);
}
