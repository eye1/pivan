use super::*;

#[test]
fn shallow_directory_admission_is_parent_first_and_backwards_defaulted() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir_all(root.join("scratch.noindex/physical/nested")).unwrap();
    fs::write(root.join("scratch.noindex/file"), "fixture").unwrap();
    assert!(validate_shallow_directory(&root, &root.join("scratch.noindex")).is_ok());
    assert!(
        validate_shallow_directory(&root, &root.join("scratch.noindex/physical/nested")).is_ok()
    );
    assert!(
        validate_shallow_directory(&root, &root.join("scratch.noindex/missing/nested")).is_ok()
    );
    for path in [
        root.join("scratch.noindex/file"),
        root.join("scratch.noindex/../escape"),
        root.join("tmp-lookalike"),
        PathBuf::from("/foreign"),
    ] {
        assert!(
            validate_shallow_directory(&root, &path).is_err(),
            "{}",
            path.display()
        );
    }
    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), root.join("scratch.noindex/alias")).unwrap();
        std::os::unix::fs::symlink(root.join("absent"), root.join("scratch.noindex/broken"))
            .unwrap();
        assert!(
            validate_shallow_directory(&root, &root.join("scratch.noindex/alias/child")).is_err()
        );
        assert!(
            validate_shallow_directory(&root, &root.join("scratch.noindex/broken/child")).is_err()
        );
    }
    let legacy: WatchInterests =
        serde_json::from_str(r#"{"gitLive":false,"liveWorkspaceFiles":[]}"#).unwrap();
    assert!(legacy.shallow_workspace_directories.is_empty());
}
use pivan_domain::watching::is_ignored;

#[test]
fn logical_discovery_roots_are_not_native_coverage_assertions() {
    let dir = tempfile::tempdir().unwrap();
    let workspace = dir.path().join("workspace");
    let repositories = dir.path().join("application support").join("repositories");
    let worktrees = dir.path().join("application support").join("worktrees");
    fs::create_dir_all(repositories.join("repo-a/.git/refs/heads")).unwrap();
    fs::create_dir_all(worktrees.join("repo-a/task-a")).unwrap();
    fs::write(
        worktrees.join("repo-a/task-a/.git"),
        "gitdir: ../../../repositories/repo-a/.git/worktrees/task-a\n",
    )
    .unwrap();
    fs::create_dir_all(repositories.join("repo-a/.git/worktrees/task-a/refs")).unwrap();

    let roots = collect_watch_roots(
        workspace.clone(),
        Some(repositories.clone()),
        Some(worktrees.clone()),
        true,
    )
    .unwrap();

    assert!(roots.contains(&WatchRoot::recursive(workspace, true)));
    assert!(roots.contains(&WatchRoot::non_recursive(repositories.clone(), true)));
    assert!(roots.contains(&WatchRoot::recursive(
        repositories.join("repo-a/.git"),
        false
    )));
    assert!(roots.contains(&WatchRoot::non_recursive(worktrees.clone(), true)));
    assert!(roots.contains(&WatchRoot::non_recursive(worktrees.join("repo-a"), false)));
    assert!(roots.contains(&WatchRoot::non_recursive(
        repositories.join("repo-a"),
        false
    )));
    assert!(roots.contains(&WatchRoot::non_recursive(
        worktrees.join("repo-a/task-a"),
        false
    )));
}

#[test]
fn git_pointer_targets_reject_foreign_paths_and_aliases_before_subscription() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let allowed = root.join("configured");
    let foreign = root.join("foreign/.git");
    fs::create_dir_all(allowed.join("repo/.git/worktrees/task")).unwrap();
    fs::create_dir_all(&foreign).unwrap();
    assert!(configured_git_directory(&foreign, std::slice::from_ref(&allowed)).is_none());
    let direct = allowed.join("repo/.git/worktrees/task");
    assert_eq!(
        configured_git_directory(&direct.join("../task"), std::slice::from_ref(&allowed)),
        Some(direct.clone())
    );
    #[cfg(unix)]
    {
        let alias = allowed.join("alias");
        std::os::unix::fs::symlink(&foreign, &alias).unwrap();
        assert!(configured_git_directory(&alias, std::slice::from_ref(&allowed)).is_none());
    }
}

