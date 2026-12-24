use super::repo_scan::{
    discover_git_repo_candidates, enclosing_git_root, git_entry_root, scan_git_status_from_root,
    NativeCatalog,
};
use super::status::{unmerged_status_paths, workspace_status};
use super::sync::{
    commit_and_push_workspace, filter_task_locks_without_root_checklist, is_rebase_in_progress,
    pending_repo_relative_paths, sync_pull_rebase, task_dir_from_lock_path, unmerged_paths,
    workspace_changes,
};
use super::*;
use pivan_application::git_sync::execution::{self, WorkspaceChange};
use pivan_domain::git_inspection::{GitRepoCandidate, GitRootKind};
use tempfile::TempDir;

#[test]
fn workspace_status_refuses_invalid_or_incomplete_records() {
    assert!(workspace_status("M界 path\0".as_bytes()).is_err());
    assert!(workspace_status(b" M \0").is_err());
    assert!(workspace_status(b"R  destination.md\0").is_err());
    assert!(workspace_status(b"?? invalid-\xff.md\0").is_err());
}

fn modified(path: &str) -> WorkspaceChange {
    WorkspaceChange {
        code: "M".into(),
        path: path.into(),
        old_path: None,
    }
}

#[test]
fn unmerged_status_paths_skip_mid_character_status() {
    assert_eq!(unmerged_status_paths("U界 path\0UU café.md\0"), ["café.md"]);
}

#[test]
fn unmerged_status_paths_skip_mid_character_path_boundary() {
    assert_eq!(unmerged_status_paths("UUé path\0UU café.md\0"), ["café.md"]);
}

#[test]
fn redirected_git_environment_refuses_at_command_owner() {
    let _env = crate::test_support::env_guard();
    let workspace = init_workspace(false);
    let before = fs::read(workspace.path().join(".git/index")).unwrap();
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
    ] {
        let _redirect = crate::test_support::EnvVarGuard::set(key, "/not-selected");
        assert!(run_git_output(workspace.path(), ["status"])
            .unwrap_err()
            .contains(key));
        assert!(run_git_command(workspace.path(), ["add", "-A"])
            .unwrap_err()
            .contains(key));
        assert!(
            run_git_command_dynamic(workspace.path(), &["add".into(), "-A".into()])
                .unwrap_err()
                .contains(key)
        );
        assert_eq!(
            fs::read(workspace.path().join(".git/index")).unwrap(),
            before
        );
    }
}

#[test]
fn test_manual_reports_read_unlocked_immutable_commit_after_other_writer() {
    use pivan_application::git_sync::manual::ManualCommit;
    let _env = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let _remote = attach_bare_origin(workspace.path());
    fs::write(workspace.path().join("README.md"), "first writer\n").unwrap();
    let adapter = sync::NativeManual::new(workspace.path()).unwrap();
    assert!(GIT_SYNC_LOCK.try_lock().is_err());
    assert!(matches!(
        creation_mutation_guard(workspace.path(), false).unwrap(),
        Admission::Busy(mutation_lock::Resource::GitMutation)
    ));
    adapter.stage_all(workspace.path()).unwrap();
    adapter
        .commit_all(workspace.path(), "first writer")
        .unwrap();
    adapter.push_default(workspace.path()).unwrap();
    assert!(
        GIT_SYNC_LOCK.try_lock().is_ok(),
        "report reads release the app-local owner"
    );
    assert!(matches!(
        creation_mutation_guard(workspace.path(), false).unwrap(),
        Admission::Held(_)
    ));
    let expected = run_git(workspace.path(), ["rev-parse", "--short", "HEAD"]).unwrap();
    fs::write(workspace.path().join("README.md"), "second writer\n").unwrap();
    run_git_command(workspace.path(), ["add", "README.md"]).unwrap();
    run_git_command(workspace.path(), ["commit", "-m", "second writer"]).unwrap();
    assert_eq!(adapter.short_head(workspace.path()).unwrap(), expected);
    assert_eq!(
        adapter.subject(workspace.path()).unwrap().trim(),
        "first writer"
    );
    assert!(
        adapter.stage_all(workspace.path()).is_err(),
        "finished adapter cannot regain mutation authority"
    );
}

#[test]
fn test_inspection_story_preserves_refs_index_and_authored_bytes() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let repo = init_nested_repo(workspace.path(), "inspection");
    let worktree = pivan_worktrees_root().unwrap().join("inspection/feature");
    fs::create_dir_all(worktree.parent().unwrap()).unwrap();
    git_ok(
        &repo,
        &[
            "worktree",
            "add",
            "-b",
            "feature",
            worktree.to_str().unwrap(),
        ],
    );
    let file = repo.join("src/main.ts");
    fs::write(&file, "staged\n").unwrap();
    git_ok(&repo, &["add", "src/main.ts"]);
    fs::write(&file, "unstaged\n").unwrap();
    let deleted = worktree.join("src/main.ts");
    fs::remove_file(&deleted).unwrap();
    let snapshot = |root: &Path| {
        (
            run_git(root, ["show-ref"]).unwrap(),
            run_git(root, ["ls-files", "--stage"]).unwrap(),
            run_git(root, ["rev-parse", "HEAD"]).unwrap(),
        )
    };
    let before = [
        snapshot(workspace.path()),
        snapshot(&repo),
        snapshot(&worktree),
    ];
    let statuses = list_all_git_changes(true).unwrap();
    assert_eq!(statuses.len(), 3);
    let wire = serde_json::to_value(&statuses).unwrap();
    let clone = wire
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["rootKind"] == "canonical-clone")
        .unwrap();
    assert_eq!(clone["branch"], "main");
    assert_eq!(clone["upstream"], serde_json::Value::Null);
    assert_eq!(clone["aheadBy"], serde_json::Value::Null);
    assert_eq!(clone["files"][0]["status"], "MM");
    assert_eq!(
        clone["files"][0]["repoRelativePath"],
        "inspection/src/main.ts"
    );
    check_inspection_file_reads(&file, &deleted, &repo);
    assert_eq!(
        before,
        [
            snapshot(workspace.path()),
            snapshot(&repo),
            snapshot(&worktree)
        ]
    );
    assert_eq!(fs::read(&file).unwrap(), b"unstaged\n");
    assert!(!deleted.exists());
    assert_eq!(list_all_git_changes(false).unwrap().len(), 2);
}

#[cfg(test)]
fn check_inspection_file_reads(file: &Path, deleted: &Path, repo: &Path) {
    assert_eq!(
        read_git_head_file(file.display().to_string()).unwrap(),
        Some("console.log('clean');\n".into())
    );
    assert_eq!(
        read_git_working_tree_file(file.display().to_string()).unwrap(),
        "unstaged\n"
    );
    assert_eq!(
        read_git_head_file(deleted.display().to_string()).unwrap(),
        Some("console.log('clean');\n".into())
    );
    assert!(read_git_working_tree_file(deleted.display().to_string())
        .unwrap_err()
        .contains("Not a file"));
    assert_eq!(
        read_git_head_file(repo.join("missing/new.txt").display().to_string()).unwrap(),
        None
    );
    let binary = repo.join("binary");
    fs::write(&binary, b"\0binary").unwrap();
    assert_eq!(
        read_git_working_tree_file(binary.display().to_string()).unwrap_err(),
        "Unsupported binary Git preview"
    );
    let invalid = repo.join("invalid");
    fs::write(&invalid, [0xff]).unwrap();
    assert_eq!(
        read_git_working_tree_file(invalid.display().to_string()).unwrap_err(),
        "Unsupported binary Git preview"
    );
    let large = repo.join("large");
    fs::File::create(&large)
        .unwrap()
        .set_len(MAX_FILE_SIZE + 1)
        .unwrap();
    assert!(read_git_working_tree_file(large.display().to_string())
        .unwrap_err()
        .starts_with("File too large"));
}

#[test]
fn test_git_diff_reads_modified_new_and_deleted_app_support_files() {
    let home = tempfile::tempdir().unwrap();
    let workspace = home.path().join("workspace");
    fs::create_dir_all(&workspace).unwrap();
    let worktrees_root = home
        .path()
        .join("Library/Application Support/com.pivan.app/worktrees");
    let repo = init_repo_with_src(
        &worktrees_root.join("repohub-gui/task with spaces"),
        "src/modified.txt",
        "before\n",
    );
    let modified = repo.join("src/modified.txt");
    fs::write(&modified, "after\n").unwrap();

    assert_eq!(
        read_git_head_file_from_roots(
            &workspace,
            Some(&worktrees_root),
            modified.to_str().unwrap(),
        )
        .unwrap(),
        Some("before\n".to_string())
    );
    assert_eq!(
        read_git_working_tree_file_from_roots(
            &workspace,
            Some(&worktrees_root),
            modified.to_str().unwrap(),
        )
        .unwrap(),
        "after\n"
    );

    let new_file = repo.join("src/new.txt");
    fs::write(&new_file, "new\n").unwrap();
    assert_eq!(
        read_git_head_file_from_roots(
            &workspace,
            Some(&worktrees_root),
            new_file.to_str().unwrap(),
        )
        .unwrap(),
        None
    );
    assert_eq!(
        read_git_working_tree_file_from_roots(
            &workspace,
            Some(&worktrees_root),
            new_file.to_str().unwrap(),
        )
        .unwrap(),
        "new\n"
    );

    fs::remove_file(&modified).unwrap();
    assert_eq!(
        read_git_head_file_from_roots(
            &workspace,
            Some(&worktrees_root),
            modified.to_str().unwrap(),
        )
        .unwrap(),
        Some("before\n".to_string())
    );
    assert!(read_git_working_tree_file_from_roots(
        &workspace,
        Some(&worktrees_root),
        modified.to_str().unwrap(),
    )
    .unwrap_err()
    .contains("Not a file"));
}

#[test]
fn test_git_diff_reads_workspace_and_app_worktree_files() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let worktree = init_feature_worktree_repo(workspace.path(), "repohub-gui", "legacy");
    let worktrees_root = pivan_worktrees_root().unwrap();
    let workspace_file = workspace.path().join("README.md");
    let worktree_file = worktree.join("src/App.tsx");

    assert_eq!(
        read_git_working_tree_file_from_roots(
            workspace.path(),
            None,
            workspace_file.to_str().unwrap(),
        )
        .unwrap(),
        "workspace\n"
    );
    assert_eq!(
        read_git_working_tree_file_from_roots(
            workspace.path(),
            Some(&worktrees_root),
            worktree_file.to_str().unwrap(),
        )
        .unwrap(),
        "export const clean = true;\n"
    );
}

#[test]
fn test_git_diff_reads_external_canonical_repository_files() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = home.path().join("workspace");
    fs::create_dir_all(&workspace).unwrap();
    let repositories_root = pivan_repositories_root().unwrap();
    let repo = init_repo_with_src(
        &repositories_root.join("repohub-gui"),
        "src/modified.txt",
        "before\n",
    );
    let modified = repo.join("src/modified.txt");
    fs::write(&modified, "after\n").unwrap();

    assert_eq!(
        read_git_working_tree_file_from_roots(&workspace, None, modified.to_str().unwrap())
            .unwrap(),
        "after\n"
    );
}

#[test]
fn test_git_diff_rejects_external_paths() {
    let home = tempfile::tempdir().unwrap();
    let workspace = home.path().join("workspace");
    fs::create_dir_all(&workspace).unwrap();
    let worktrees_root = home.path().join("worktrees");
    fs::create_dir_all(&worktrees_root).unwrap();
    let external = tempfile::tempdir().unwrap();
    let repo = init_repo_with_src(external.path(), "src/private.txt", "secret\n");
    let external_file = repo.join("src/private.txt");

    let error = read_git_working_tree_file_from_roots(
        &workspace,
        Some(&worktrees_root),
        external_file.to_str().unwrap(),
    )
    .unwrap_err();
    assert!(error.contains("outside allowed git diff roots"));
}

