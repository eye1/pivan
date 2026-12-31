use super::super::sync::commit_and_push_harness_changes;
use super::*;
use pivan_domain::git_sync::{is_operational_state_path, path_class, PathClass};

const DECISION_LOG: &str = "epics/E0001-demo/decisions.md";
const TASK_TRACE: &str = "epics/E0001-demo/T0001-demo/trace.md";
const AUTHORED: &str = "epics/E0001-demo/content/reference.md";

struct Diverged {
    workspace: TempDir,
    remote: TempDir,
    _peer_parent: TempDir,
    peer: PathBuf,
}

fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn read(root: &Path, rel: &str) -> String {
    fs::read_to_string(root.join(rel)).unwrap()
}

fn git_out(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "git {args:?} failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).into_owned()
}

impl Diverged {
    fn new() -> Self {
        let workspace = init_workspace(false);
        let root = workspace.path();
        for (rel, text) in [
            (DECISION_LOG, "# Decisions\n"),
            (TASK_TRACE, "# Task trace\n"),
            (AUTHORED, "reference\n"),
            (
                "epics/E0001-demo/T0001-demo/checklist.md",
                "## Status: 🟡 In progress\n",
            ),
            (
                "epics/E0001-demo/epic.md",
                "# Epic\n\n**Status:** 🟡 In progress\n\nProse.\n",
            ),
            ("epics/E0001-demo/notes.md", "notes\n"),
            ("epics/E0001-demo/repos.json", "{}\n"),
            ("staged.txt", "base\n"),
            ("unstaged.txt", "base\n"),
            ("mixed.txt", "one\ntwo\nthree\n"),
        ] {
            write(root, rel, text);
        }
        git_commit_all(root, "fixture");
        let remote = attach_bare_origin(root);
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        Self {
            workspace,
            remote,
            _peer_parent: peer_parent,
            peer,
        }
    }

    fn root(&self) -> &Path {
        self.workspace.path()
    }

    fn commit_local(&self, rel: &str, text: &str) {
        write(self.root(), rel, text);
        git_ok(self.root(), &["add", "--", rel]);
        git_ok(self.root(), &["commit", "-m", &format!("local {rel}")]);
    }

    fn advance_remote(&self, rel: &str, text: &str) {
        write(&self.peer, rel, text);
        git_commit_all(&self.peer, &format!("reviewed {rel}"));
        git_ok(&self.peer, &["push", "origin", "main"]);
    }

    fn dirty_unrelated_files(&self) {
        let root = self.root();
        write(root, "staged.txt", "staged\n");
        write(root, "mixed.txt", "staged one\ntwo\nthree\n");
        write(root, "new-staged.txt", "new staged\n");
        git_ok(root, &["add", "staged.txt", "mixed.txt", "new-staged.txt"]);
        write(root, "mixed.txt", "staged one\ntwo\nunstaged three\n");
        write(root, "unstaged.txt", "unstaged\n");
        write(root, "untracked/file.txt", "untracked\n");
    }

    fn uncommitted_state(&self) -> Vec<String> {
        let root = self.root();
        let mut state = vec![
            git_out(root, &["diff", "--cached"]),
            git_out(root, &["diff"]),
            git_out(root, &["status", "--porcelain=v1", "--untracked-files=all"]),
        ];
        for rel in [
            "staged.txt",
            "mixed.txt",
            "new-staged.txt",
            "unstaged.txt",
            "untracked/file.txt",
        ] {
            state.push(fs::read_to_string(root.join(rel)).unwrap_or_default());
        }
        state
    }

    fn snapshot(&self) -> (String, String, Vec<String>) {
        (
            git_out(self.root(), &["rev-parse", "HEAD"]),
            git_out(self.root(), &["ls-files", "--stage"]),
            self.uncommitted_state(),
        )
    }

    fn remote_file(&self, rel: &str) -> String {
        git_out(self.remote.path(), &["show", &format!("main:{rel}")])
    }

