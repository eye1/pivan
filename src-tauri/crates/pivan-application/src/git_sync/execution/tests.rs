//! Ordered observations/effects supplement the real native Git fixtures.
use super::*;
use std::cell::RefCell;
use std::collections::VecDeque;

pub(super) enum Reply {
    Unit,
    Text(String),
    OptionalText(Option<String>),
    Root(Option<PathBuf>),
    Paths(Vec<String>),
    Set(HashSet<String>),
    Count(u32),
    Bool(bool),
    Facts(WorkspaceSyncState),
    Continuation(RebaseContinuation),
    AheadDetails(Vec<AheadCommit>),
}
type Step = (&'static str, Result<Reply, String>);
struct Script {
    steps: RefCell<VecDeque<Step>>,
    staged: RefCell<Vec<Vec<String>>>,
}
impl Script {
    fn new(steps: Vec<Step>) -> Self {
        Self {
            steps: RefCell::new(steps.into()),
            staged: RefCell::new(Vec::new()),
        }
    }
    fn next(&self, name: &str) -> Result<Reply, String> {
        let (expected, reply) = self
            .steps
            .borrow_mut()
            .pop_front()
            .expect("unexpected effect");
        assert_eq!(name, expected, "safety-critical effect order");
        reply
    }
    fn finish(&self) {
        assert!(self.steps.borrow().is_empty(), "unfinished effects");
    }
}
fn ok(name: &'static str, reply: Reply) -> Step {
    (name, Ok(reply))
}
fn fail(name: &'static str) -> Step {
    (name, Err(format!("failed {name}")))
}
fn paths(values: &[&str]) -> Reply {
    Reply::Paths(values.iter().map(|s| s.to_string()).collect())
}
fn text(value: &str) -> Reply {
    Reply::Text(value.to_string())
}
fn root() -> &'static Path {
    Path::new("/disposable")
}