#[cfg(unix)]
#[test]
fn test_git_diff_rejects_symlink_escapes_for_existing_and_missing_files() {
    use std::os::unix::fs::symlink;

    let home = tempfile::tempdir().unwrap();
    let workspace = home.path().join("workspace");
    fs::create_dir_all(&workspace).unwrap();
    let worktrees_root = home
        .path()
        .join("Library/Application Support/com.pivan.app/worktrees");
    fs::create_dir_all(&worktrees_root).unwrap();
    let external = tempfile::tempdir().unwrap();
    fs::write(external.path().join("private.txt"), "secret\n").unwrap();
    let escape = worktrees_root.join("escape");
    symlink(external.path(), &escape).unwrap();

    for path in [escape.join("private.txt"), escape.join("missing.txt")] {
        let error = ensure_git_diff_path_allow_missing_from_roots(
            &workspace,
            Some(&worktrees_root),
            path.to_str().unwrap(),
        )
        .unwrap_err();
        assert!(error.contains("outside allowed git diff roots"));
    }
}

#[test]
fn test_normalize_git_hub_remote_ssh() {
    let result = normalize_git_hub_remote("git@github.com:user/repo.git");
    assert_eq!(result, Some("https://github.com/user/repo".to_string()));
}

#[test]
fn test_normalize_git_hub_remote_ssh_no_dot_git() {
    let result = normalize_git_hub_remote("git@github.com:user/repo");
    assert_eq!(result, Some("https://github.com/user/repo".to_string()));
}

#[test]
fn test_normalize_git_hub_remote_ssh_alt_syntax() {
    let result = normalize_git_hub_remote("ssh://git@github.com/user/repo.git");
    assert_eq!(result, Some("https://github.com/user/repo".to_string()));
}

#[test]
fn test_normalize_git_hub_remote_https() {
    let result = normalize_git_hub_remote("https://github.com/user/repo.git");
    assert_eq!(result, Some("https://github.com/user/repo".to_string()));
}

#[test]
fn test_normalize_git_hub_remote_http() {
    let result = normalize_git_hub_remote("http://github.com/user/repo.git");
    assert_eq!(result, Some("https://github.com/user/repo".to_string()));
}

#[test]
fn test_normalize_git_hub_remote_non_github() {
    let result = normalize_git_hub_remote("https://gitlab.com/user/repo.git");
    assert_eq!(result, None);
}

#[test]
fn test_normalize_git_hub_remote_empty() {
    let result = normalize_git_hub_remote("");
    assert_eq!(result, None);
}

#[test]
fn test_parse_git_status_modified() {
    let repo_root = Path::new("/tmp/test-repo");
    let line = " M src/main.rs";
    let files = parse_git_status_line(repo_root, line, None).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].repo_relative_path, "src/main.rs");
    assert_eq!(files[0].status, "M");
    assert_eq!(files[0].path, "/tmp/test-repo/src/main.rs");
}

#[test]
fn test_parse_git_status_untracked() {
    let repo_root = Path::new("/tmp/test-repo");
    let line = "?? newfile.txt";
    let files = parse_git_status_line(repo_root, line, None).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].repo_relative_path, "newfile.txt");
    assert_eq!(files[0].status, "??");
}

#[test]
fn test_parse_git_status_deleted() {
    let repo_root = Path::new("/tmp/test-repo");
    let line = " D removed.rs";
    let files = parse_git_status_line(repo_root, line, None).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].repo_relative_path, "removed.rs");
    assert_eq!(files[0].status, "D");
}

#[test]
fn test_parse_git_status_renamed() {
    let repo_root = Path::new("/tmp/test-repo");
    let line = "R  old.rs -> new.rs";
    let files = parse_git_status_line(repo_root, line, None).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].repo_relative_path, "new.rs");
}

#[test]
fn test_parse_git_status_with_display_prefix() {
    let repo_root = Path::new("/tmp/test-repo");
    let line = " M sub/file.txt";
    let files = parse_git_status_line(repo_root, line, Some("nested")).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].repo_relative_path, "nested/sub/file.txt");
}

#[test]
fn test_parse_git_status_short_line() {
    let repo_root = Path::new("/tmp/test-repo");
    let files = parse_git_status_line(repo_root, " M", None).unwrap();
    assert!(files.is_empty());
}

#[test]
fn test_parse_git_status_empty() {
    let repo_root = Path::new("/tmp/test-repo");
    let files = parse_git_status_line(repo_root, "", None).unwrap();
    assert!(files.is_empty());
}

#[test]
fn test_is_harness_path_classification() {
    check_harness_path_task_files();
    check_harness_path_epic_and_root();
    check_harness_path_repos_json_rejections();
}

#[cfg(test)]
fn check_harness_path_task_files() {
    assert!(is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/checklist.md"
    ));
    assert!(is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/trace.md"
    ));
    assert!(is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/kanban.json"
    ));
    assert!(is_harness_path("epics/E0007-repohub-gui/T0111-task/.lock"));
    assert!(is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/plan.md"
    ));
    assert!(is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/friction.md"
    ));
    assert!(!is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/content/spec.md"
    ));
    assert!(is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/tech-spec.md"
    ));
    assert!(!is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/content/tech-spec.md"
    ));
    assert!(!is_harness_path(
        "epics/E0007-repohub-gui/T0111-task/tech-spec-draft.md"
    ));
}

#[cfg(test)]
fn check_harness_path_epic_and_root() {
    assert!(is_harness_path("epics/E0007-repohub-gui/INDEX.md"));
    assert!(is_harness_path("epics/E0007-repohub-gui/epic.md"));
    assert!(is_harness_path("epics/E0007-repohub-gui/repos.json"));
    assert!(is_harness_path("README.md"));
    assert!(!is_harness_path(".agents/commands/rh-task.md"));
    assert!(!is_harness_path("repohub-gui/src/App.tsx"));
    assert!(!is_harness_path("repos/km-payment/src/index.ts"));
    assert!(!is_harness_path("epics/E0007-repohub-gui/tech-spec.md"));
}

#[cfg(test)]
fn check_harness_path_repos_json_rejections() {
    assert!(!is_harness_path("repos.json"));
    assert!(!is_harness_path(
        "epics/E0007-repohub-gui/T0837-task/repos.json"
    ));
    assert!(!is_harness_path(
        "epics/E0007-repohub-gui/T0837-task/content/repos.json"
    ));
    assert!(!is_harness_path(
        "epics/E0007-repohub-gui/content/repos.json"
    ));
    assert!(!is_harness_path("repos/pivan/docs/repos.json"));
    assert!(!is_harness_path("repohub-gui/docs/repos.json"));
    assert!(!is_harness_path(".agents/skills/example/repos.json"));
}

#[test]
fn test_epic_notes_sync_scope_and_pending_gate() {
    let notes = "epics/E0005-pivan/notes.md";
    assert!(is_harness_path(notes));
    let rejected = [
        "notes.md",
        "epics/notes.md",
        "epics/E0005-pivan/T0908-task/notes.md",
        "epics/E0005-pivan/content/notes.md",
        "epics/E0005-pivan/nested/notes.md",
        "epics/E0005-pivan/../notes.md",
        "epics/E0005-pivan/notes.md/child",
        "repos/pivan/notes.md",
        "src/notes.md",
        "/other/epics/E0005-pivan/notes.md",
    ];
    for path in rejected {
        assert!(
            !is_harness_path(path),
            "unexpected notes eligibility: {path}"
        );
    }
    let mut status = vec![modified(notes)];
    status.extend(rejected.iter().map(|path| modified(path)));
    assert!(eligible_status_paths_for_sync(&status, &HashSet::new()).is_empty());
    let pending = HashSet::from([notes.to_string(), "src/notes.md".to_string()]);
    assert_eq!(
        eligible_status_paths_for_sync(&status, &pending),
        vec![notes]
    );
    assert_eq!(harness_status_paths_for_cleanup(&status), vec![notes]);
}

#[test]
fn test_epic_notes_sync_preserves_unrelated_deliverables() {
    let workspace = init_workspace(false);
    let notes = "epics/E0005-pivan/notes.md";
    fs::create_dir_all(workspace.path().join("epics/E0005-pivan")).unwrap();
    fs::write(workspace.path().join(notes), "").unwrap();
    fs::write(workspace.path().join("source.md"), "reviewed source\n").unwrap();
    git_commit_all(workspace.path(), "notes fixture");
    let _remote = attach_bare_origin(workspace.path());
    let text = "Maybe later\n\n- **Free-form** ideas\n";
    fs::write(workspace.path().join(notes), text).unwrap();
    fs::write(workspace.path().join("source.md"), "unreviewed change\n").unwrap();
    let message = sync_operational_state_paths_to_main(
        workspace.path(),
        workspace.path(),
        &[notes.to_string()],
        "harness cleanup",
    )
    .unwrap();
    assert!(message.contains("Pushed 1 operational state commit"));
    assert_eq!(
        run_git(workspace.path(), ["show", &format!("origin/main:{notes}")]).unwrap(),
        text
    );
    assert_eq!(
        run_git(workspace.path(), ["show", "origin/main:source.md"]).unwrap(),
        "reviewed source\n"
    );
    assert!(workspace_changes(workspace.path())
        .unwrap()
        .iter()
        .any(|change| change.path.ends_with("source.md")));
}

#[test]
fn test_eligible_status_paths_for_sync_requires_pending_paths() {
    let status = ["README.md"].map(modified);
    let pending = HashSet::new();

    let selected = eligible_status_paths_for_sync(&status, &pending);

    assert!(selected.is_empty());
}

#[test]
fn test_eligible_status_paths_for_sync_selects_harness_only() {
    let status = ["README.md", "repohub-gui/src/App.tsx"].map(modified);
    let pending = HashSet::from([
        "README.md".to_string(),
        "repohub-gui/src/App.tsx".to_string(),
    ]);

    let selected = eligible_status_paths_for_sync(&status, &pending);

    assert_eq!(selected, vec!["README.md".to_string()]);
}

#[test]
fn test_eligible_status_paths_for_sync_keeps_source_paths_pending() {
    let status = [
        "README.md",
        "repohub-gui/src/App.tsx",
        "repohub-gui/src/main.tsx",
    ]
    .map(modified);
    let pending = HashSet::from([
        "README.md".to_string(),
        "repohub-gui/src/App.tsx".to_string(),
    ]);

    let selected = eligible_status_paths_for_sync(&status, &pending);

    assert_eq!(selected, vec!["README.md".to_string()]);
}

#[test]
fn test_harness_status_paths_for_cleanup_selects_dirty_harness_paths_without_pending_gate() {
    let status = [
        "README.md",
        "epics/E0007-repohub-gui/T0122-task/trace.md",
        "repohub-gui/src/App.tsx",
        "repos/km-payment/src/index.ts",
    ]
    .map(modified);

    let selected = harness_status_paths_for_cleanup(&status);

    assert_eq!(
        selected,
        vec![
            "README.md".to_string(),
            "epics/E0007-repohub-gui/T0122-task/trace.md".to_string()
        ]
    );
}

#[test]
fn test_harness_status_paths_for_cleanup_selects_dirty_repos_md() {
    let status = [
        "epics/E0007-repohub-gui/repos.json",
        "repos.json",
        "epics/E0007-repohub-gui/T0837-task/repos.json",
        "epics/E0007-repohub-gui/T0837-task/content/repos.json",
        "epics/E0007-repohub-gui/content/repos.json",
        "repos/pivan/docs/repos.json",
        "repohub-gui/docs/repos.json",
        ".agents/skills/example/repos.json",
    ]
    .map(modified);

    let selected = harness_status_paths_for_cleanup(&status);

    assert_eq!(
        selected,
        vec!["epics/E0007-repohub-gui/repos.json".to_string()]
    );
}