    fn assert_combined(&self) {
        assert_eq!(
            git_out(self.root(), &["rev-parse", "HEAD"]),
            git_out(self.remote.path(), &["rev-parse", "main"]),
            "local and remote main must match"
        );
        assert!(!self.root().join(".git/rebase-merge").exists());
    }

    fn sync_new_task_state(&self) -> Result<String, String> {
        write(self.root(), TASK_TRACE, "# Task trace\n- entry\n- later\n");
        commit_and_push_harness_changes(self.root())
    }

    fn diverge_like_the_incident(&self) {
        self.advance_remote(AUTHORED, "reviewed reference\n");
        write(self.root(), DECISION_LOG, "# Decisions\n- entry\n");
        self.commit_local(TASK_TRACE, "# Task trace\n- entry\n");
        git_ok(self.root(), &["add", "--", DECISION_LOG]);
        git_ok(self.root(), &["commit", "--amend", "--no-edit"]);
    }
}

#[test]
fn diverged_task_state_combines_and_pushes() {
    let fixture = Diverged::new();
    fixture.diverge_like_the_incident();

    let message = sync_pull_rebase(fixture.root()).unwrap();

    assert!(message.contains("auto-resolved"), "{message}");
    fixture.assert_combined();
    assert_eq!(fixture.remote_file(AUTHORED), "reviewed reference\n");
    assert_eq!(fixture.remote_file(DECISION_LOG), "# Decisions\n- entry\n");
    assert_eq!(read(fixture.root(), AUTHORED), "reviewed reference\n");
}

#[test]
fn diverged_main_combines_and_leaves_uncommitted_work_identical() {
    let fixture = Diverged::new();
    fixture.diverge_like_the_incident();
    fixture.dirty_unrelated_files();
    let before = fixture.uncommitted_state();

    let message = sync_pull_rebase(fixture.root()).unwrap();

    assert!(message.contains("auto-resolved"), "{message}");
    fixture.assert_combined();
    assert_eq!(fixture.uncommitted_state(), before);
}

#[test]
fn background_cleanup_combines_a_diverged_main_with_unrelated_dirt() {
    let fixture = Diverged::new();
    fixture.diverge_like_the_incident();
    fixture.dirty_unrelated_files();
    write(
        fixture.root(),
        TASK_TRACE,
        "# Task trace\n- entry\n- later\n",
    );
    let before = fixture.uncommitted_state()[3..].to_vec();
    let staged = git_out(fixture.root(), &["diff", "--cached"]);

    let message = commit_and_push_harness_changes(fixture.root()).unwrap();

    assert!(message.contains("Pushed"), "{message}");
    fixture.assert_combined();
    assert_eq!(fixture.uncommitted_state()[3..], before);
    assert_eq!(git_out(fixture.root(), &["diff", "--cached"]), staged);
}

#[test]
fn sync_commits_and_pushes_a_new_feature_brief() {
    let fixture = Diverged::new();
    let briefs = [
        ("epics/E0001-demo/briefs/feature.md", "# Ordinary brief\n"),
        ("epics/E0001-demo/briefs/my feature.md", "# Spaced brief\n"),
        ("epics/E0001-demo/briefs/načrt.md", "# Slovenian brief\n"),
    ];
    for (path, text) in briefs {
        write(fixture.root(), path, text);
    }

    commit_and_push_harness_changes(fixture.root()).unwrap();

    fixture.assert_combined();
    let changed = git_out(
        fixture.remote.path(),
        &[
            "diff-tree",
            "--no-commit-id",
            "--name-only",
            "-r",
            "-z",
            "main",
        ],
    );
    assert_eq!(
        changed.split_terminator('\0').collect::<Vec<_>>(),
        briefs.map(|(path, _)| path)
    );
    for (path, text) in briefs {
        assert_eq!(fixture.remote_file(path), text);
    }
}