impl WorkspacePaths for Script {
    fn resolve_git_root(&self, _root: &Path) -> Result<Option<PathBuf>, String> {
        match self.next("resolve_git_root")? {
            Reply::Root(value) => Ok(value),
            _ => panic!("wrong reply for resolve_git_root"),
        }
    }
    fn pending_repo_relative_paths(
        &self,
        _workspace: &Path,
        _root: &Path,
        _paths: &[String],
    ) -> HashSet<String> {
        match self
            .next("pending_repo_relative_paths")
            .expect("infallible observation")
        {
            Reply::Set(value) => value,
            _ => panic!("wrong reply for pending_repo_relative_paths"),
        }
    }
    fn filter_task_locks_without_root_checklist(
        &self,
        _root: &Path,
        _paths: Vec<String>,
    ) -> Vec<String> {
        match self
            .next("filter_task_locks_without_root_checklist")
            .expect("infallible observation")
        {
            Reply::Paths(value) => value,
            _ => panic!("wrong reply for filter_task_locks_without_root_checklist"),
        }
    }
}
impl GitMutation for Script {
    fn workspace_sync_state(&self, _root: &Path) -> Result<WorkspaceSyncState, String> {
        match self.next("workspace_sync_state")? {
            Reply::Facts(value) => Ok(value),
            _ => panic!("wrong reply for workspace_sync_state"),
        }
    }
    fn workspace_status_lines(&self, _root: &Path) -> Result<Vec<String>, String> {
        match self.next("workspace_status_lines")? {
            Reply::Paths(value) => Ok(value),
            _ => panic!("wrong reply for workspace_status_lines"),
        }
    }
    fn current_branch(&self, _root: &Path) -> Result<Option<String>, String> {
        match self.next("current_branch")? {
            Reply::OptionalText(value) => Ok(value),
            _ => panic!("wrong reply for current_branch"),
        }
    }
    fn remote_changed_paths_since_head(&self, _root: &Path) -> Result<HashSet<String>, String> {
        match self.next("remote_changed_paths_since_head")? {
            Reply::Set(value) => Ok(value),
            _ => panic!("wrong reply for remote_changed_paths_since_head"),
        }
    }
    fn epic_status_dirty_diff_is_status_only(
        &self,
        _root: &Path,
        _path: &str,
    ) -> Result<bool, String> {
        match self.next("epic_status_dirty_diff_is_status_only")? {
            Reply::Bool(value) => Ok(value),
            _ => panic!("wrong reply for epic_status_dirty_diff_is_status_only"),
        }
    }
    fn epic_status_commit_diff_is_status_only(
        &self,
        _root: &Path,
        _path: &str,
    ) -> Result<bool, String> {
        match self.next("epic_status_commit_diff_is_status_only")? {
            Reply::Bool(value) => Ok(value),
            _ => panic!("wrong reply for epic_status_commit_diff_is_status_only"),
        }
    }
    fn checkout_head(&self, _root: &Path, _paths: &[String]) -> Result<(), String> {
        match self.next("checkout_head")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for checkout_head"),
        }
    }
    fn checkout_ours(&self, _root: &Path, _paths: &[String]) -> Result<(), String> {
        match self.next("checkout_ours")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for checkout_ours"),
        }
    }
    fn git_add_paths(&self, _root: &Path, _paths: &[String]) -> Result<(), String> {
        self.staged.borrow_mut().push(_paths.to_vec());
        match self.next("git_add_paths")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for git_add_paths"),
        }
    }
    fn has_staged_changes(&self, _root: &Path) -> Result<bool, String> {
        match self.next("has_staged_changes")? {
            Reply::Bool(value) => Ok(value),
            _ => panic!("wrong reply for has_staged_changes"),
        }
    }
    fn unpushed_commit_count(&self, _root: &Path) -> Result<u32, String> {
        match self.next("unpushed_commit_count")? {
            Reply::Count(value) => Ok(value),
            _ => panic!("wrong reply for unpushed_commit_count"),
        }
    }
    fn sync_commit_message(&self, _root: &Path, _reason: &str) -> String {
        match self
            .next("sync_commit_message")
            .expect("infallible observation")
        {
            Reply::Text(value) => value,
            _ => panic!("wrong reply for sync_commit_message"),
        }
    }
    fn is_rebase_in_progress(&self, _root: &Path) -> Result<bool, String> {
        match self.next("is_rebase_in_progress")? {
            Reply::Bool(value) => Ok(value),
            _ => panic!("wrong reply for is_rebase_in_progress"),
        }
    }
    fn unmerged_paths(&self, _root: &Path) -> Result<Vec<String>, String> {
        match self.next("unmerged_paths")? {
            Reply::Paths(value) => Ok(value),
            _ => panic!("wrong reply for unmerged_paths"),
        }
    }
    fn fetch_main(&self, _root: &Path) -> Result<(), String> {
        match self.next("fetch_main")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for fetch_main"),
        }
    }
    fn fast_forward_main(&self, _root: &Path) -> Result<(), String> {
        match self.next("fast_forward_main")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for fast_forward_main"),
        }
    }
    fn push_main(&self, _root: &Path) -> Result<(), String> {
        match self.next("push_main")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for push_main"),
        }
    }
    fn pull_rebase_main(&self, _root: &Path) -> Result<(), String> {
        match self.next("pull_rebase_main")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for pull_rebase_main"),
        }
    }
    fn abort_rebase(&self, _root: &Path) -> Result<(), String> {
        match self.next("abort_rebase")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for abort_rebase"),
        }
    }
    fn skip_rebase(&self, _root: &Path) -> Result<(), String> {
        match self.next("skip_rebase")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for skip_rebase"),
        }
    }
    fn commit_index(&self, _root: &Path, _message: &str) -> Result<(), String> {
        match self.next("commit_index")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for commit_index"),
        }
    }
    fn head_revision(&self, _root: &Path) -> Result<String, String> {
        match self.next("head_revision")? {
            Reply::Text(value) => Ok(value),
            _ => panic!("wrong reply for head_revision"),
        }
    }
    fn main_revision(&self, _root: &Path) -> Result<String, String> {
        match self.next("main_revision")? {
            Reply::Text(value) => Ok(value),
            _ => panic!("wrong reply for main_revision"),
        }
    }
    fn local_ahead_details(&self, _root: &Path) -> Result<Vec<AheadCommit>, String> {
        match self.next("local_ahead_details")? {
            Reply::AheadDetails(value) => Ok(value),
            _ => panic!("wrong reply for local_ahead_details"),
        }
    }
    fn local_ahead_paths(&self, _root: &Path) -> Result<String, String> {
        match self.next("local_ahead_paths")? {
            Reply::Text(value) => Ok(value),
            _ => panic!("wrong reply for local_ahead_paths"),
        }
    }
    fn continue_rebase(&self, _root: &Path) -> Result<RebaseContinuation, String> {
        match self.next("continue_rebase")? {
            Reply::Continuation(value) => Ok(value),
            _ => panic!("wrong reply for continue_rebase"),
        }
    }
}
impl SummaryWorkspace for Script {
    fn epics_with_tasks(&self, _root: &Path) -> Result<Vec<String>, String> {
        match self.next("epics_with_tasks")? {
            Reply::Paths(value) => Ok(value),
            _ => panic!("wrong reply for epics_with_tasks"),
        }
    }
    fn first_task_id_for_epic(&self, _root: &Path, _epic: &str) -> Result<String, String> {
        match self.next("first_task_id_for_epic")? {
            Reply::Text(value) => Ok(value),
            _ => panic!("wrong reply for first_task_id_for_epic"),
        }
    }
    fn task_ids_for_epic(&self, _root: &Path, _epic: &str) -> Result<Vec<String>, String> {
        match self.next("task_ids_for_epic")? {
            Reply::Paths(value) => Ok(value),
            _ => panic!("wrong reply for task_ids_for_epic"),
        }
    }
    fn run_sync_progress(&self, _root: &Path, _epic: &str, _task: &str) -> Result<(), String> {
        match self.next("run_sync_progress")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for run_sync_progress"),
        }
    }
    fn epic_status_conflict_slug(
        &self,
        _root: &Path,
        _path: &str,
    ) -> Result<Option<String>, String> {
        match self.next("epic_status_conflict_slug")? {
            Reply::OptionalText(value) => Ok(value),
            _ => panic!("wrong reply for epic_status_conflict_slug"),
        }
    }
    fn path_exists(&self, _root: &Path, _path: &str) -> bool {
        match self.next("path_exists").expect("infallible observation") {
            Reply::Bool(value) => value,
            _ => panic!("wrong reply for path_exists"),
        }
    }
    fn ensure_generated_summary_paths_marker_free(
        &self,
        _root: &Path,
        _paths: &[String],
    ) -> Result<(), String> {
        match self.next("ensure_generated_summary_paths_marker_free")? {
            Reply::Unit => Ok(()),
            _ => panic!("wrong reply for ensure_generated_summary_paths_marker_free"),
        }
    }
}