#[test]
fn live_scratch_admission_rejects_aliases_foreign_paths_and_directories() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir_all(root.join("scratch.noindex/task")).unwrap();
    assert!(validate_live_file(&root, &root.join("scratch.noindex/task/missing.md")).is_ok());
    assert!(validate_live_file(&root, &root.join("scratch.noindex/task")).is_err());
    assert!(validate_live_file(&root, &root.join("scratch.noindex/../foreign.md")).is_err());
    assert!(validate_live_file(&root, Path::new("/foreign/file.md")).is_err());
    assert!(validate_live_file(&root, &root.join("epics/E0001-a/T0001-b/plan.md")).is_ok());
    assert!(validate_live_file(&root, &root.join("epics/E0001-a/decisions.md")).is_ok());
    for rejected in [
        "epics/E0001-a/T0001-b",
        "epics/E0001-a/T0001-b/evidence/log.txt",
        "epics/E0001-a/T0001-b/.git/HEAD",
        "epics/E0001-a/content/x.md",
        "epics/E0005-pivan/task-templates/x.md",
        "epics/E0001-a/T1/x.md",
        "epics/E0001-a/notes.md",
        "README.md",
    ] {
        fs::create_dir_all(root.join("epics/E0001-a/T0001-b")).unwrap();
        assert!(
            validate_live_file(&root, &root.join(rejected)).is_err(),
            "{rejected}"
        );
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(
            root.join("foreign-target"),
            root.join("scratch.noindex/source-alias"),
        )
        .unwrap();
        assert!(validate_live_file(
            &root,
            &root.join("scratch.noindex/source-alias/never-stat.md")
        )
        .unwrap_err()
        .contains("aliases"));
    }
}