#[test]
fn test_harness_status_paths_for_cleanup_selects_dirty_tech_spec() {
    let status = [
        "epics/E0007-repohub-gui/T0650-task/tech-spec.md",
        "epics/E0007-repohub-gui/T0650-task/content/tech-spec.md",
        "repohub-gui/docs/tech-spec.md",
    ]
    .map(modified);

    let selected = harness_status_paths_for_cleanup(&status);

    assert_eq!(
        selected,
        vec!["epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string()]
    );
}

#[test]
fn test_eligible_status_paths_for_sync_selects_pending_tech_spec() {
    let status = [
        "epics/E0007-repohub-gui/T0650-task/tech-spec.md",
        "epics/E0007-repohub-gui/T0650-task/content/tech-spec.md",
    ]
    .map(modified);
    let pending = HashSet::from(["epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string()]);

    let selected = eligible_status_paths_for_sync(&status, &pending);

    assert_eq!(
        selected,
        vec!["epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string()]
    );
}

#[test]
fn test_eligible_status_paths_for_sync_selects_pending_repos_md() {
    let status = [
        "epics/E0007-repohub-gui/repos.json",
        "epics/E0007-repohub-gui/T0837-task/content/repos.json",
        "repohub-gui/docs/repos.json",
    ]
    .map(modified);
    let pending = HashSet::from([
        "epics/E0007-repohub-gui/repos.json".to_string(),
        "repohub-gui/docs/repos.json".to_string(),
    ]);

    let selected = eligible_status_paths_for_sync(&status, &pending);

    assert_eq!(
        selected,
        vec!["epics/E0007-repohub-gui/repos.json".to_string()]
    );
}

#[test]
fn test_harness_status_paths_for_cleanup_handles_renamed_harness_targets() {
    let status = workspace_status(
        concat!(
            "R  epics/E0007-repohub-gui/T0122-task/trace.md\0old.md\0",
            "R  epics/E0007-repohub-gui/T0122-task/plan.md\0old-plan.md\0",
            "R  repohub-gui/src/App.tsx\0old.ts\0"
        )
        .as_bytes(),
    )
    .unwrap();

    let selected = harness_status_paths_for_cleanup(&status);

    assert_eq!(
        selected,
        vec![
            "epics/E0007-repohub-gui/T0122-task/trace.md".to_string(),
            "epics/E0007-repohub-gui/T0122-task/plan.md".to_string(),
        ]
    );
}

#[test]
fn test_filter_task_locks_without_root_checklist_skips_lock_only_task() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0135-task");
    fs::create_dir_all(&task_dir).unwrap();
    fs::write(task_dir.join(".lock"), "{}\n").unwrap();

    let selected = filter_task_locks_without_root_checklist(
        workspace.path(),
        vec![
            "epics/E0007-repohub-gui/T0135-task/.lock".to_string(),
            "README.md".to_string(),
        ],
    );

    assert_eq!(selected, vec!["README.md".to_string()]);
}

#[test]
fn test_task_dir_from_lock_path_ignores_noncanonical_folders() {
    assert_eq!(task_dir_from_lock_path("epics/E0001-a/T1/.lock"), None);
}

#[test]
fn test_filter_task_locks_without_root_checklist_allows_lock_with_checklist() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0135-task");
    fs::create_dir_all(task_dir.join("v1")).unwrap();
    fs::write(task_dir.join(".lock"), "{}\n").unwrap();
    fs::write(task_dir.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();

    let selected = filter_task_locks_without_root_checklist(
        workspace.path(),
        vec!["epics/E0007-repohub-gui/T0135-task/.lock".to_string()],
    );

    assert_eq!(
        selected,
        vec!["epics/E0007-repohub-gui/T0135-task/.lock".to_string()]
    );
}

#[test]
fn test_resolve_git_root_accepts_missing_parent_chain_inside_repo() {
    let workspace = init_workspace(false);
    let deleted_path = workspace
        .path()
        .join("epics/E0010/content/example-pipelines/deleted.yaml");

    let repo_root = resolve_git_root(&deleted_path).unwrap().unwrap();

    assert_eq!(repo_root, workspace.path().canonicalize().unwrap());
}

#[test]
fn test_pending_repo_relative_paths_excludes_repos_and_keeps_missing_paths() {
    let workspace_root = Path::new("/ws");
    let repo_root = Path::new("/ws");
    let pending = vec![
        "/ws/README.md".to_string(),
        "/ws/tmp/deleted.md".to_string(),
        "/ws/repos/km-payment/src/index.ts".to_string(),
    ];

    let rels = pending_repo_relative_paths(workspace_root, repo_root, &pending);

    assert!(rels.contains("README.md"));
    assert!(rels.contains("tmp/deleted.md"));
    assert!(!rels.contains("repos/km-payment/src/index.ts"));
}

#[test]
fn test_git_add_paths_handles_missing_deleted_files() {
    let workspace = init_workspace(false);
    fs::write(workspace.path().join("remove-me.md"), "tracked\n").unwrap();
    git_commit_all(workspace.path(), "add remove-me");
    fs::remove_file(workspace.path().join("remove-me.md")).unwrap();

    git_add_paths(workspace.path(), &["remove-me.md".to_string()]).unwrap();

    let staged = run_git(workspace.path(), ["diff", "--cached", "--name-status"]).unwrap();
    assert!(staged.contains("D\tremove-me.md"));
}

#[test]
fn test_direct_main_sync_uses_primary_checkout_when_on_main() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0153-task");
    fs::create_dir_all(&task_dir).unwrap();
    fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
    git_commit_all(workspace.path(), "add trace fixture");
    let _remote = attach_bare_origin(workspace.path());

    fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();

    let message = sync_operational_state_paths_to_main(
        workspace.path(),
        workspace.path(),
        &["epics/E0007-repohub-gui/T0153-task/trace.md".to_string()],
        "harness cleanup",
    )
    .unwrap();

    assert!(
        message.contains("Pushed 1 operational state commit from primary checkout"),
        "unexpected sync message: {message}"
    );
    assert!(workspace_changes(workspace.path()).unwrap().is_empty());
    assert_eq!(
        fs::read_to_string(task_dir.join("trace.md")).unwrap(),
        "new trace\n"
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
}

#[test]
fn test_direct_main_sync_from_primary_preserves_dirty_non_operational_paths() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0153-task");
    fs::create_dir_all(&task_dir).unwrap();
    fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
    let source_dir = workspace.path().join("repohub-gui/src");
    fs::create_dir_all(&source_dir).unwrap();
    fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
    git_commit_all(workspace.path(), "add mixed fixtures");
    let _remote = attach_bare_origin(workspace.path());

    fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
    fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

    let message = sync_operational_state_paths_to_main(
        workspace.path(),
        workspace.path(),
        &["epics/E0007-repohub-gui/T0153-task/trace.md".to_string()],
        "harness cleanup",
    )
    .unwrap();

    assert!(message.contains("Pushed 1 operational state commit from primary checkout"));
    let status = workspace_changes(workspace.path()).unwrap();
    assert!(!status
        .iter()
        .any(|change| change.path.ends_with("trace.md")));
    assert!(status.iter().any(|change| change.path.ends_with("App.tsx")));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
    git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
    let trace_on_main = run_git(
        workspace.path(),
        [
            "show",
            "origin/main:epics/E0007-repohub-gui/T0153-task/trace.md",
        ],
    )
    .unwrap();
    let source_on_main = run_git(
        workspace.path(),
        ["show", "origin/main:repohub-gui/src/App.tsx"],
    )
    .unwrap();
    assert_eq!(trace_on_main, "new trace\n");
    assert_eq!(source_on_main, "old source\n");
}

#[test]
fn test_primary_main_alignment_preserves_dirty_non_operational_paths() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0154-task");
    fs::create_dir_all(&task_dir).unwrap();
    fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
    let source_dir = workspace.path().join("repohub-gui/src");
    fs::create_dir_all(&source_dir).unwrap();
    fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
    git_commit_all(workspace.path(), "add alignment fixtures");
    let remote = attach_bare_origin(workspace.path());

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(
        peer.join("epics/E0007-repohub-gui/T0154-task/trace.md"),
        "remote trace\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote operational sync");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

    let message = sync_operational_state_paths_to_main(
        workspace.path(),
        workspace.path(),
        &["epics/E0007-repohub-gui/T0154-task/trace.md".to_string()],
        "harness cleanup",
    )
    .unwrap();

    assert!(message.contains("Primary checkout fast-forwarded to origin/main"));
    assert!(message.contains("Operational state already matches main"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
    let status = workspace_changes(workspace.path()).unwrap();
    assert!(!status
        .iter()
        .any(|change| change.path.ends_with("trace.md")));
    assert!(status.iter().any(|change| change.path.ends_with("App.tsx")));
    assert_eq!(
        fs::read_to_string(task_dir.join("trace.md")).unwrap(),
        "remote trace\n"
    );
    assert_eq!(
        fs::read_to_string(source_dir.join("App.tsx")).unwrap(),
        "new source\n"
    );
}

#[test]
fn test_primary_main_alignment_materializes_upstream_added_files() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0309-task");
    fs::create_dir_all(&task_dir).unwrap();
    fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
    git_commit_all(workspace.path(), "add alignment fixtures");
    let remote = attach_bare_origin(workspace.path());

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::create_dir_all(peer.join("epics/E0007-repohub-gui/content")).unwrap();
    fs::write(
        peer.join("epics/E0007-repohub-gui/content/upstream-added.md"),
        "upstream content\n",
    )
    .unwrap();
    git_commit_all(&peer, "add upstream file");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();

    let message = sync_operational_state_paths_to_main(
        workspace.path(),
        workspace.path(),
        &["epics/E0007-repohub-gui/T0309-task/trace.md".to_string()],
        "harness cleanup",
    )
    .unwrap();

    assert!(message.contains("Primary checkout fast-forwarded to origin/main"));
    assert!(workspace
        .path()
        .join("epics/E0007-repohub-gui/content/upstream-added.md")
        .exists());
    let status = workspace_changes(workspace.path()).unwrap();
    assert!(
        !status
            .iter()
            .any(|change| change.path.ends_with("content/upstream-added.md")),
        "upstream-added file should be materialized cleanly, status: {status:?}"
    );
    assert_eq!(
        fs::read_to_string(task_dir.join("trace.md")).unwrap(),
        "new trace\n"
    );
    git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
}

#[test]
fn test_primary_main_alignment_refuses_unsafe_fast_forward_without_moving_head() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0309-task");
    fs::create_dir_all(&task_dir).unwrap();
    fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
    git_commit_all(workspace.path(), "add alignment fixtures");
    let remote = attach_bare_origin(workspace.path());
    let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("operator-notes.md"), "remote notes\n").unwrap();
    git_commit_all(&peer, "add remote notes");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
    fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();

    let err = sync_operational_state_paths_to_main(
        workspace.path(),
        workspace.path(),
        &["epics/E0007-repohub-gui/T0309-task/trace.md".to_string()],
        "harness cleanup",
    )
    .unwrap_err();

    assert!(err.contains("could not fast-forward to origin/main"));
    assert!(err.contains("harness sync skipped"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        original_head
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("operator-notes.md")).unwrap(),
        "local notes\n"
    );
}

#[test]
fn test_retained_content_blocker_reports_actual_commit_owner_without_mutation() {
    let workspace = init_workspace(false);
    let remote = attach_bare_origin(workspace.path());
    let path = "epics/E0007-repohub-gui/T0309-task/content/日本語\ninput.md";
    fs::create_dir_all(workspace.path().join(path).parent().unwrap()).unwrap();
    fs::write(workspace.path().join(path), "retained research\n").unwrap();
    git_commit_all(workspace.path(), "Retained content actual subject");
    let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    fs::write(workspace.path().join("unrelated.txt"), "staged state\n").unwrap();
    git_ok(workspace.path(), &["add", "unrelated.txt"]);
    let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
    let error = execution::align_primary_main_to_origin_preserving_worktree(
        &sync::NativeSync,
        workspace.path(),
    )
    .unwrap_err();
    assert!(error.contains(head.trim().get(..12).unwrap()), "{error}");
    assert!(error.contains("Retained content actual subject"), "{error}");
    assert!(error.contains("owner \"E0007/T0309\""), "{error}");
    assert!(error.contains("日本語\\ninput.md"), "{error}");
    assert!(error.contains("feature-worktree/PR"), "{error}");
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        head
    );
    assert_eq!(
        run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
        index
    );
    assert_ne!(run_git(remote.path(), ["rev-parse", "main"]).unwrap(), head);
}