// Deliberately implements neither GitMutation nor WorkspacePaths. If any of
// these consumers regains the composite bound, these tests fail to compile.
#[derive(Default)]
struct SummariesOnly {
    regenerated: RefCell<Vec<(String, String)>>,
}
impl SummaryWorkspace for SummariesOnly {
    fn epics_with_tasks(&self, _root: &Path) -> Result<Vec<String>, String> {
        Ok(vec!["E0001-example".into()])
    }
    fn first_task_id_for_epic(&self, _root: &Path, epic: &str) -> Result<String, String> {
        assert_eq!(epic, "E0001-example");
        Ok("T0001".into())
    }
    fn task_ids_for_epic(&self, _root: &Path, epic: &str) -> Result<Vec<String>, String> {
        assert_eq!(epic, "E0001-example");
        Ok(vec!["T0002".into(), "T0001".into()])
    }
    fn run_sync_progress(&self, _root: &Path, epic: &str, task: &str) -> Result<(), String> {
        self.regenerated
            .borrow_mut()
            .push((epic.into(), task.into()));
        Ok(())
    }
    fn epic_status_conflict_slug(
        &self,
        _root: &Path,
        path: &str,
    ) -> Result<Option<String>, String> {
        Ok((path == "epics/E0001-example/epic.md").then(|| "E0001-example".into()))
    }
    fn path_exists(&self, _root: &Path, _path: &str) -> bool {
        panic!("classification/target discovery/regeneration must not check staging paths")
    }
    fn ensure_generated_summary_paths_marker_free(
        &self,
        _root: &Path,
        _paths: &[String],
    ) -> Result<(), String> {
        panic!("marker validation belongs to conflict-set staging")
    }
}