#[test]
fn ahead_only_decision_log_commit_is_pushed() {
    let fixture = Diverged::new();
    fixture.commit_local(DECISION_LOG, "# Decisions\n- entry\n");

    let message = fixture.sync_new_task_state().unwrap();

    assert!(message.contains("Pushed 2 operational"), "{message}");
    fixture.assert_combined();
}

fn assert_refused_naming(fixture: &Diverged, expected: &str) {
    let before = fixture.snapshot();
    let remote = git_out(fixture.remote.path(), &["rev-parse", "main"]);

    let message = sync_pull_rebase(fixture.root()).unwrap();

    assert!(
        message.contains(&format!(
            "non-operational or ambiguous path(s): \"{expected}\". "
        )),
        "{message}"
    );
    assert_eq!(fixture.snapshot(), before);
    assert_eq!(
        git_out(fixture.remote.path(), &["rev-parse", "main"]),
        remote
    );
}

#[test]
fn authored_local_commits_are_refused_by_their_own_changes() {
    for (rel, text) in [
        (AUTHORED, "local edit\n"),
        ("epics/E0001-demo/notes.md", "local note\n"),
        ("epics/E0001-demo/repos.json", "{\"a\":1}\n"),
        (
            "epics/E0001-demo/epic.md",
            "# Epic\n\n**Status:** 🟡 In progress\n\nNew prose.\n",
        ),
    ] {
        let fixture = Diverged::new();
        fixture.advance_remote("remote-only.md", "reviewed\n");
        fixture.commit_local(TASK_TRACE, "# Task trace\n- entry\n");
        fixture.commit_local(rel, text);
        assert_refused_naming(&fixture, rel);
    }
}

#[test]
fn authored_change_reverted_by_a_later_commit_is_still_refused() {
    let fixture = Diverged::new();
    fixture.advance_remote("remote-only.md", "reviewed\n");
    fixture.commit_local(AUTHORED, "local edit\n");
    fixture.commit_local(AUTHORED, "reference\n");
    assert_refused_naming(&fixture, AUTHORED);
}

#[test]
fn status_only_epic_commit_is_judged_apart_from_a_remote_prose_change() {
    let fixture = Diverged::new();
    fixture.advance_remote(
        "epics/E0001-demo/epic.md",
        "# Epic\n\n**Status:** 🟡 In progress\n\nReviewed prose.\n",
    );
    fixture.commit_local(TASK_TRACE, "# Task trace\n- entry\n");

    sync_pull_rebase(fixture.root()).unwrap();

    fixture.assert_combined();
}

fn hand_merge(fixture: &Diverged, drop_reviewed_change: bool) {
    fixture.commit_local(TASK_TRACE, "# Task trace\n- entry\n");
    fixture.advance_remote(AUTHORED, "reviewed reference\n");
    git_ok(fixture.root(), &["fetch", "origin", "main"]);
    git_ok(
        fixture.root(),
        &["merge", "--no-ff", "--no-commit", "origin/main"],
    );
    if drop_reviewed_change {
        git_ok(fixture.root(), &["checkout", "HEAD", "--", AUTHORED]);
    }
    git_ok(fixture.root(), &["commit", "-m", "hand merge"]);
}

#[test]
fn ahead_only_hand_merge_of_origin_main_is_pushed() {
    let fixture = Diverged::new();
    hand_merge(&fixture, false);

    fixture.sync_new_task_state().unwrap();

    fixture.assert_combined();
    assert_eq!(fixture.remote_file(AUTHORED), "reviewed reference\n");
}

#[test]
fn hand_merge_that_drops_a_reviewed_change_is_refused() {
    let fixture = Diverged::new();
    hand_merge(&fixture, true);
    let remote = git_out(fixture.remote.path(), &["rev-parse", "main"]);

    let error = fixture.sync_new_task_state().unwrap_err();

    assert!(
        error.contains(&format!("ambiguous path(s): \"{AUTHORED}\";")),
        "{error}"
    );
    assert_eq!(
        git_out(fixture.remote.path(), &["rev-parse", "main"]),
        remote
    );
}