#[test]
fn test_local_ahead_epic_policy_requires_observed_status_only_diff() {
    let workspace = init_generated_sync_workspace();
    let _remote = attach_bare_origin(workspace.path());
    let rel = "epics/E0001-demo/epic.md";
    let original = fs::read_to_string(workspace.path().join(rel)).unwrap();
    let status_changed = original.replace("🟡 In progress", "✅ Done");
    assert_ne!(status_changed, original);
    fs::write(workspace.path().join(rel), &status_changed).unwrap();
    git_commit_all(workspace.path(), "status only");
    assert!(
        align_primary_main_to_origin_preserving_worktree(workspace.path())
            .unwrap()
            .unwrap()
            .contains("operational-only")
    );
    fs::write(
        workspace.path().join(rel),
        format!("{status_changed}\nAuthored change.\n"),
    )
    .unwrap();
    git_commit_all(workspace.path(), "authored content");
    assert!(
        align_primary_main_to_origin_preserving_worktree(workspace.path())
            .unwrap_err()
            .contains(rel)
    );
}

#[test]
fn test_sync_pull_noop_precedes_branch_and_local_ahead_checks() {
    let workspace = init_workspace(false);
    let _remote = attach_bare_origin(workspace.path());
    fs::write(workspace.path().join("source.rs"), "local source\n").unwrap();
    git_commit_all(workspace.path(), "unsafe local ahead but not behind");
    for branch in ["main", "feature", "HEAD"] {
        match branch {
            "feature" => git_ok(workspace.path(), &["checkout", "-b", "feature"]),
            "HEAD" => git_ok(workspace.path(), &["checkout", "--detach"]),
            _ => {}
        }
        let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
        assert_eq!(
            sync_pull_rebase(workspace.path()).unwrap(),
            "Workspace already up to date."
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            head
        );
        assert_eq!(
            run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
            index
        );
    }
}

#[test]
fn automatic_sync_publishes_operational_state_independent_of_legacy_storage() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let remote = attach_bare_origin(workspace.path());
    let legacy = crate::app_paths::pivan_app_support_dir()
        .unwrap()
        .join("workspace-auto-sync.json");
    fs::create_dir_all(legacy.parent().unwrap()).unwrap();
    let selected = workspace.path().canonicalize().unwrap();
    let off = serde_json::json!({"schemaVersion": 1, "revision": 9, "workspaces": { selected.to_str().unwrap(): false }}).to_string();
    for (contents, edit) in [
        (None, "fresh"),
        (Some(off.as_str()), "legacy Off"),
        (Some("not JSON"), "corrupt"),
    ] {
        if let Some(contents) = contents {
            fs::write(&legacy, contents).unwrap();
        }
        fs::write(
            workspace.path().join("README.md"),
            format!("{edit} operational edit\n"),
        )
        .unwrap();
        let messages = sync_workspace_background(workspace.path(), || true).unwrap();
        assert!(messages[0].contains("Pushed"), "{edit}: {messages:?}");
        assert_eq!(
            run_git(remote.path(), ["show", "main:README.md"]).unwrap(),
            format!("{edit} operational edit\n")
        );
        if let Some(contents) = contents {
            assert_eq!(fs::read_to_string(&legacy).unwrap(), contents);
        }
    }
}

#[test]
fn obsolete_interactive_request_denies_git_effects_after_waiting() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let remote = attach_bare_origin(workspace.path());
    fs::write(
        workspace.path().join("README.md"),
        "pending operational edit\n",
    )
    .unwrap();
    let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    let index = fs::read(workspace.path().join(".git/index")).unwrap();
    let current = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
    let guard = GIT_SYNC_LOCK.lock().unwrap();
    let captured = current.clone();
    let root = workspace.path().to_path_buf();
    let queued = std::thread::spawn(move || {
        sync_workspace_on_pi_start(&root, || captured.load(std::sync::atomic::Ordering::SeqCst))
    });
    current.store(false, std::sync::atomic::Ordering::SeqCst);
    drop(guard);
    assert_eq!(queued.join().unwrap().unwrap(), AUTO_SYNC_SKIPPED);
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        head
    );
    assert_eq!(run_git(remote.path(), ["rev-parse", "main"]).unwrap(), head);
    assert_eq!(
        fs::read(workspace.path().join(".git/index")).unwrap(),
        index
    );
    assert!(!workspace.path().join(".git/FETCH_HEAD").exists());
}

#[test]
fn automatic_sync_never_uses_an_enclosing_git_repository() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let enclosing = init_workspace(false);
    let remote = attach_bare_origin(enclosing.path());
    let selected = enclosing.path().join("nested");
    fs::create_dir_all(selected.join("epics")).unwrap();
    fs::write(selected.join("AGENTS.md"), "# Nested workspace\n").unwrap();
    fs::write(selected.join("README.md"), "# Nested workspace\n").unwrap();
    let _selection = crate::test_support::IsolatedWorkspaceRootGuard::set(&selected, home.path());
    fs::write(enclosing.path().join("README.md"), "not selected\n").unwrap();
    let head = run_git(enclosing.path(), ["rev-parse", "HEAD"]).unwrap();
    assert_eq!(
        sync_workspace_background(&selected, || true).unwrap(),
        [AUTO_SYNC_SKIPPED]
    );
    assert_eq!(
        run_git(enclosing.path(), ["rev-parse", "HEAD"]).unwrap(),
        head
    );
    assert_eq!(run_git(remote.path(), ["rev-parse", "main"]).unwrap(), head);
    assert!(!enclosing.path().join(".git/FETCH_HEAD").exists());
    assert!(!selected.join(".git").exists());
}

#[test]
fn pi_flush_refuses_preexisting_authored_history_before_staging_or_pushing() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let root = workspace.path();
    let _selection = crate::test_support::IsolatedWorkspaceRootGuard::set(root, home.path());
    let remote = attach_bare_origin(root);
    let published = run_git(remote.path(), ["rev-parse", "main"]).unwrap();
    fs::write(root.join("authored.md"), "local reviewed work\n").unwrap();
    git_commit_all(root, "local authored work");
    let local = run_git(root, ["rev-parse", "HEAD"]).unwrap();
    fs::write(root.join("README.md"), "pending operational edit\n").unwrap();
    let error =
        sync_workspace_on_pi_turn_done(root, vec!["README.md".into()], || true).unwrap_err();
    assert!(
        error.contains("non-operational or ambiguous path(s): \"authored.md\""),
        "{error}"
    );
    assert_eq!(run_git(root, ["rev-parse", "HEAD"]).unwrap(), local);
    assert_eq!(
        run_git(remote.path(), ["rev-parse", "main"]).unwrap(),
        published
    );
    assert!(run_git(root, ["diff", "--cached", "--name-only"])
        .unwrap()
        .is_empty());
}

#[test]
fn test_creation_interval_excludes_native_background_then_releases_without_foreign_changes() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let remote = attach_bare_origin(workspace.path());
    fs::write(workspace.path().join("README.md"), "operational edit\n").unwrap();
    fs::write(
        workspace.path().join("foreign.txt"),
        "untracked foreign bytes\n",
    )
    .unwrap();
    let before = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    let index = fs::read(workspace.path().join(".git/index")).unwrap();
    let Admission::Held(guard) = creation_mutation_guard(workspace.path(), false).unwrap() else {
        panic!("uncontended creation mutation must be held");
    };
    assert!(matches!(
        creation_mutation_guard(workspace.path(), false).unwrap(),
        Admission::Busy(mutation_lock::Resource::GitMutation)
    ));
    assert_eq!(
        sync_workspace_background(workspace.path(), || true).unwrap(),
        vec![AUTO_SYNC_SKIPPED.to_string()]
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        before
    );
    assert_eq!(
        fs::read(workspace.path().join(".git/index")).unwrap(),
        index
    );
    drop(guard);
    let messages = sync_workspace_background(workspace.path(), || true).unwrap();
    assert!(messages[0].contains("Pushed"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(remote.path(), ["rev-parse", "main"]).unwrap()
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("foreign.txt")).unwrap(),
        "untracked foreign bytes\n"
    );
    assert!(workspace
        .path()
        .join(".git/pivan-creation-mutation.lock")
        .exists());
    assert!(GIT_SYNC_LOCK.try_lock().is_ok());
}

#[test]
fn test_background_sequence_uses_real_git_and_denies_obsolete_followup_pull() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let remote = attach_bare_origin(workspace.path());
    fs::write(workspace.path().join("README.md"), "operational edit\n").unwrap();
    fs::write(workspace.path().join("authored.md"), "not newly staged\n").unwrap();
    fs::write(
        workspace.path().join("staged.md"),
        "preserve staged authored bytes\n",
    )
    .unwrap();
    git_ok(workspace.path(), &["add", "staged.md"]);
    let checks = std::cell::Cell::new(0);
    let admissions = std::cell::Cell::new(0);
    let messages = sync_workspace_background_observed(
        workspace.path(),
        || {
            checks.set(checks.get() + 1);
            checks.get() == 1
        },
        || admissions.set(admissions.get() + 1),
    )
    .unwrap();
    assert_eq!(checks.get(), 2);
    assert_eq!(
        admissions.get(),
        1,
        "Denied follow-up pull never admits another effect"
    );
    assert!(messages[0].contains("Pushed"));
    assert_eq!(messages[1], AUTO_SYNC_SKIPPED);
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(remote.path(), ["rev-parse", "main"]).unwrap()
    );
    assert_eq!(
        run_git(
            workspace.path(),
            ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]
        )
        .unwrap()
        .trim(),
        "README.md"
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("authored.md")).unwrap(),
        "not newly staged\n"
    );
    assert_eq!(
        run_git(workspace.path(), ["diff", "--cached", "--name-only"])
            .unwrap()
            .trim(),
        "staged.md"
    );
    assert!(GIT_SYNC_LOCK.try_lock().is_ok());
    let messages = sync_workspace_background(workspace.path(), || true).unwrap();
    assert_eq!(messages.len(), 2);
    assert!(!messages.iter().any(|message| message == AUTO_SYNC_SKIPPED));
}

#[test]
fn test_background_development_denial_and_post_mutex_generation_recheck() {
    let _env = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let _remote = attach_bare_origin(workspace.path());
    fs::write(workspace.path().join("README.md"), "still pending\n").unwrap();
    let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    {
        let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "0");
        assert_eq!(
            sync_workspace_background(workspace.path(), || true).unwrap(),
            [AUTO_SYNC_SKIPPED]
        );
    }
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let current = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
    let guard = GIT_SYNC_LOCK.lock().unwrap();
    let captured = current.clone();
    let root = workspace.path().to_path_buf();
    let queued = std::thread::spawn(move || {
        sync_workspace_background(&root, || captured.load(std::sync::atomic::Ordering::SeqCst))
    });
    current.store(false, std::sync::atomic::Ordering::SeqCst);
    drop(guard);
    assert_eq!(queued.join().unwrap().unwrap(), [AUTO_SYNC_SKIPPED]);
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        head
    );
    assert!(
        run_git(workspace.path(), ["diff", "--cached", "--name-only"])
            .unwrap()
            .is_empty()
    );
    assert!(!workspace.path().join(".git/FETCH_HEAD").exists());
}

#[test]
fn test_background_resource_lease_refuses_before_final_generation_check() {
    use std::os::fd::AsRawFd;
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let root = fs::File::open(workspace.path()).unwrap();
    assert_eq!(
        unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    let error = sync_workspace_background_observed(
        workspace.path(),
        || panic!("generation must not be checked before the resource lease"),
        || panic!("a refused lease must not admit an effect"),
    )
    .unwrap_err();
    assert!(error.contains("Workspace maintenance is reclaiming task resources"));
}

#[test]
fn test_native_mutation_failure_releases_mutex_and_admission_without_rollback() {
    use std::os::fd::AsRawFd;
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let _remote = attach_bare_origin(workspace.path());
    let root = fs::File::open(workspace.path()).unwrap();
    fs::write(
        workspace.path().join("README.md"),
        "eligible operational edit\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("authored.md"),
        "protected authored dirt\n",
    )
    .unwrap();
    let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    fs::write(
        workspace.path().join(".git/hooks/pre-commit"),
        "#!/bin/sh\nexit 1\n",
    )
    .unwrap();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(
        workspace.path().join(".git/hooks/pre-commit"),
        fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    assert!(
        sync_workspace_on_pi_turn_done(workspace.path(), vec!["README.md".into()], || true)
            .is_err()
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        head
    );
    assert_eq!(
        run_git(workspace.path(), ["diff", "--cached", "--name-only"])
            .unwrap()
            .trim(),
        "README.md"
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("authored.md")).unwrap(),
        "protected authored dirt\n"
    );
    assert!(GIT_SYNC_LOCK.try_lock().is_ok());
    assert_eq!(
        unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    assert_eq!(unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_UN) }, 0);
    fs::remove_file(workspace.path().join(".git/hooks/pre-commit")).unwrap();
    assert_eq!(
        sync_workspace_on_pi_turn_done(workspace.path(), vec!["README.md".into()], || true)
            .unwrap(),
        "Pushed 1 workspace commit(s)."
    );
    assert_eq!(
        run_git(
            workspace.path(),
            ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]
        )
        .unwrap()
        .trim(),
        "README.md"
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("authored.md")).unwrap(),
        "protected authored dirt\n"
    );
}