#[test]
fn summary_classification_and_targets_need_no_git_or_workspace_paths() {
    let summaries = SummariesOnly::default();
    let plan = classify_generated_conflicts(
        &summaries,
        root(),
        &[
            "README.md".into(),
            "epics/E0001-example/INDEX.md".into(),
            "epics/E0001-example/epic.md".into(),
            "authored.md".into(),
        ],
    )
    .unwrap();
    assert_eq!(plan.unsafe_paths, ["authored.md"]);
    assert_eq!(plan.safe_paths.len(), 3);
    assert_eq!(
        build_generated_sync_targets(&summaries, root(), &plan).unwrap(),
        BTreeSet::from([
            ("E0001-example".into(), "T0001".into()),
            ("E0001-example".into(), "T0002".into()),
        ]),
    );
    assert!(summaries.regenerated.borrow().is_empty());
}

#[test]
fn summary_regeneration_needs_no_git_or_workspace_paths() {
    let summaries = SummariesOnly::default();
    let mut report = GeneratedConflictResolution::default();
    regenerate_generated_summary_paths(
        &summaries,
        root(),
        &[
            "README.md".into(),
            "epics/E0001-example/INDEX.md".into(),
            "epics/E0001-example/epic.md".into(),
        ],
        &mut report,
    )
    .unwrap();
    assert_eq!(
        *summaries.regenerated.borrow(),
        [
            ("E0001-example".into(), "T0001".into()),
            ("E0001-example".into(), "T0002".into()),
        ]
    );
    assert_eq!(
        report.commands,
        [
            "pivan-harness sync-progress E0001-example T0001",
            "pivan-harness sync-progress E0001-example T0002",
        ]
    );
    assert_eq!(
        regenerate_generated_summary_paths(&summaries, root(), &[], &mut report).unwrap_err(),
        "no task checklists found to regenerate generated summary files",
    );
    assert_eq!(summaries.regenerated.borrow().len(), 2);
}

#[test]
fn git_only_consumers_do_not_require_summary_or_path_roles() {
    // This generic body is checked with only GitMutation, regardless of the
    // concrete script's additional implementations at the call site.
    fn exercise(effects: &impl GitMutation) {
        assert!(is_dirty_regenerable_generated_summary_path(
            effects,
            root(),
            "epics/E0001-example/epic.md"
        )
        .unwrap());
        assert!(
            is_operational_local_ahead_path(effects, root(), "epics/E0001-example/epic.md")
                .unwrap()
        );
        assert_eq!(
            classify_local_ahead_commits(effects, root()).unwrap(),
            LocalAheadClassification::default()
        );
        assert_eq!(
            commit_selected_workspace_paths(effects, root(), &["README.md".into()]).unwrap(),
            1
        );
    }
    let script = Script::new(vec![
        ok("epic_status_dirty_diff_is_status_only", Reply::Bool(true)),
        ok("epic_status_commit_diff_is_status_only", Reply::Bool(true)),
        ok("unpushed_commit_count", Reply::Count(0)),
        ok("git_add_paths", Reply::Unit),
        ok("has_staged_changes", Reply::Bool(true)),
        ok("sync_commit_message", text("sync")),
        ok("commit_index", Reply::Unit),
    ]);
    exercise(&script);
    script.finish();
}