#[cfg(unix)]
#[test]
fn source_alias_candidates_are_preview_only_with_fresh_bounded_admission() {
    use std::os::unix::fs::symlink;
    let _guard = crate::test_support::env_guard();
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let workspace = base.join("workspace with spaces");
    let worktrees = base.join("configured worktrees");
    let target = worktrees.join("assessment-workflow/task");
    let scratch = workspace.join("scratch.noindex/E0009/T0008");
    fs::create_dir_all(scratch.join("source-worktrees")).unwrap();
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("local-code-word.md"), "harmless fixture").unwrap();
    fs::write(scratch.join("real.md"), "real scratch").unwrap();
    let foreign = base.join("configured worktrees-sibling");
    fs::create_dir_all(&foreign).unwrap();
    fs::write(foreign.join("outside.md"), "untouched").unwrap();
    symlink(&target, scratch.join("source-worktree")).unwrap();
    symlink(
        &target,
        scratch.join("source-worktrees/assessment-workflow"),
    )
    .unwrap();
    symlink(&foreign, scratch.join("escape")).unwrap();
    symlink(base.join("missing"), scratch.join("broken")).unwrap();
    let _worktrees =
        crate::test_support::EnvVarGuard::set("PIVAN_WORKTREE_ROOT", worktrees.as_os_str());
    let _repositories = crate::test_support::EnvVarGuard::set(
        "PIVAN_REPOSITORIES_ROOT",
        base.join("repositories").as_os_str(),
    );
    let preview = |file: &Path| {
        crate::workspace_ops::ensure_workspace_or_worktree_preview_path(
            &workspace,
            file.to_str().unwrap(),
        )
    };
    let aliases = [
        scratch.join("source-worktree/local-code-word.md"),
        scratch.join("source-worktrees/assessment-workflow/local-code-word.md"),
    ];
    for alias in &aliases {
        assert!(validate_live_file(&workspace, alias)
            .unwrap_err()
            .contains("aliases"));
        assert_eq!(
            fs::read_to_string(preview(alias).unwrap()).unwrap(),
            "harmless fixture"
        );
    }
    let rejected = [
        scratch.join("escape/outside.md"),
        scratch.join("broken/file.md"),
        scratch.join("source-worktree/missing.md"),
        scratch.join("source-worktree"),
        scratch.join("../escape.md"),
    ];
    let mut interests = WatchInterests {
        git_live: true,
        live_workspace_files: aliases
            .iter()
            .chain(rejected.iter())
            .cloned()
            .chain([scratch.join("real.md"), aliases[0].clone()])
            .collect(),
        ..Default::default()
    };
    let outcome = admit_live_files(&workspace, &mut interests, preview);
    assert_eq!(
        interests,
        WatchInterests {
            git_live: true,
            live_workspace_files: vec![scratch.join("real.md")],
            ..Default::default()
        }
    );
    assert_eq!(outcome.preview_only_files.len(), 2);
    assert_eq!(outcome.rejected_workspace_files.len(), rejected.len());
    let wire = serde_json::to_value(&outcome).unwrap();
    assert_eq!(wire["previewOnlyFiles"].as_array().unwrap().len(), 2);
    assert_eq!(
        wire["rejectedWorkspaceFiles"].as_array().unwrap().len(),
        rejected.len()
    );
    fs::remove_file(scratch.join("source-worktree")).unwrap();
    symlink(&foreign, scratch.join("source-worktree")).unwrap();
    assert!(preview(&scratch.join("source-worktree/outside.md")).is_err());
    let mut changed = WatchInterests {
        git_live: true,
        live_workspace_files: vec![scratch.join("source-worktree/outside.md")],
        ..Default::default()
    };
    let outcome = admit_live_files(&workspace, &mut changed, preview);
    assert!(outcome.preview_only_files.is_empty());
    assert_eq!(outcome.rejected_workspace_files.len(), 1);
    assert!(changed.live_workspace_files.is_empty());
    assert!(changed.git_live);
    assert_eq!(
        fs::read_to_string(foreign.join("outside.md")).unwrap(),
        "untouched"
    );
}

#[test]
fn selected_and_canonical_git_metadata_are_not_ignored() {
    assert!(!is_ignored(Path::new("/ws/.git/index")));
    assert!(!is_ignored(Path::new("/ws/.git/HEAD")));
    assert!(!is_ignored(Path::new("/ws/.git/packed-refs")));
    assert!(!is_ignored(Path::new("/ws/.git/refs/heads/main")));
    assert!(!is_ignored(Path::new("/ws/.git/logs/HEAD")));
    assert!(!is_ignored(Path::new("/app/repositories/foo/.git/index")));
    assert!(!is_ignored(Path::new(
        "/app/worktrees/foo/t0152/.git/worktrees/t0152/HEAD"
    )));
}

#[test]
fn watcher_lifecycle_reuses_current_root_and_replaces_obsolete_root() {
    assert!(!watcher_root_needs_replacement(
        Some(Path::new("/workspace/current")),
        Path::new("/workspace/current")
    ));
    assert!(watcher_root_needs_replacement(
        Some(Path::new("/workspace/old")),
        Path::new("/workspace/current")
    ));
    assert!(watcher_root_needs_replacement(
        None,
        Path::new("/workspace/current")
    ));
}