#[test]
fn merge_without_a_parent_on_origin_main_is_refused() {
    let fixture = Diverged::new();
    git_ok(fixture.root(), &["checkout", "-b", "side"]);
    fixture.commit_local(DECISION_LOG, "# Decisions\n- side\n");
    git_ok(fixture.root(), &["checkout", "main"]);
    fixture.commit_local(TASK_TRACE, "# Task trace\n- entry\n");
    git_ok(
        fixture.root(),
        &["merge", "--no-ff", "-m", "local merge", "side"],
    );

    let error = fixture.sync_new_task_state().unwrap_err();

    assert!(error.contains("non-operational or ambiguous"), "{error}");
}

fn assert_combine_refused_without_changes(fixture: &Diverged) {
    let before = fixture.snapshot();
    let remote = git_out(fixture.remote.path(), &["rev-parse", "main"]);

    let message = sync_pull_rebase(fixture.root()).unwrap();

    assert!(message.starts_with("⚠️"), "{message}");
    assert_eq!(fixture.snapshot(), before, "{message}");
    assert_eq!(
        git_out(fixture.remote.path(), &["rev-parse", "main"]),
        remote
    );
    assert!(!fixture.root().join(".git/rebase-merge").exists());
}

#[test]
fn real_conflict_is_refused_without_changes() {
    for dirty in [false, true] {
        let fixture = Diverged::new();
        fixture.advance_remote(TASK_TRACE, "# Remote trace\n");
        fixture.commit_local(TASK_TRACE, "# Local trace\n");
        if dirty {
            fixture.dirty_unrelated_files();
        }
        assert_combine_refused_without_changes(&fixture);
    }
}

#[test]
fn dirty_file_that_the_remote_also_changed_is_refused_without_changes() {
    for kind in ["unstaged", "staged", "deleted", "untracked", "ignored"] {
        let fixture = Diverged::new();
        let rel = if matches!(kind, "untracked" | "ignored") {
            "added.md"
        } else {
            AUTHORED
        };
        if kind == "ignored" {
            write(fixture.root(), ".git/info/exclude", "added.md\n");
        }
        fixture.advance_remote(rel, "reviewed reference\n");
        fixture.commit_local(TASK_TRACE, "# Task trace\n- entry\n");
        match kind {
            "deleted" => fs::remove_file(fixture.root().join(rel)).unwrap(),
            _ => write(fixture.root(), rel, "uncommitted\n"),
        }
        if kind == "staged" {
            git_ok(fixture.root(), &["add", "--", rel]);
        }
        assert_combine_refused_without_changes(&fixture);
        assert_eq!(
            fs::read_to_string(fixture.root().join(rel)).ok().as_deref(),
            (kind != "deleted").then_some("uncommitted\n"),
            "{kind}"
        );
    }
}

#[test]
fn replay_keeps_messages_and_authors_and_drops_an_already_applied_commit() {
    let fixture = Diverged::new();
    fixture.advance_remote(AUTHORED, "reviewed reference\n");
    fixture.advance_remote(DECISION_LOG, "# Decisions\n- both\n");
    fixture.commit_local(DECISION_LOG, "# Decisions\n- both\n");
    write(fixture.root(), TASK_TRACE, "# Task trace\n- entry\n");
    git_ok(fixture.root(), &["add", "--", TASK_TRACE]);
    git_ok(
        fixture.root(),
        &[
            "commit",
            "--author=Ada Writer <ada@example.com>",
            "--date=2020-01-02T03:04:05+0530",
            "-m",
            "sync(ada): subject\n\n#kept body line\nTrailer: é",
        ],
    );
    let shape = "--format=%an%x00%ae%x00%ad%x00%B";
    let before = git_out(fixture.root(), &["log", "-1", "--date=raw", shape]);

    push_with_rebase_retry(fixture.root()).unwrap();

    fixture.assert_combined();
    assert_eq!(
        git_out(fixture.root(), &["log", "-1", "--date=raw", shape]),
        before
    );
    assert_eq!(
        git_out(fixture.root(), &["rev-list", "--count", "HEAD"]).trim(),
        "5",
        "two fixture commits, two reviewed commits and one replayed commit"
    );
}