#[test]
fn test_manual_all_connected_response_and_clean_noop() {
    let _env = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let _remote = attach_bare_origin(workspace.path());
    let path = workspace.path().display().to_string();
    assert_eq!(
        commit_and_push_all(path.clone(), None).unwrap(),
        "Nothing to commit — working tree already clean."
    );
    fs::write(workspace.path().join("README.md"), "manual all\n").unwrap();
    let response = commit_and_push_all(path, None).unwrap();
    let hash = run_git(workspace.path(), ["rev-parse", "--short", "HEAD"]).unwrap();
    assert_eq!(
        response,
        format!(
            "Committed and pushed {} (1 file). wip: commit all uncommitted files",
            hash.trim()
        )
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
    assert!(workspace_changes(workspace.path()).unwrap().is_empty());
}

#[test]
fn test_native_sync_story_preserves_staged_state_and_refuses_unsafe_ahead() {
    use std::os::fd::AsRawFd;
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _selection =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let remote = attach_bare_origin(workspace.path());
    let root = fs::File::open(workspace.path()).unwrap();
    assert_eq!(
        unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    assert!(sync_workspace_on_pi_start(workspace.path(), || true)
        .unwrap_err()
        .contains("reclaiming task resources"));
    assert!(!workspace.path().join(".git/FETCH_HEAD").exists());
    assert_eq!(unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_UN) }, 0);
    assert_eq!(
        sync_workspace_on_pi_start(workspace.path(), || true).unwrap(),
        "Workspace already up to date."
    );

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
    git_commit_all(&peer, "remote addition");
    git_ok(&peer, &["push", "origin", "main"]);
    fs::write(workspace.path().join("staged.rs"), "staged source\n").unwrap();
    git_ok(workspace.path(), &["add", "staged.rs"]);
    fs::write(workspace.path().join("dirty.rs"), "unstaged source\n").unwrap();
    let staged = run_git(workspace.path(), ["diff", "--cached"]).unwrap();
    assert_eq!(
        sync_workspace_on_pi_start(workspace.path(), || true).unwrap(),
        "Pulled 1 remote commit(s) and preserved local dirty file(s)."
    );
    assert_eq!(
        run_git(workspace.path(), ["diff", "--cached"]).unwrap(),
        staged
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("dirty.rs")).unwrap(),
        "unstaged source\n"
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("remote-only.md")).unwrap(),
        "remote\n"
    );
    git_ok(
        workspace.path(),
        &["commit", "-m", "unsafe authored commit"],
    );
    fs::write(peer.join("remote-only.md"), "remote second\n").unwrap();
    git_commit_all(&peer, "remote second");
    git_ok(&peer, &["push", "origin", "main"]);
    fs::write(workspace.path().join("staged.rs"), "staged second\n").unwrap();
    git_ok(workspace.path(), &["add", "staged.rs"]);
    let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
    let remote_before = run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap();
    let message = sync_workspace_on_pi_start(workspace.path(), || true).unwrap();
    assert!(
        message.contains("non-operational or ambiguous path(s): \"staged.rs\". "),
        "{message}"
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        head
    );
    assert_eq!(
        run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
        index
    );
    assert_ne!(
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap(),
        remote_before
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("staged.rs")).unwrap(),
        "staged second\n"
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("dirty.rs")).unwrap(),
        "unstaged source\n"
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("remote-only.md")).unwrap(),
        "remote\n"
    );
    assert!(!workspace.path().join(".git/rebase-merge").exists());
    assert!(GIT_SYNC_LOCK.try_lock().is_ok());
    assert_eq!(
        unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
}

#[test]
fn test_sync_pull_observes_branch_after_fetch_not_before_it() {
    use std::os::unix::fs::PermissionsExt;
    let workspace = init_workspace(false);
    let remote = attach_bare_origin(workspace.path());
    git_ok(workspace.path(), &["branch", "feature"]);
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
    git_commit_all(&peer, "remote addition");
    git_ok(&peer, &["push", "origin", "main"]);
    let hook = workspace.path().join(".git/hooks/reference-transaction");
    fs::write(&hook, "#!/bin/sh\nif [ \"$1\" = committed ] && grep -q refs/remotes/origin/main; then\n  git symbolic-ref HEAD refs/heads/feature\nfi\nexit 0\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
    let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
    let message = sync_pull_rebase(workspace.path()).unwrap();
    assert!(
        message.contains(
            "on feature; native pull skipped because the harness checkout is not on `main`"
        ),
        "{message}"
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        head
    );
    assert_eq!(
        run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
        index
    );
    assert!(!workspace.path().join("remote-only.md").exists());
    fs::remove_file(hook).unwrap();
    git_ok(workspace.path(), &["checkout", "--detach"]);
    assert!(sync_pull_rebase(workspace.path())
        .unwrap()
        .contains("on detached HEAD; native pull skipped"));
}

#[test]
fn test_sync_pull_fast_forwards_when_dirty_file_is_preserved() {
    let workspace = init_workspace(false);
    fs::write(workspace.path().join("operator-notes.md"), "base notes\n").unwrap();
    git_commit_all(workspace.path(), "add notes");
    let remote = attach_bare_origin(workspace.path());
    let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
    git_commit_all(&peer, "remote add file");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();

    let message = sync_pull_rebase(workspace.path()).unwrap();

    assert!(
        message.contains("preserved local dirty file"),
        "unexpected sync message: {message}"
    );
    assert_ne!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        original_head
    );
    assert!(workspace.path().join("remote-only.md").exists());
    assert_eq!(
        fs::read_to_string(workspace.path().join("operator-notes.md")).unwrap(),
        "local notes\n"
    );
}

#[test]
fn test_generated_conflict_classifier_separates_safe_regen_and_unsafe_paths() {
    let workspace = tempfile::tempdir().unwrap();
    let unresolved_paths = vec![
        "README.md".to_string(),
        "epics/E0001-demo/INDEX.md".to_string(),
        "src/lib.rs".to_string(),
        "epics/E0001-demo/notes.md".to_string(),
    ];

    let plan = classify_generated_conflicts(workspace.path(), &unresolved_paths).unwrap();

    assert_eq!(
        plan.safe_paths,
        vec!["README.md", "epics/E0001-demo/INDEX.md"]
    );
    assert_eq!(
        plan.unsafe_paths,
        vec!["src/lib.rs", "epics/E0001-demo/notes.md"]
    );
    assert!(plan.readme_conflicted);
    assert!(plan.full_epic_regen.contains("E0001-demo"));
}

#[test]
fn test_unmerged_paths_detects_marker_free_generated_index_from_git_index() {
    let workspace = init_generated_sync_workspace();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);

    fs::write(
        peer.join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nremote generated row\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote generated index");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nlocal generated row\n",
    )
    .unwrap();
    git_commit_all(workspace.path(), "local generated index");

    let output = Command::new("git")
        .arg("-C")
        .arg(workspace.path())
        .args(["pull", "--rebase", "origin", "main"])
        .output()
        .unwrap();
    assert!(!output.status.success(), "rebase should stop on conflict");
    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nmarker-free regenerated row\n",
    )
    .unwrap();

    let paths = unmerged_paths(workspace.path()).unwrap();
    assert_eq!(paths, vec!["epics/E0001-demo/INDEX.md"]);
    assert!(run_git(
        workspace.path(),
        ["ls-files", "-u", "--", "epics/E0001-demo/INDEX.md"]
    )
    .unwrap()
    .contains("epics/E0001-demo/INDEX.md"));

    git_ok(workspace.path(), &["rebase", "--abort"]);
}

#[test]
fn test_sync_pull_autoresolves_dirty_generated_summaries() {
    let workspace = init_generated_sync_workspace();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(
        peer.join("README.md"),
        "# Workspace\n\nremote generated row\n",
    )
    .unwrap();
    fs::write(
        peer.join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nremote generated row\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote generated summaries");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("README.md"),
        "# Workspace\n\nlocal generated row\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nlocal generated row\n",
    )
    .unwrap();

    let message = sync_pull_rebase(workspace.path()).unwrap();

    assert!(
        message.contains("Auto-resolved generated summary conflicts"),
        "unexpected sync message: {message}"
    );
    assert!(fs::read_to_string(workspace.path().join("README.md"))
        .unwrap()
        .contains("synced E0001-demo T0001"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
}

#[test]
fn test_primary_main_alignment_autoresolves_generated_summaries_with_task_state_dirt() {
    let workspace = init_generated_sync_workspace();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(
        peer.join("README.md"),
        "# Workspace\n\nremote generated row\n",
    )
    .unwrap();
    fs::write(
        peer.join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nremote generated row\n",
    )
    .unwrap();
    fs::write(
        peer.join("epics/E0001-demo/epic.md"),
        "# Epic\n\n**Status:** ✅ Done\n\nBase human prose.\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote generated summaries");
    git_ok(&peer, &["push", "origin", "main"]);

    let trace_path = workspace
        .path()
        .join("epics/E0001-demo/T0001-generated/trace.md");
    fs::write(&trace_path, "local trace must survive\n").unwrap();
    fs::write(
        workspace.path().join("README.md"),
        "# Workspace\n\nlocal generated row\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nlocal generated row\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/epic.md"),
        "# Epic\n\n**Status:** 🟡 In progress — local generated drift\n\nBase human prose.\n",
    )
    .unwrap();

    let message = align_primary_main_to_origin_preserving_worktree(workspace.path())
        .unwrap()
        .unwrap();

    assert!(
        message.contains("generated-summary autoresolution"),
        "unexpected sync message: {message}"
    );
    assert!(message.contains("preserved local source-of-truth dirty files"));
    assert_eq!(
        fs::read_to_string(&trace_path).unwrap(),
        "local trace must survive\n"
    );
    assert!(fs::read_to_string(workspace.path().join("README.md"))
        .unwrap()
        .contains("synced E0001-demo T0001"));
    assert!(
        fs::read_to_string(workspace.path().join("epics/E0001-demo/epic.md"))
            .unwrap()
            .contains("Body preserved by fake sync")
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
}

#[test]
fn test_sync_pull_stops_for_dirty_file_that_would_be_overwritten() {
    let workspace = init_workspace(false);
    fs::write(workspace.path().join("operator-notes.md"), "base notes\n").unwrap();
    git_commit_all(workspace.path(), "add notes");
    let remote = attach_bare_origin(workspace.path());
    let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("operator-notes.md"), "remote notes\n").unwrap();
    git_commit_all(&peer, "remote notes");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();

    let message = sync_pull_rebase(workspace.path()).unwrap();

    assert!(
        message.starts_with("⚠️"),
        "unexpected sync message: {message}"
    );
    assert!(message.contains("could be overwritten"));
    assert!(message.contains("operator-notes.md"));
    assert!(message.contains("user/source"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        original_head
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("operator-notes.md")).unwrap(),
        "local notes\n"
    );
}

#[test]
fn test_sync_pull_stops_for_untracked_file_that_would_be_overwritten() {
    let workspace = init_workspace(false);
    let remote = attach_bare_origin(workspace.path());
    let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("new-upstream.md"), "remote\n").unwrap();
    git_commit_all(&peer, "remote new upstream");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("new-upstream.md"),
        "local untracked\n",
    )
    .unwrap();

    let message = sync_pull_rebase(workspace.path()).unwrap();

    assert!(
        message.starts_with("⚠️"),
        "unexpected sync message: {message}"
    );
    assert!(message.contains("new-upstream.md"));
    assert!(message.contains("??"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        original_head
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("new-upstream.md")).unwrap(),
        "local untracked\n"
    );
}