#[test]
fn fetch_failure_stops_before_observation_and_post_fetch_branch_is_authoritative() {
    let script = Script::new(vec![
        ok("resolve_git_root", Reply::Root(Some(root().into()))),
        fail("fetch_main"),
    ]);
    assert_eq!(
        sync_pull_rebase(&script, root()),
        Err("failed fetch_main".into())
    );
    script.finish();

    // A branch observed only after fetch must refuse before any mutation.
    let script = Script::new(vec![
        ok("resolve_git_root", Reply::Root(Some(root().into()))),
        ok("fetch_main", Reply::Unit),
        ok(
            "workspace_sync_state",
            Reply::Facts(WorkspaceSyncState {
                branch: Some("feature-now".into()),
                ahead: 0,
                behind: 1,
            }),
        ),
        ok("workspace_status_lines", paths(&[" M authored.md"])),
    ]);
    let outcome = sync_pull_rebase(&script, root()).unwrap();
    assert!(outcome.contains("not on `main`"));
    assert!(outcome.contains("feature-now"));
    script.finish();
}

#[test]
fn push_retry_is_bounded_and_fetch_failure_does_not_replace_last_push_error() {
    let script = Script::new(vec![
        fail("push_main"),
        fail("fetch_main"),
        ok("pull_rebase_main", Reply::Unit),
        fail("push_main"),
        ok("fetch_main", Reply::Unit),
        ok("pull_rebase_main", Reply::Unit),
        fail("push_main"),
    ]);
    assert_eq!(
        push_with_rebase_retry(&script, root()).unwrap_err(),
        "failed push_main"
    );
    script.finish();
}

#[test]
fn failed_pull_without_rebase_aborts_best_effort_and_keeps_pull_error() {
    let script = Script::new(vec![
        fail("push_main"),
        ok("fetch_main", Reply::Unit),
        fail("pull_rebase_main"),
        ok("is_rebase_in_progress", Reply::Bool(false)),
        fail("abort_rebase"),
    ]);
    assert_eq!(
        push_with_rebase_retry(&script, root()).unwrap_err(),
        "failed pull_rebase_main"
    );
    script.finish();
}

#[test]
fn mixed_authored_conflicts_abort_without_checkout_regeneration_or_staging() {
    let script = Script::new(vec![
        fail("push_main"),
        ok("fetch_main", Reply::Unit),
        fail("pull_rebase_main"),
        ok("is_rebase_in_progress", Reply::Bool(true)),
        ok("unmerged_paths", paths(&["README.md", "authored.md"])),
        ok("epic_status_conflict_slug", Reply::OptionalText(None)),
        ok("abort_rebase", Reply::Unit),
    ]);
    let error = push_with_rebase_retry(&script, root()).unwrap_err();
    assert!(error
        .starts_with("failed pull_rebase_main\nGenerated summary conflict autoresolver stopped:"));
    assert!(error.contains("unsafe or ambiguous conflicts remain: authored.md"));
    assert!(script.staged.borrow().is_empty());
    script.finish();
}

fn regeneration_prefix() -> Vec<Step> {
    vec![
        ok("checkout_ours", Reply::Unit),
        ok("epics_with_tasks", paths(&["E0001-demo"])),
        ok("first_task_id_for_epic", text("T0001")),
    ]
}