#[test]
fn head_moved_by_another_writer_is_refused_without_losing_it() {
    let fixture = Diverged::new();
    fixture.diverge_like_the_incident();
    fixture.dirty_unrelated_files();
    git_ok(fixture.root(), &["fetch", "origin", "main"]);
    let plan = sync::replay::plan(fixture.root()).unwrap().unwrap();
    git_ok(fixture.root(), &["commit", "-m", "another writer"]);
    let before = fixture.snapshot();

    let error = sync::replay::apply(fixture.root(), &plan).unwrap_err();

    assert!(error.contains("main changed while combining"), "{error}");
    assert_eq!(fixture.snapshot(), before);
}

#[test]
fn refused_ref_update_restores_the_index_and_files() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Diverged::new();
    fixture.diverge_like_the_incident();
    fixture.dirty_unrelated_files();
    git_ok(fixture.root(), &["fetch", "origin", "main"]);
    let plan = sync::replay::plan(fixture.root()).unwrap().unwrap();
    let hook = fixture.root().join(".git/hooks/reference-transaction");
    fs::write(
        &hook,
        "#!/bin/sh\n[ \"$1\" != prepared ] || ! grep -q refs/heads/main\n",
    )
    .unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    let before = fixture.snapshot();

    let error = sync::replay::apply(fixture.root(), &plan).unwrap_err();

    assert!(error.contains("files were restored"), "{error}");
    assert_eq!(fixture.snapshot(), before);
    assert_eq!(read(fixture.root(), AUTHORED), "reference\n");
}

#[test]
fn pre_rebase_hook_keeps_the_ordinary_rebase_route() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Diverged::new();
    fixture.diverge_like_the_incident();
    let hook = fixture.root().join(".git/hooks/pre-rebase");
    fs::write(&hook, "#!/bin/sh\ntouch .git/pre-rebase-ran\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();

    sync_pull_rebase(fixture.root()).unwrap();

    fixture.assert_combined();
    assert!(fixture.root().join(".git/pre-rebase-ran").exists());
}

#[test]
fn every_path_has_the_class_the_publication_helper_also_reads() {
    let table: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../tools/pivan-harness/tests/fixtures/git-sync-path-policy-v1.json"
    ))
    .unwrap();
    for case in table["cases"].as_array().unwrap() {
        let path = case["path"].as_str().unwrap();
        let expected = match case["class"].as_str().unwrap() {
            "state" => PathClass::State,
            "status-only" => PathClass::EpicStatus,
            "authored" => PathClass::Authored,
            "other" => PathClass::Other,
            class => unreachable!("unknown class {class}"),
        };
        assert_eq!(path_class(path), expected, "{path}");
        assert_eq!(
            is_operational_state_path(path),
            expected != PathClass::Other,
            "{path}"
        );
    }
}

#[test]
fn intent_to_add_entry_survives_combining() {
    let fixture = Diverged::new();
    fixture.diverge_like_the_incident();
    write(fixture.root(), "intended.txt", "intended\n");
    git_ok(fixture.root(), &["add", "--intent-to-add", "intended.txt"]);
    let before = fixture.snapshot().2;

    sync_pull_rebase(fixture.root()).unwrap();

    fixture.assert_combined();
    assert_eq!(fixture.snapshot().2, before);
    assert_eq!(read(fixture.root(), "intended.txt"), "intended\n");
}