#[test]
fn test_sync_pull_autoresolves_operational_local_ahead_generated_conflict() {
    let workspace = init_generated_sync_workspace();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);

    fs::write(
        peer.join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nremote generated row\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote generated index");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nlocal generated row\n",
    )
    .unwrap();
    git_commit_all(workspace.path(), "local operational generated index");

    let message = sync_pull_rebase(workspace.path()).unwrap();

    assert!(
        message.contains("Workspace branch divergence auto-resolved"),
        "unexpected sync message: {message}"
    );
    assert!(message.contains("Auto-resolved generated summary conflicts"));
    assert!(workspace_changes(workspace.path()).unwrap().is_empty());
    assert!(
        fs::read_to_string(workspace.path().join("epics/E0001-demo/INDEX.md"))
            .unwrap()
            .contains("synced E0001-demo T0001")
    );
    git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
}

#[test]
fn test_sync_pull_stops_for_unsafe_local_ahead_commits_without_rebase() {
    let workspace = init_workspace(false);
    let remote = attach_bare_origin(workspace.path());
    let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
    git_commit_all(&peer, "remote add file");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(workspace.path().join("local-only.md"), "local\n").unwrap();
    git_commit_all(workspace.path(), "local unpushed commit");

    let message = sync_pull_rebase(workspace.path()).unwrap();

    assert!(
        message.starts_with("⚠️"),
        "unexpected sync message: {message}"
    );
    assert!(message.contains("non-operational or ambiguous path"));
    assert!(message.contains("local-only.md"));
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD~1"]).unwrap(),
        original_head
    );
}

#[test]
fn test_sync_pull_ignores_dirty_repos_directory_when_fast_forwarding() {
    let workspace = init_workspace(true);
    fs::create_dir_all(workspace.path().join("repos/km-payment/src")).unwrap();
    fs::write(
        workspace.path().join("repos/km-payment/src/index.ts"),
        "local source\n",
    )
    .unwrap();
    let remote = attach_bare_origin(workspace.path());

    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
    git_commit_all(&peer, "remote add file");
    git_ok(&peer, &["push", "origin", "main"]);

    let message = sync_pull_rebase(workspace.path()).unwrap();

    assert_eq!(message, "Pulled 1 remote commit(s).");
    assert!(workspace.path().join("remote-only.md").exists());
    assert_eq!(
        fs::read_to_string(workspace.path().join("repos/km-payment/src/index.ts")).unwrap(),
        "local source\n"
    );
}

#[test]
fn test_commit_and_push_workspace_autoresolves_generated_conflicts() {
    let workspace = init_generated_sync_workspace();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);

    fs::write(
        peer.join("README.md"),
        "# Workspace\n\nremote generated row\n",
    )
    .unwrap();
    fs::write(
        peer.join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nremote generated row\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote generated sync");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("README.md"),
        "# Workspace\n\nlocal generated row\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nlocal generated row\n",
    )
    .unwrap();

    let message = commit_and_push_workspace(
        workspace.path(),
        &[
            "README.md".to_string(),
            "epics/E0001-demo/INDEX.md".to_string(),
        ],
    )
    .unwrap();

    assert!(
        message.contains("Auto-resolved generated summary conflicts"),
        "unexpected sync message: {message}"
    );
    assert!(workspace_changes(workspace.path()).unwrap().is_empty());
    git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
    let readme_on_main = run_git(workspace.path(), ["show", "origin/main:README.md"]).unwrap();
    assert!(readme_on_main.contains("synced E0001-demo T0001"));
}

#[test]
fn test_generated_conflict_autoresolver_refuses_to_stage_regenerated_markers() {
    let workspace = init_generated_sync_workspace();
    fs::write(
            workspace.path().join(".test-bin/pivan-harness"),
            r##"#!/usr/bin/env python3
import sys
from pathlib import Path
root = Path.cwd()
import json
request = json.load(sys.stdin)
assert request['operation'] == 'summaries.regenerate'
epic, task = request['payload']['epic'], request['payload']['task']
epic_dir = root / "epics" / epic
(root / "README.md").write_text(f"# Workspace\n\nsynced {epic} {task}\n")
(epic_dir / "INDEX.md").write_text("# Index\n\n<<<<<<< ours\nstale generated row\n=======\nnew generated row\n>>>>>>> theirs\n")
(epic_dir / "epic.md").write_text("# Epic\n\n**Status:** 🟡 In progress\n\nBody preserved by fake sync.\n")
print(json.dumps(dict(version=1, id=request['id'], operation=request['operation'], ok=True, result=dict(exitCode=0, stdout='', stderr=''), effects=['generated-summaries'], error=None)))
"##,
        )
        .unwrap();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);

    fs::write(
        peer.join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nremote generated row\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote generated index");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nlocal generated row\n",
    )
    .unwrap();
    git_commit_all(workspace.path(), "local generated index");

    let err = push_with_rebase_retry(workspace.path()).unwrap_err();

    assert!(err.contains("Generated summary conflict autoresolver stopped"));
    assert!(err.contains("left conflict markers"));
    assert!(err.contains("epics/E0001-demo/INDEX.md"));
    assert!(!is_rebase_in_progress(workspace.path()).unwrap());
}

#[test]
fn test_generated_conflict_autoresolver_stops_for_mixed_unsafe_conflicts() {
    let workspace = init_generated_sync_workspace();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);

    fs::write(
        peer.join("README.md"),
        "# Workspace\n\nremote generated row\n",
    )
    .unwrap();
    fs::write(peer.join("operator-notes.md"), "remote notes\n").unwrap();
    git_commit_all(&peer, "remote mixed sync");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("README.md"),
        "# Workspace\n\nlocal generated row\n",
    )
    .unwrap();
    fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();
    git_commit_all(workspace.path(), "local mixed sync");

    let err = push_with_rebase_retry(workspace.path()).unwrap_err();

    assert!(err.contains("unsafe or ambiguous conflicts remain"));
    assert!(err.contains("operator-notes.md"));
    assert!(!is_rebase_in_progress(workspace.path()).unwrap());
}

#[test]
fn test_epic_notes_conflict_preserves_authored_content() {
    let workspace = init_generated_sync_workspace();
    let notes = "epics/E0001-demo/notes.md";
    fs::write(workspace.path().join(notes), "original idea\n").unwrap();
    git_commit_all(workspace.path(), "notes baseline");
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);
    fs::write(peer.join(notes), "remote idea\n").unwrap();
    git_commit_all(&peer, "remote notes");
    git_ok(&peer, &["push", "origin", "main"]);
    fs::write(workspace.path().join(notes), "local idea\n").unwrap();
    git_commit_all(workspace.path(), "local notes");
    let local_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

    let err = push_with_rebase_retry(workspace.path()).unwrap_err();

    assert!(err.contains("unsafe or ambiguous conflicts remain"));
    assert!(err.contains(notes));
    assert!(!is_rebase_in_progress(workspace.path()).unwrap());
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        local_head
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join(notes)).unwrap(),
        "local idea\n"
    );
    assert_eq!(
        run_git(&peer, ["show", &format!("origin/main:{notes}")]).unwrap(),
        "remote idea\n"
    );
}

#[test]
fn test_generated_conflict_autoresolver_stops_for_ambiguous_epic_md_conflict() {
    let workspace = init_generated_sync_workspace();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);

    fs::write(
        peer.join("epics/E0001-demo/epic.md"),
        "# Epic\n\n**Status:** 🟡 In progress\n\nRemote human prose.\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote epic prose");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("epics/E0001-demo/epic.md"),
        "# Epic\n\n**Status:** 🟡 In progress\n\nLocal human prose.\n",
    )
    .unwrap();
    git_commit_all(workspace.path(), "local epic prose");

    let err = push_with_rebase_retry(workspace.path()).unwrap_err();

    assert!(err.contains("unsafe or ambiguous conflicts remain"));
    assert!(err.contains("epics/E0001-demo/epic.md"));
    assert!(!is_rebase_in_progress(workspace.path()).unwrap());
}

#[test]
fn test_generated_conflict_autoresolver_stops_when_checklists_are_missing() {
    let workspace = init_generated_workspace_without_checklists();
    let remote = attach_bare_origin(workspace.path());
    let peer_parent = tempfile::tempdir().unwrap();
    let peer = peer_parent.path().join("peer");
    clone_peer(remote.path(), &peer);

    fs::write(
        peer.join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nremote generated row\n",
    )
    .unwrap();
    git_commit_all(&peer, "remote generated index");
    git_ok(&peer, &["push", "origin", "main"]);

    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nlocal generated row\n",
    )
    .unwrap();
    git_commit_all(workspace.path(), "local generated index");

    let err = push_with_rebase_retry(workspace.path()).unwrap_err();

    assert!(err.contains("no task checklists found"));
    assert!(!is_rebase_in_progress(workspace.path()).unwrap());
}

#[test]
fn test_feature_branch_sync_skips_hidden_worktree_push() {
    let workspace = init_workspace(false);
    let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0150-task");
    fs::create_dir_all(&task_dir).unwrap();
    fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
    let source_dir = workspace.path().join("repohub-gui/src");
    fs::create_dir_all(&source_dir).unwrap();
    fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
    git_commit_all(workspace.path(), "add sync fixtures");
    let _remote = attach_bare_origin(workspace.path());

    git_ok(workspace.path(), &["checkout", "-b", "feature/t0150"]);
    fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
    fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

    let message = commit_and_push_workspace(
        workspace.path(),
        &[
            "epics/E0007-repohub-gui/T0150-task/trace.md".to_string(),
            "repohub-gui/src/App.tsx".to_string(),
        ],
    )
    .unwrap();

    assert!(
        message.contains("operational state sync skipped"),
        "unexpected sync message: {message}"
    );
    assert!(message.contains("hidden worktree"));
    assert_eq!(
        current_branch(workspace.path()).unwrap(),
        Some("feature/t0150".to_string())
    );

    git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
    let trace_on_main = run_git(
        workspace.path(),
        [
            "show",
            "origin/main:epics/E0007-repohub-gui/T0150-task/trace.md",
        ],
    )
    .unwrap();
    let source_on_main = run_git(
        workspace.path(),
        ["show", "origin/main:repohub-gui/src/App.tsx"],
    )
    .unwrap();

    assert_eq!(trace_on_main, "old trace\n");
    assert_eq!(source_on_main, "old source\n");
    let active_status = workspace_changes(workspace.path()).unwrap();
    assert!(active_status
        .iter()
        .any(|change| change.path.ends_with("trace.md")));
    assert!(active_status
        .iter()
        .any(|change| change.path.ends_with("App.tsx")));
}

#[test]
fn test_list_all_git_changes_from_root_all_clean() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);

    let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

    assert!(statuses.is_empty());
    let inventory = scan_git_status_from_root(workspace.path(), true).unwrap();
    assert_eq!(inventory.len(), 1);
    assert!(inventory[0].files.is_empty());
    assert_eq!(inventory[0].repo_root, canonical_display(workspace.path()));
}

#[test]
fn test_complete_scan_retains_clean_external_roots() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let repo = init_nested_repo(workspace.path(), "clean-repo");
    let inventory = scan_git_status_from_root(workspace.path(), true).unwrap();
    let status = inventory
        .iter()
        .find(|status| status.repo_root == canonical_display(&repo))
        .unwrap();
    assert!(status.files.is_empty());
    assert_eq!(status.repo_name.as_deref(), Some("clean-repo"));
    assert!(list_all_git_changes_from_root(workspace.path())
        .unwrap()
        .is_empty());
    fs::write(repo.join("src/main.ts"), "dirty\n").unwrap();
    let changes = list_all_git_changes_from_root(workspace.path()).unwrap();
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].files.len(), 1);
    fs::write(repo.join(".git/index"), "invalid index").unwrap();
    assert!(scan_git_status_from_root(workspace.path(), true).is_err());
    assert!(list_all_git_changes_from_root(workspace.path())
        .unwrap()
        .is_empty());
}