#[test]
fn failed_regeneration_or_marker_guard_cannot_stage_any_path() {
    for failure in [
        "run_sync_progress",
        "ensure_generated_summary_paths_marker_free",
    ] {
        let mut steps = regeneration_prefix();
        if failure == "run_sync_progress" {
            steps.push(fail(failure));
        } else {
            steps.extend([
                ok("run_sync_progress", Reply::Unit),
                ok("path_exists", Reply::Bool(true)),
                ok("path_exists", Reply::Bool(true)),
                ok("path_exists", Reply::Bool(true)),
                fail(failure),
            ]);
        }
        let script = Script::new(steps);
        let error = resolve_generated_summary_conflict_set(&script, root(), &["README.md".into()])
            .unwrap_err();
        assert_eq!(error, format!("failed {failure}"));
        assert!(script.staged.borrow().is_empty());
        script.finish();
    }
}

#[test]
fn successful_regeneration_stages_only_existing_generated_paths_after_marker_guard() {
    let mut steps = regeneration_prefix();
    steps.extend([
        ok("run_sync_progress", Reply::Unit),
        ok("path_exists", Reply::Bool(true)),
        ok("path_exists", Reply::Bool(true)),
        ok("path_exists", Reply::Bool(false)),
        ok("ensure_generated_summary_paths_marker_free", Reply::Unit),
        ok("git_add_paths", Reply::Unit),
        ok("unmerged_paths", paths(&[])),
    ]);
    let script = Script::new(steps);
    let report =
        resolve_generated_summary_conflict_set(&script, root(), &["README.md".into()]).unwrap();
    assert_eq!(
        *script.staged.borrow(),
        vec![vec![
            "README.md".to_string(),
            "epics/E0001-demo/INDEX.md".to_string()
        ]]
    );
    assert!(report.summary().contains("no unmerged paths remain"));
    script.finish();
}

#[test]
fn operational_alignment_reobserves_requested_status_before_staging() {
    let script = Script::new(vec![
        ok("current_branch", Reply::OptionalText(Some("main".into()))),
        ok("fetch_main", Reply::Unit),
        ok("unpushed_commit_count", Reply::Count(0)),
        ok("head_revision", text("same")),
        ok("main_revision", text("same")),
        // Requested README changed back to HEAD before execution. Never stage it.
        ok("workspace_status_lines", paths(&[" M authored.md"])),
        ok("filter_task_locks_without_root_checklist", paths(&[])),
        ok("unpushed_commit_count", Reply::Count(0)),
    ]);
    assert_eq!(
        sync_operational_state_paths_from_primary_main(
            &script,
            root(),
            &["README.md".into()],
            "test"
        )
        .unwrap(),
        "Operational state already matches main; nothing to push."
    );
    assert!(script.staged.borrow().is_empty());
    script.finish();
}

#[test]
fn local_ahead_refusal_uses_actual_paths_before_any_rebase() {
    let script = Script::new(vec![
        ok("resolve_git_root", Reply::Root(Some(root().into()))),
        ok("fetch_main", Reply::Unit),
        ok(
            "workspace_sync_state",
            Reply::Facts(WorkspaceSyncState {
                branch: Some("main".into()),
                ahead: 1,
                behind: 1,
            }),
        ),
        ok("workspace_status_lines", paths(&[])),
        ok("unpushed_commit_count", Reply::Count(1)),
        ok("local_ahead_paths", text("README.md\nauthored.md\n")),
        ok(
            "local_ahead_details",
            Reply::AheadDetails(vec![AheadCommit {
                revision: "0123456789abcdef".into(),
                subject: "actual authored commit".into(),
                paths: vec![AheadPath {
                    path: "authored.md".into(),
                    owner: None,
                }],
            }]),
        ),
    ]);
    assert!(sync_pull_rebase(&script, root())
        .unwrap()
        .contains("ambiguous path(s): \"authored.md\""));
    script.finish();
}