#[test]
fn watch_scope_rejects_legacy_workspace_repos_but_keeps_canonical_roots() {
    let scope = WatchScope::new(
        PathBuf::from("/ws"),
        Some(PathBuf::from("/app/repositories")),
        Some(PathBuf::from("/app/worktrees")),
    );
    assert!(scope.is_legacy_workspace_repo_path(Path::new("/ws/repos/foo/src/main.rs")));
    assert!(scope.is_legacy_workspace_repo_path(Path::new("/ws/repos/foo/.git/index")));
    assert!(!scope.is_legacy_workspace_repo_path(Path::new("/app/repositories/foo/src/main.rs")));
    assert!(scope.contains(Path::new("/app/repositories/foo/src/main.rs")));
    assert!(scope.contains(Path::new("/app/worktrees/foo/t0571/src/main.rs")));
    assert!(!scope.contains(Path::new("/outside/foo/src/main.rs")));
    assert!(scope.rejects_external_source_path(Path::new("/app/repositories/foo/src/main.rs")));
    assert!(scope.rejects_external_source_path(Path::new("/app/worktrees/foo/t0571/src/main.rs")));
    assert!(!scope.rejects_external_source_path(Path::new("/app/repositories/foo/.git/HEAD")));
    assert!(!scope.rejects_external_source_path(Path::new("/app/repositories/foo")));
}

#[test]
fn noisy_git_directory_paths_are_ignored() {
    assert!(is_ignored(Path::new("/ws/.git/objects/abc")));
    assert!(is_ignored(Path::new("/ws/repos/foo/.git/config")));
    assert!(is_ignored(Path::new("/ws/repos/foo/.git/hooks/pre-commit")));
    assert!(is_ignored(Path::new(
        "/ws/repos/foo/.git/worktrees/t0152/gitdir"
    )));
    assert!(is_ignored(Path::new("/ws/.git")));
}

#[test]
fn ignore_node_modules() {
    assert!(is_ignored(Path::new("/ws/node_modules/react/index.js")));
    assert!(is_ignored(Path::new("/ws/app/node_modules/pkg/foo")));
}

#[test]
fn ignore_dist_coverage_target() {
    assert!(is_ignored(Path::new("/ws/dist/bundle.js")));
    assert!(is_ignored(Path::new("/ws/coverage/lcov.info")));
    assert!(is_ignored(Path::new("/ws/target/debug/build")));
}

#[test]
fn ignore_cache_and_ide_dirs() {
    assert!(is_ignored(Path::new(
        "/ws/__pycache__/module.cpython-311.pyc"
    )));
    assert!(is_ignored(Path::new("/ws/.pytest_cache/v/cache/nodeids")));
    assert!(is_ignored(Path::new("/ws/.idea/workspace.xml")));
    assert!(is_ignored(Path::new("/ws/.vscode/settings.json")));
    assert!(is_ignored(Path::new("/ws/.pi/extensions/cache.json")));
}

#[test]
fn ignore_ds_store() {
    assert!(is_ignored(Path::new("/ws/.DS_Store")));
    assert!(is_ignored(Path::new("/ws/subdir/.DS_Store")));
}

#[test]
fn ignore_state_log_dir() {
    assert!(is_ignored(Path::new(
        "/ws/.pivan-state-log/2026-05-10.jsonl"
    )));
}

#[test]
fn ignore_next_and_build_dirs() {
    assert!(is_ignored(Path::new("/ws/.next/server/pages/index.html")));
    assert!(is_ignored(Path::new("/ws/build/output.txt")));
}

#[test]
fn non_ignored_paths() {
    assert!(!is_ignored(Path::new("/ws/src/main.rs")));
    assert!(!is_ignored(Path::new(
        "/ws/epics/E0001-foo/T0001-bar/checklist.md"
    )));
    assert!(!is_ignored(Path::new("/ws/repos/my-repo/src/App.tsx")));
    assert!(!is_ignored(Path::new("/ws/README.md")));
    assert!(!is_ignored(Path::new("/ws/package.json")));
}

#[test]
fn ignore_case_sensitive() {
    assert!(!is_ignored(Path::new("/ws/.GIT/objects")));
}

#[test]
fn build_script_not_ignored() {
    assert!(!is_ignored(Path::new("/ws/build-script.sh")));
}