#[test]
fn test_list_all_git_changes_from_root_one_dirty_external_canonical_repo() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let repo_path = init_nested_repo(workspace.path(), "km-payment");
    fs::write(repo_path.join("src/main.ts"), "console.log('dirty');\n").unwrap();

    let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

    assert_eq!(statuses.len(), 1);
    assert_eq!(statuses[0].repo_root, canonical_display(&repo_path));
    assert_eq!(statuses[0].display_name, "km-payment");
    assert_eq!(statuses[0].root_kind, "canonical-clone");
    assert_eq!(statuses[0].root_kind_label, "Canonical clone");
    assert_eq!(statuses[0].repo_name.as_deref(), Some("km-payment"));
    assert_eq!(statuses[0].worktree_name, None);
    assert_eq!(statuses[0].upstream, None);
    assert_eq!(statuses[0].ahead_by, None);
    assert_eq!(statuses[0].behind_by, None);
    assert_eq!(statuses[0].files.len(), 1);
    assert_eq!(
        statuses[0].files[0].repo_relative_path,
        "km-payment/src/main.ts"
    );
}

#[test]
fn test_list_all_git_changes_from_root_multiple_dirty_repos_sorted() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let km_zeta = init_nested_repo(workspace.path(), "km-zeta");
    let km_alpha = init_nested_repo(workspace.path(), "km-alpha");

    fs::write(workspace.path().join("README.md"), "dirty root\n").unwrap();
    fs::write(km_zeta.join("src/main.ts"), "console.log('z');\n").unwrap();
    fs::write(km_alpha.join("src/main.ts"), "console.log('a');\n").unwrap();

    let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

    assert_eq!(statuses.len(), 3);
    assert_eq!(statuses[0].repo_root, canonical_display(workspace.path()));
    assert_eq!(statuses[0].root_kind, "harness-control");
    assert_eq!(statuses[1].repo_root, canonical_display(&km_alpha));
    assert_eq!(statuses[2].repo_root, canonical_display(&km_zeta));
    assert_eq!(
        statuses[1].files[0].repo_relative_path,
        "km-alpha/src/main.ts"
    );
    assert_eq!(
        statuses[2].files[0].repo_relative_path,
        "km-zeta/src/main.ts"
    );
}

#[test]
fn test_list_all_git_changes_from_root_includes_feature_worktree_roots() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let worktree_path = init_feature_worktree_repo(workspace.path(), "repohub-gui", "t0152");
    let inventory = scan_git_status_from_root(workspace.path(), true).unwrap();
    let clean = inventory
        .iter()
        .find(|status| status.repo_root == canonical_display(&worktree_path))
        .unwrap();
    assert!(clean.files.is_empty());
    assert_eq!(clean.root_kind, "feature-worktree");
    assert!(list_all_git_changes_from_root(workspace.path())
        .unwrap()
        .is_empty());
    fs::write(
        worktree_path.join("src/App.tsx"),
        "export const dirty = true;\n",
    )
    .unwrap();

    let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

    assert_eq!(statuses.len(), 1);
    assert_eq!(statuses[0].repo_root, canonical_display(&worktree_path));
    assert_eq!(statuses[0].display_name, "repohub-gui / t0152");
    assert_eq!(statuses[0].root_kind, "feature-worktree");
    assert_eq!(statuses[0].root_kind_label, "Feature worktree");
    assert_eq!(statuses[0].repo_name.as_deref(), Some("repohub-gui"));
    assert_eq!(statuses[0].worktree_name.as_deref(), Some("t0152"));
    assert_eq!(
        statuses[0].files[0].repo_relative_path,
        "repohub-gui/t0152/src/App.tsx"
    );
}

#[test]
fn test_list_all_git_changes_from_root_includes_generic_app_support_worktree_roots() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let worktree_path = init_repo_with_src(
        &home
            .path()
            .join("Library/Application Support/com.pivan.app/worktrees/km-payment/t0560"),
        "src/App.tsx",
        "export const clean = true;\n",
    );
    fs::write(
        worktree_path.join("src/App.tsx"),
        "export const dirty = true;\n",
    )
    .unwrap();

    let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

    assert_eq!(statuses.len(), 1);
    assert_eq!(statuses[0].repo_root, canonical_display(&worktree_path));
    assert_eq!(statuses[0].display_name, "km-payment / t0560");
    assert_eq!(statuses[0].root_kind, "feature-worktree");
    assert_eq!(
        statuses[0].files[0].repo_relative_path,
        "km-payment/t0560/src/App.tsx"
    );
}

#[test]
fn test_list_all_git_changes_from_root_ignores_non_git_repository_dirs_and_nested_clones() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let repositories_root = pivan_repositories_root().unwrap();
    fs::create_dir_all(repositories_root.join("not-a-repo/src")).unwrap();
    fs::write(repositories_root.join("not-a-repo/src/main.ts"), "dirty\n").unwrap();
    let legacy_nested = workspace.path().join("repos/legacy-primary");
    init_repo_with_src(&legacy_nested, "src/main.ts", "clean\n");
    fs::write(legacy_nested.join("src/main.ts"), "dirty\n").unwrap();

    let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

    assert!(statuses.is_empty());
}

#[test]
fn test_list_all_git_changes_from_root_without_repositories_dir() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(false);
    fs::write(workspace.path().join("README.md"), "dirty root\n").unwrap();

    let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

    assert_eq!(statuses.len(), 1);
    assert_eq!(statuses[0].repo_root, canonical_display(workspace.path()));
    assert_eq!(statuses[0].files[0].repo_relative_path, "README.md");
}

#[test]
fn test_commit_and_push_selected_commits_only_requested_harness_files() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(false);
    let _workspace_root =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let _remote = attach_bare_origin(workspace.path());

    fs::write(workspace.path().join("README.md"), "selected edit\n").unwrap();
    fs::write(workspace.path().join("selected-new.md"), "selected new\n").unwrap();
    fs::remove_file(workspace.path().join(".gitignore")).unwrap();
    fs::write(workspace.path().join("operator-notes.md"), "leave dirty\n").unwrap();
    fs::write(
        workspace.path().join("unrelated-staged.md"),
        "leave staged\n",
    )
    .unwrap();
    git_ok(workspace.path(), &["add", "unrelated-staged.md"]);
    let unrelated_index = run_git(
        workspace.path(),
        ["ls-files", "--stage", "--", "unrelated-staged.md"],
    )
    .unwrap();

    let message = commit_and_push_selected(
        workspace.path().display().to_string(),
        vec![
            workspace.path().join("README.md").display().to_string(),
            workspace
                .path()
                .join("selected-new.md")
                .display()
                .to_string(),
            workspace.path().join(".gitignore").display().to_string(),
        ],
        Some("test: selected harness files".to_string()),
    )
    .unwrap();

    assert!(
        message.contains("3 selected files"),
        "unexpected message: {message}"
    );
    assert_eq!(
        run_git(workspace.path(), ["log", "-1", "--pretty=%s"])
            .unwrap()
            .trim(),
        "test: selected harness files"
    );
    let status = run_git(
        workspace.path(),
        ["status", "--porcelain=v1", "--untracked-files=all"],
    )
    .unwrap();
    assert!(
        status.contains("?? operator-notes.md"),
        "unselected file should remain dirty: {status}"
    );
    assert!(
        !status.contains("README.md")
            && !status.contains("selected-new.md")
            && !status.contains(".gitignore"),
        "selected files should be clean: {status}"
    );
    assert_eq!(
        run_git(
            workspace.path(),
            ["ls-files", "--stage", "--", "unrelated-staged.md"]
        )
        .unwrap(),
        unrelated_index
    );
    assert!(status.contains("A  unrelated-staged.md"));
    let committed = run_git(
        workspace.path(),
        ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"],
    )
    .unwrap();
    assert_eq!(
        committed.lines().collect::<Vec<_>>(),
        vec![".gitignore", "README.md", "selected-new.md"]
    );
    assert_eq!(
        run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
        run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
    );
}

#[test]
fn test_commit_and_push_selected_rejects_nested_repo_paths() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let workspace = init_workspace(true);
    let _workspace_root =
        crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
    let nested = init_legacy_nested_repo(workspace.path(), "km-payment");
    let _remote = attach_bare_origin(workspace.path());
    fs::write(nested.join("src/main.ts"), "dirty nested\n").unwrap();

    let err = commit_and_push_selected(
        nested.display().to_string(),
        vec![nested.join("src/main.ts").display().to_string()],
        Some("test: nested".to_string()),
    )
    .unwrap_err();

    assert!(err.contains("only supported for the pivan-workspace harness repo"));
}

#[test]
fn test_isolated_workspace_root_guard_ignores_persisted_and_runtime_selection() {
    let _env_guard = crate::test_support::env_guard();
    let contaminated_home = tempfile::tempdir().unwrap();
    let _contaminated_home = crate::test_support::HomeGuard::set(contaminated_home.path());
    let persisted_workspace = init_workspace(false);
    let summary = crate::workspace_ops::select_workspace_root(
        persisted_workspace.path().display().to_string(),
    )
    .unwrap();
    assert_eq!(
        summary.root,
        persisted_workspace.path().display().to_string()
    );

    let isolated_home = tempfile::tempdir().unwrap();
    let fixture_workspace = init_workspace(false);
    let _fixture_root = crate::test_support::IsolatedWorkspaceRootGuard::set(
        fixture_workspace.path(),
        isolated_home.path(),
    );

    let resolved = current_workspace_root().unwrap();
    assert_eq!(
        resolved.canonicalize().unwrap(),
        fixture_workspace.path().canonicalize().unwrap()
    );
    assert_ne!(
        resolved.canonicalize().unwrap(),
        persisted_workspace.path().canonicalize().unwrap()
    );
}

#[test]
fn test_selected_status_paths_include_rename_source() {
    let workspace = init_workspace(false);
    let destination = "my notes -> načrt.md";
    git_ok(workspace.path(), &["mv", "README.md", destination]);

    let selected =
        selected_status_paths_for_commit(workspace.path(), &[destination.to_string()]).unwrap();

    assert_eq!(selected, ["README.md", destination]);
}

fn init_generated_sync_workspace() -> TempDir {
    let workspace = init_workspace(false);
    write_fake_sync_script(workspace.path());
    fs::create_dir_all(workspace.path().join("epics/E0001-demo/T0001-generated")).unwrap();
    fs::write(
        workspace
            .path()
            .join("epics/E0001-demo/T0001-generated/checklist.md"),
        "## Status: 🟡 In progress\n**Progress:** █░░░░░░░░░  10%\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nbase generated row\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/epic.md"),
        "# Epic\n\n**Status:** 🟡 In progress\n\nBase human prose.\n",
    )
    .unwrap();
    fs::write(workspace.path().join("operator-notes.md"), "base notes\n").unwrap();
    git_commit_all(workspace.path(), "add generated sync fixtures");
    workspace
}

fn init_generated_workspace_without_checklists() -> TempDir {
    let workspace = init_workspace(false);
    write_fake_sync_script(workspace.path());
    fs::create_dir_all(workspace.path().join("epics/E0001-demo")).unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/INDEX.md"),
        "# Index\n\nbase generated row\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("epics/E0001-demo/epic.md"),
        "# Epic\n\n**Status:** 🟡 In progress\n",
    )
    .unwrap();
    git_commit_all(
        workspace.path(),
        "add generated sync fixtures without tasks",
    );
    workspace
}

fn write_fake_sync_script(workspace_root: &Path) {
    fs::create_dir_all(workspace_root.join(".test-bin")).unwrap();
    let script = workspace_root.join(".test-bin/pivan-harness");
    fs::write(
            &script,
            r##"#!/usr/bin/env python3
import sys
from pathlib import Path
root = Path.cwd()
import json
request = json.load(sys.stdin)
assert request['operation'] == 'summaries.regenerate'
epic, task = request['payload']['epic'], request['payload']['task']
epic_dir = root / "epics" / epic
(root / "README.md").write_text(f"# Workspace\n\nsynced {epic} {task}\n")
(epic_dir / "INDEX.md").write_text(f"# Index\n\nsynced {epic} {task}\n")
(epic_dir / "epic.md").write_text("# Epic\n\n**Status:** 🟡 In progress\n\nBody preserved by fake sync.\n")
print(json.dumps(dict(version=1, id=request['id'], operation=request['operation'], ok=True, result=dict(exitCode=0, stdout='', stderr=''), effects=['generated-summaries'], error=None)))
"##,
        )
        .unwrap();
    let mut permissions = fs::metadata(&script).unwrap().permissions();
    std::os::unix::fs::PermissionsExt::set_mode(&mut permissions, 0o755);
    fs::set_permissions(&script, permissions).unwrap();
}