#[test]
fn blocker_context_bounds_escapes_and_projects_observed_multiple_and_unknown_owners() {
    let mut paths = vec![
        AheadPath {
            path: "epics/E0009-research/T0006-input/content/line\nbreak.md".into(),
            owner: Some("E0009/T0006".into()),
        },
        AheadPath {
            path: "epics/E0005-pivan/T1402-sync/content/input.md".into(),
            owner: Some("E0005/T1402".into()),
        },
        AheadPath {
            path: "authored.md".into(),
            owner: None,
        },
    ];
    paths.extend((0..20).map(|i| AheadPath {
        path: format!("unknown-{i}.md"),
        owner: None,
    }));
    let script = Script::new(vec![ok(
        "local_ahead_details",
        Reply::AheadDetails(vec![AheadCommit {
            revision: "0123456789abcdef".into(),
            subject: format!("misleading T1401 title\n{}", "x".repeat(500)),
            paths,
        }]),
    )]);
    let context = ahead_blocker_context(&script, root());
    assert!(context.contains("owner \"E0009/T0006\""));
    assert!(context.contains("owner \"E0005/T1402\""));
    assert!(context.contains("owner \"unknown/non-task\""));
    assert!(!context.contains("owner \"E0005/T1401\""));
    assert!(context.contains("line\\nbreak.md") && !context.contains('\n'));
    assert!(context.contains("additional paths/owners omitted"));
    assert!(context.len() < 2500);
    script.finish();
    let unavailable = Script::new(vec![fail("local_ahead_details")]);
    assert!(ahead_blocker_context(&unavailable, root()).contains("details unavailable"));
    unavailable.finish();
}

#[test]
fn dirty_recovery_failure_preserves_partial_restore_but_does_not_commit_or_push() {
    let script = Script::new(vec![
        ok(
            "remote_changed_paths_since_head",
            Reply::Set(HashSet::new()),
        ),
        ok("checkout_head", Reply::Unit),
        fail("fast_forward_main"),
    ]);
    assert_eq!(
        resolve_dirty_generated_summary_fast_forward(&script, root(), &[" M README.md".into()])
            .unwrap_err(),
        "failed fast_forward_main"
    );
    script.finish();
}

#[test]
fn rebase_continue_failure_and_empty_skip_keep_original_outcomes() {
    for empty in [false, true] {
        let mut steps = vec![
            ok("is_rebase_in_progress", Reply::Bool(true)),
            ok("unmerged_paths", paths(&[])),
            ok("is_rebase_in_progress", Reply::Bool(true)),
            ok(
                "continue_rebase",
                Reply::Continuation(RebaseContinuation {
                    success: false,
                    output: if empty {
                        "No changes"
                    } else {
                        "unexpected failure"
                    }
                    .into(),
                }),
            ),
            ok("unmerged_paths", paths(&[])),
        ];
        if empty {
            steps.extend([
                ok("skip_rebase", Reply::Unit),
                ok("unmerged_paths", paths(&[])),
                ok("is_rebase_in_progress", Reply::Bool(false)),
                ok("is_rebase_in_progress", Reply::Bool(false)),
            ]);
        }
        let script = Script::new(steps);
        let result = resolve_generated_summary_rebase_conflicts(&script, root());
        if empty {
            assert!(result.unwrap().is_none());
        } else {
            assert_eq!(result.unwrap_err(), "git rebase --continue failed after generated conflict regeneration: unexpected failure");
        }
        script.finish();
    }
}

#[test]
fn generated_rebase_iteration_limit_is_twenty() {
    let mut steps = vec![ok("is_rebase_in_progress", Reply::Bool(true))];
    for _ in 0..20 {
        steps.extend([
            ok("unmerged_paths", paths(&[])),
            ok("is_rebase_in_progress", Reply::Bool(true)),
            ok(
                "continue_rebase",
                Reply::Continuation(RebaseContinuation {
                    success: true,
                    output: String::new(),
                }),
            ),
        ]);
    }
    steps.push(ok("is_rebase_in_progress", Reply::Bool(true)));
    let script = Script::new(steps);
    assert_eq!(
        resolve_generated_summary_rebase_conflicts(&script, root()).unwrap_err(),
        "rebase still in progress after generated conflict resolver iteration limit"
    );
    script.finish();
}