fn init_workspace(with_repos_dir: bool) -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("epics")).unwrap();
    fs::create_dir_all(dir.path().join(".agents/skills")).unwrap();
    if with_repos_dir {
        fs::create_dir_all(dir.path().join("repos")).unwrap();
    }
    fs::write(dir.path().join("AGENTS.md"), "").unwrap();
    fs::write(dir.path().join("README.md"), "workspace\n").unwrap();
    fs::write(dir.path().join(".gitignore"), "repos/\n.pivan-state-log/\n").unwrap();

    init_git_repo(dir.path());
    git_commit_all(dir.path(), "init workspace");
    dir
}

fn init_nested_repo(_workspace_root: &Path, name: &str) -> PathBuf {
    let repo_path = pivan_repositories_root().unwrap().join(name);
    init_repo_with_src(&repo_path, "src/main.ts", "console.log('clean');\n")
}

fn init_legacy_nested_repo(workspace_root: &Path, name: &str) -> PathBuf {
    let repo_path = workspace_root.join("repos").join(name);
    init_repo_with_src(&repo_path, "src/main.ts", "console.log('clean');\n")
}

fn init_feature_worktree_repo(_workspace_root: &Path, repo: &str, worktree: &str) -> PathBuf {
    let repo_path = pivan_worktrees_root().unwrap().join(repo).join(worktree);
    init_repo_with_src(&repo_path, "src/App.tsx", "export const clean = true;\n")
}

fn init_repo_with_src(repo_path: &Path, file: &str, content: &str) -> PathBuf {
    fs::create_dir_all(repo_path.join("src")).unwrap();
    fs::write(repo_path.join(file), content).unwrap();
    init_git_repo(repo_path);
    git_commit_all(repo_path, "init nested repo");
    repo_path.to_path_buf()
}

fn attach_bare_origin(workspace_root: &Path) -> TempDir {
    let remote = tempfile::tempdir().unwrap();
    git_ok(remote.path(), &["init", "--bare"]);
    git_ok(
        workspace_root,
        &["remote", "add", "origin", remote.path().to_str().unwrap()],
    );
    git_ok(workspace_root, &["push", "-u", "origin", "HEAD:main"]);
    remote
}

fn clone_peer(remote_path: &Path, peer_path: &Path) {
    let clone_output = Command::new("git")
        .current_dir("/")
        .args([
            "clone",
            "--branch",
            "main",
            remote_path.to_str().unwrap(),
            peer_path.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(
        clone_output.status.success(),
        "git clone failed: {}",
        String::from_utf8_lossy(&clone_output.stderr)
    );
    git_ok(peer_path, &["config", "user.email", "test@example.com"]);
    git_ok(peer_path, &["config", "user.name", "Pivan Tests"]);
}

fn init_git_repo(path: &Path) {
    git_ok(path, &["init", "--initial-branch", "main"]);
    git_ok(path, &["config", "user.email", "test@example.com"]);
    git_ok(path, &["config", "user.name", "Pivan Tests"]);
}

fn git_commit_all(path: &Path, message: &str) {
    git_ok(path, &["add", "-A"]);
    git_ok(path, &["commit", "-m", message]);
}

fn git_ok(path: &Path, args: &[&str]) {
    let output = Command::new("git")
        .arg("-C")
        .arg(path)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "git {:?} failed in {}: {}",
        args,
        path.display(),
        String::from_utf8_lossy(&output.stderr)
    );
}

fn canonical_display(path: &Path) -> String {
    path.canonicalize().unwrap().display().to_string()
}

fn old_scan_query_status(
    root: &Path,
) -> (
    Option<String>,
    Option<String>,
    Option<u32>,
    Option<u32>,
    usize,
) {
    let branch = current_branch(root).ok().flatten();
    let upstream = run_git(
        root,
        ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()
    .map(|value| value.trim().to_string());
    let (ahead, behind) = match upstream {
        Some(_) => run_git(root, ["rev-list", "--left-right", "--count", "HEAD...@{u}"])
            .ok()
            .map(|counts| {
                let mut parts = counts.split_whitespace().map(|v| v.parse::<u32>().ok());
                (parts.next().flatten(), parts.next().flatten())
            })
            .unwrap_or((None, None)),
        None => (None, None),
    };
    let files = run_git(root, ["status", "--porcelain=v1", "--untracked-files=all"])
        .unwrap()
        .lines()
        .count();
    (branch, upstream, ahead, behind, files)
}

#[test]
fn merged_status_scan_matches_separate_queries_for_branch_states() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let remote = attach_bare_origin(workspace.path());
    let repo = pivan_repositories_root().unwrap().join("states");
    let clone_output = Command::new("git")
        .args([
            "clone",
            "-q",
            "--branch",
            "main",
            remote.path().to_str().unwrap(),
        ])
        .arg(&repo)
        .output()
        .unwrap();
    assert!(clone_output.status.success());
    git_ok(&repo, &["config", "user.email", "test@example.com"]);
    git_ok(&repo, &["config", "user.name", "Pivan Tests"]);
    git_ok(&repo, &["push", "-q", "origin", "HEAD:refs/heads/gone"]);
    git_ok(&repo, &["branch", "-q", "gone", "origin/gone"]);
    git_ok(&repo, &["push", "-q", "origin", "--delete", "gone"]);
    git_ok(&repo, &["fetch", "-q", "--prune"]);
    git_ok(&repo, &["branch", "-q", "noup", "HEAD"]);
    git_ok(&repo, &["branch", "-q", "--track", "local-track", "main"]);
    fs::write(repo.join("ahead.md"), "ahead\n").unwrap();
    git_commit_all(&repo, "ahead");
    git_ok(
        workspace.path(),
        &["commit", "--allow-empty", "-m", "behind"],
    );
    git_ok(workspace.path(), &["push", "-q", "origin", "HEAD:main"]);
    git_ok(&repo, &["fetch", "-q"]);
    let unborn = pivan_repositories_root().unwrap().join("unborn");
    fs::create_dir_all(&unborn).unwrap();
    init_git_repo(&unborn);
    fs::write(unborn.join("first.md"), "first\n").unwrap();
    let catalog = NativeCatalog {
        repositories: pivan_repositories_root(),
        worktrees: pivan_worktrees_root(),
    };
    let mut observed = Vec::new();
    for checkout in ["main", "gone", "noup", "local-track", "--detach", "unborn"] {
        let root = if checkout == "unborn" {
            unborn.canonicalize().unwrap()
        } else {
            git_ok(&repo, &["checkout", "-q", checkout]);
            fs::write(repo.join("dirty.md"), checkout).unwrap();
            repo.canonicalize().unwrap()
        };
        let candidate = GitRepoCandidate {
            repo_root: root.clone(),
            display_name: "fixture".into(),
            root_kind: GitRootKind::HarnessControl,
            repo_name: None,
            worktree_name: None,
            display_prefix: None,
        };
        if checkout == "unborn" {
            let error = git_inspection::inspect_candidate(&catalog, &candidate, true).unwrap_err();
            assert!(
                current_branch(&root).is_err() && error.contains("HEAD"),
                "{error}"
            );
            assert!(
                git_inspection::inspect_candidate(&catalog, &candidate, false)
                    .unwrap()
                    .is_none()
            );
            continue;
        }
        let merged = git_inspection::inspect_candidate(&catalog, &candidate, true)
            .unwrap()
            .unwrap();
        let merged = (
            merged.branch,
            merged.upstream,
            merged.ahead_by,
            merged.behind_by,
            merged.files.len(),
        );
        assert_eq!(merged, old_scan_query_status(&root), "{checkout}");
        observed.push((merged.1, merged.2, merged.3));
    }
    assert_eq!(observed[0], (Some("origin/main".into()), Some(1), Some(1)));
    assert_eq!(observed[3], (Some("main".into()), Some(0), Some(1)));
}

#[test]
fn git_entry_discovery_matches_toplevel_without_spawning_git() {
    let _env_guard = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let workspace = init_workspace(true);
    let repositories = pivan_repositories_root().unwrap();
    let worktrees = pivan_worktrees_root().unwrap();
    let primary = init_nested_repo(workspace.path(), "primary");
    let live = worktrees.join("primary/live");
    let stale = worktrees.join("primary/stale");
    fs::create_dir_all(live.parent().unwrap()).unwrap();
    for (path, branch) in [(&live, "live"), (&stale, "stale")] {
        git_ok(
            &primary,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                branch,
                path.to_str().unwrap(),
            ],
        );
    }
    fs::remove_dir_all(primary.join(".git/worktrees/stale")).unwrap();
    fs::create_dir_all(repositories.join("plain/src")).unwrap();
    fs::create_dir_all(repositories.join("empty-git/.git")).unwrap();
    fs::create_dir_all(repositories.join("bad-file")).unwrap();
    fs::write(repositories.join("bad-file/.git"), "not a gitdir\n").unwrap();
    let nested = repositories.join("plain/src/inner");
    init_repo_with_src(&nested, "a.md", "a\n");
    let roots = [
        primary.clone(),
        live.clone(),
        stale.clone(),
        repositories.join("plain"),
        repositories.join("empty-git"),
        repositories.join("bad-file"),
        workspace.path().join("epics"),
    ];
    for path in &roots {
        let expected = resolve_git_root(path)
            .unwrap()
            .filter(|root| *root == path.canonicalize().unwrap());
        assert_eq!(git_entry_root(path), expected, "{}", path.display());
    }
    assert_eq!(
        enclosing_git_root(&workspace.path().join("epics")),
        resolve_git_root(&workspace.path().join("epics")).unwrap()
    );
    let _path = crate::test_support::EnvVarGuard::set("PATH", "/nonexistent");
    let candidates =
        discover_git_repo_candidates(workspace.path(), Some(&repositories), Some(&worktrees))
            .unwrap();
    let names: Vec<_> = candidates.iter().map(|c| c.display_name.clone()).collect();
    assert_eq!(
        names,
        [
            workspace
                .path()
                .file_name()
                .unwrap()
                .to_string_lossy()
                .to_string(),
            "primary".into(),
            "primary / live".into()
        ]
    );
}

#[test]
fn status_scan_runs_git_directly_without_python_or_records() {
    let _env_guard = crate::test_support::env_guard();
    const FIXTURE_HOME: &str = "PIVAN_STATUS_SCAN_TEST_HOME";
    let Some(home) = std::env::var_os(FIXTURE_HOME).map(PathBuf::from) else {
        let home = tempfile::tempdir().unwrap();
        let output = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "git_ops::tests::status_scan_runs_git_directly_without_python_or_records",
            ])
            .env(FIXTURE_HOME, home.path())
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(home.path().join("state-log/git-operations").is_dir());
        return;
    };
    let workspace = init_workspace(true);
    let _selection = crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), &home);
    let repo = init_nested_repo(workspace.path(), "direct");
    fs::write(repo.join("src/main.ts"), "dirty\n").unwrap();
    let store = home.join("state-log");
    let _store = crate::test_support::EnvVarGuard::set("PIVAN_STATE_LOG_DIR", &store);
    let selected = crate::managed_git_tools::select("git").unwrap();
    let direct = crate::managed_git_tools::direct_query().unwrap();
    assert_eq!(direct.get_program(), std::ffi::OsStr::new(&selected.path));
    assert_ne!(
        crate::managed_git_tools::command("git").get_program(),
        std::ffi::OsStr::new(&selected.path)
    );
    let statuses = list_all_git_changes(true).unwrap();
    assert_eq!(statuses.len(), 2);
    assert_eq!(statuses[1].files.len(), 1);
    assert!(!store.join("git-operations").exists());
    run_git(
        &repo,
        ["-c", "diff.autoRefreshIndex=false", "diff", "--quiet"],
    )
    .ok();
    let records = fs::read_dir(store.join("git-operations"))
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .count();
    assert_eq!(records, 1);
}

mod divergence;
