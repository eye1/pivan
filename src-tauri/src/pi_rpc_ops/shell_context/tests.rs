use super::*;
use std::process::Command;
use tempfile::tempdir;

fn write_pi_rpc_shell_context_file(
    path: &Path,
    workspace_root: &Path,
    repositories_root: &Path,
    worktree_root: &Path,
    context: &Option<PiRpcShellContextInput>,
) -> Result<(), String> {
    write_context_file(
        path,
        workspace_root,
        repositories_root,
        worktree_root,
        context,
        installed_harness_python(),
    )
}

#[test]
fn pi_rpc_shell_context_handles_non_ascii_epic_slug_without_panic() {
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path();
    let output = root.join("context.sh");
    let context = Some(PiRpcShellContextInput {
        task_path: Some(
            root.join("epics/E123é-demo/T0001-task")
                .to_string_lossy()
                .into_owned(),
        ),
        ..Default::default()
    });
    write_pi_rpc_shell_context_file(&output, root, root, root, &context).ok();
    let legacy_context = Some(PiRpcShellContextInput {
        task_path: Some(
            root.join("epics/E0001-example/T001-old")
                .to_string_lossy()
                .into_owned(),
        ),
        ..Default::default()
    });
    let result = write_pi_rpc_shell_context_file(&output, root, root, root, &legacy_context);
    assert!(result.unwrap_err().contains("T0001–T9999"));
}

fn render_fixture_context(
    path: &Path,
    workspace_root: &Path,
    repositories_root: &Path,
    worktree_root: &Path,
    context: Option<&PiRpcShellContextInput>,
    harness_python: &str,
) -> String {
    let routing = routing_lines(
        workspace_root,
        repositories_root,
        worktree_root,
        context,
        harness_python,
    );
    render_pi_rpc_shell_context(path, &routing, "/fixture/git-adapter")
}

fn bash_without_session_env() -> Command {
    let mut command = Command::new("/bin/bash");
    command.env_remove("BASH_ENV");
    for (key, _) in std::env::vars_os() {
        if key.to_string_lossy().starts_with("PIVAN_") {
            command.env_remove(key);
        }
    }
    command
}

#[cfg(unix)]
#[test]
fn bash_without_session_env_drops_inherited_source_exports() {
    let _environment = crate::test_support::env_guard();
    let _leaked = crate::test_support::EnvVarGuard::set("PIVAN_SOURCE_REPO_1_NAME", "leaked");
    let output = bash_without_session_env()
        .args(["-c", "printf '%s' \"${PIVAN_SOURCE_REPO_1_NAME-unset}\""])
        .output()
        .unwrap();
    assert!(output.status.success());
    assert_eq!(String::from_utf8(output.stdout).unwrap(), "unset");
}

#[test]
fn pi_rpc_shell_context_rejects_legacy_paths_before_writing() {
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path();
    let output = root.join("context.sh");
    for name in [
        "T001-old",
        "T0000-zero",
        "T10000-overflow",
        "T０００１-unicode",
    ] {
        let context = Some(PiRpcShellContextInput {
            task_path: Some(
                root.join("epics/E0001-example")
                    .join(name)
                    .to_string_lossy()
                    .into_owned(),
            ),
            ..Default::default()
        });
        let result = write_pi_rpc_shell_context_file(&output, root, root, root, &context);
        assert!(result.unwrap_err().contains("T0001–T9999"));
        assert!(!output.exists());
    }
}

#[cfg(unix)]
#[test]
fn pi_rpc_written_context_defaults_python_for_task_and_no_task() {
    use std::os::unix::fs::PermissionsExt;
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path();
    let runtime = root.join("managed Python");
    fs::write(
            &runtime,
            "#!/bin/sh\nif [ \"$1\" = -I ] && [ \"$2\" = -B ] && [ \"$3\" = -c ]; then echo 3.12.99; else echo managed-default; fi\n",
        )
        .unwrap();
    fs::set_permissions(&runtime, fs::Permissions::from_mode(0o755)).unwrap();
    for context in [
        None,
        Some(PiRpcShellContextInput {
            task_path: Some(
                root.join("epics/E0005-demo/T0926-test")
                    .to_string_lossy()
                    .into(),
            ),
            ..Default::default()
        }),
    ] {
        let path = root.join("context.sh");
        write_pi_rpc_shell_context_file(&path, root, root, root, &context).unwrap();
        let adapter = crate::managed_python::adapter_dir(&path).join("python3");
        assert!(fs::read_to_string(&adapter)
            .unwrap()
            .contains(installed_harness_python()));
        crate::managed_python::materialize(&path, &runtime.to_string_lossy()).unwrap();
        let output = bash_without_session_env()
            .args([
                "-ec",
                r#"
python3
export original_path="$PATH"
export original_git="$(command -v git)"
export check_path='test "$PATH" = "$original_path"'
/bin/bash -ec 'python3; /bin/bash -ec "$check_path"; test "$PATH" = "$original_path"'
PATH=/usr/bin:/bin /bin/bash -ec 'test "$(command -v git)" = "$original_git"; python3'
test -n "$PIVAN_WORKSPACE_ROOT"
"#,
            ])
            .env("BASH_ENV", &path)
            .env("PATH", "/usr/bin:/bin")
            .env_remove("VIRTUAL_ENV")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(
            String::from_utf8_lossy(&output.stdout),
            "managed-default\nmanaged-default\nmanaged-default\n"
        );
    }
}

#[test]
fn shell_context_replaces_bytes_without_changing_mode_and_cleans_failed_rename() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = tempdir().unwrap();
    let root = fixture.path();
    let path = root.join("context.sh");
    let write = || write_pi_rpc_shell_context_file(&path, root, root, root, &None);
    let reader = root.join("reader");
    fs::write(&reader, b"old context").unwrap();
    write().unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions(),
        fs::metadata(&reader).unwrap().permissions()
    );

    fs::remove_file(&path).unwrap();
    fs::set_permissions(&reader, fs::Permissions::from_mode(0o640)).unwrap();
    fs::hard_link(&reader, &path).unwrap();
    write().unwrap();
    let git = crate::managed_git_tools::child_path("").unwrap();
    let routing = routing_lines(root, root, root, None, installed_harness_python());
    let expected = render_pi_rpc_shell_context(&path, &routing, git.trim_end_matches(':'))
        + &crate::managed_python::shell_context(&path);
    assert_eq!(fs::read(&path).unwrap(), expected.as_bytes());
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o640
    );
    assert_eq!(fs::read(&reader).unwrap(), b"old context");

    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    fs::write(path.join("keep"), b"prior").unwrap();
    let entries_before = fs::read_dir(root).unwrap().count();
    assert!(write()
        .unwrap_err()
        .starts_with("Failed to write Pi RPC shell context"));
    assert_eq!(fs::read(path.join("keep")).unwrap(), b"prior");
    assert_eq!(fs::read_dir(root).unwrap().count(), entries_before);
}

#[test]
fn pi_rpc_shell_context_exports_roots_and_known_task_facts_only() {
    let content = render_fixture_context(
        Path::new("/fixture/context.sh"),
        Path::new("/workspace root"),
        Path::new("/repos root"),
        Path::new("/worktrees root"),
        Some(&PiRpcShellContextInput {
            task_path: Some("/workspace root/epics/E0007-demo/T0001-task".to_string()),
            epic_id: Some("E0007".to_string()),
            epic_path: Some("/workspace root/epics/E0007-demo".to_string()),
            repo_name: Some("repo's-name".to_string()),
            repo_path: Some("bad\npath".to_string()),
            ..Default::default()
        }),
        installed_harness_python(),
    );

    assert!(content.contains("export PIVAN_WORKSPACE_ROOT='/workspace root'"));
    assert!(content.contains("export PIVAN_HARNESS_PYTHON='/Library/Pivan/python/bin/python3'"));
    assert!(
        content.contains("export PIVAN_TASK_PATH='/workspace root/epics/E0007-demo/T0001-task'")
    );
    assert!(content.contains("export PIVAN_EPIC_ID='E0007'"));
    assert!(content.contains("export PIVAN_REPO_NAME='repo'\\''s-name'"));
    assert!(content.contains("unset PIVAN_REPO_PATH"));
    assert!(content.contains("export PIVAN_SOURCE_REPO_COUNT='0'"));
    assert!(content.contains("\"$__pivan_context_python\" -I -B - \"$PIVAN_TASK_PATH\""));
    assert!(!content.contains("bad\npath"));
}

#[test]
fn tool_boundary_context_manifest_matches_native_writer_and_literal_quoting() {
    use sha2::{Digest, Sha256};
    let root = tempdir().unwrap();
    let path = root.path().join("context.sh");
    write_pi_rpc_shell_context_file(
        &path,
        root.path(),
        root.path(),
        root.path(),
        &Some(PiRpcShellContextInput {
            repo_name: Some("repo's-name".into()),
            ..Default::default()
        }),
    )
    .unwrap();
    let script = fs::read(&path).unwrap();
    let value: serde_json::Value = serde_json::from_slice(
        &fs::read(crate::tool_boundary_context::manifest_path(&path)).unwrap(),
    )
    .unwrap();
    assert_eq!(
        value["startupSha256"],
        format!("{:x}", Sha256::digest(&script))
    );
    assert_eq!(
        value["literals"],
        serde_json::json!({
            "PIVAN_WORKSPACE_ROOT": root.path(),
            "PIVAN_REPOSITORIES_ROOT": root.path(),
            "PIVAN_WORKTREE_ROOT": root.path(),
            "PIVAN_HARNESS_PYTHON": installed_harness_python(),
            "PIVAN_REPO_NAME": "repo's-name",
        })
    );
    assert!(Path::new(value["pathPrepend"].as_str().unwrap()).is_absolute());
    assert_eq!(
        value["pythonBin"],
        crate::managed_python::adapter_dir(&path).to_str().unwrap()
    );
}

#[cfg(unix)]
#[test]
fn tool_boundary_context_startup_preserves_cwd_and_source_exports_with_isolated_imports() {
    let root = tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let task = workspace.join("epics/E0005-pivan/T0825-context");
    let scratch = test_task_scratch(&task);
    fs::create_dir_all(scratch.join("source-worktree")).unwrap();
    write_kanban(
        &task,
        serde_json::json!([{"name":"pivan","featureBranch":"fixture","pullRequests":[]} ]),
    );
    fs::write(
        workspace.join("json.py"),
        "raise ImportError('project module must not import')\n",
    )
    .unwrap();
    let startup = workspace.join("context.sh");
    fs::write(
        &startup,
        render_fixture_context(
            &startup,
            &workspace,
            &workspace.join("repos"),
            &workspace.join("trees"),
            Some(&PiRpcShellContextInput {
                task_path: Some(task.to_string_lossy().into_owned()),
                ..Default::default()
            }),
            &test_python3_path(),
        ),
    )
    .unwrap();
    let output = bash_without_session_env()
        .current_dir(&workspace)
        .args([
            "-c",
            "pwd -P; printf '%s|%s' \"$PIVAN_SOURCE_REPO\" \"$PIVAN_SOURCE_WORKTREE\"",
        ])
        .env("BASH_ENV", &startup)
        .env("PYTHONPATH", &workspace)
        .output()
        .unwrap();
    assert!(output.status.success());
    assert!(
        output.stderr.is_empty(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(
        String::from_utf8(output.stdout).unwrap(),
        format!(
            "{}\npivan|{}",
            workspace.display(),
            scratch.join("source-worktree").display()
        )
    );
}

fn test_python3_path() -> String {
    std::env::var_os("PATH")
        .and_then(|path| {
            std::env::split_paths(&path)
                .map(|dir| dir.join("python3"))
                .find(|candidate| candidate.is_file())
        })
        .unwrap_or_else(|| PathBuf::from("/usr/bin/python3"))
        .to_string_lossy()
        .to_string()
}

pub(in crate::pi_rpc_ops) fn test_task_scratch(task: &Path) -> PathBuf {
    fs::create_dir_all(task).unwrap();
    fs::write(task.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
    let scratch = task
        .ancestors()
        .nth(3)
        .unwrap()
        .join("scratch.noindex/E0005/T0825");
    fs::create_dir_all(&scratch).unwrap();
    scratch
}

fn source_shell_context_env(task_path: &Path, command: &str) -> String {
    let context_file = test_task_scratch(task_path).join("context.sh");
    fs::write(
        &context_file,
        render_fixture_context(
            &context_file,
            task_path.ancestors().nth(3).unwrap(),
            Path::new("/repos root"),
            Path::new("/worktrees root"),
            Some(&PiRpcShellContextInput {
                task_path: Some(task_path.to_string_lossy().to_string()),
                ..Default::default()
            }),
            &test_python3_path(),
        ),
    )
    .unwrap();
    let output = bash_without_session_env()
        .arg("-c")
        .arg(command)
        .env("BASH_ENV", &context_file)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "bash failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

pub(in crate::pi_rpc_ops) fn write_kanban(task_path: &Path, repositories: serde_json::Value) {
    fs::write(
        task_path.join("kanban.json"),
        serde_json::json!({ "schemaVersion": 1, "repositories": repositories }).to_string(),
    )
    .unwrap();
}

#[cfg(unix)]
#[test]
fn pi_rpc_shell_context_nested_bash_preserves_overrides_unsets_and_source_snapshot() {
    let dir = tempdir().unwrap();
    let task = dir.path().join("epics/E0005-pivan/T0825-task");
    let scratch = test_task_scratch(&task);
    fs::create_dir(scratch.join("source-worktree")).unwrap();
    write_kanban(
        &task,
        serde_json::json!([{"name":"pivan","featureBranch":"fixture","pullRequests":[]}]),
    );
    let output = source_shell_context_env(
        &task,
        r#"
set -e
export expected_scratch="$PIVAN_TASK_SCRATCH"
test "$PIVAN_SOURCE_REPO_1_NAME" = pivan
unset PIVAN_TASK_PATH PIVAN_SOURCE_REPO_1_NAME
PIVAN_WORKSPACE_ROOT='/fixture workspace' PIVAN_REPOSITORIES_ROOT='/fixture repos' PIVAN_WORKTREE_ROOT='/fixture trees' /bin/bash -ec '
  test "$PIVAN_WORKSPACE_ROOT" = "/fixture workspace"
  test "$PIVAN_REPOSITORIES_ROOT" = "/fixture repos"
  test "$PIVAN_WORKTREE_ROOT" = "/fixture trees"
  test "${PIVAN_TASK_PATH+set}" != set
  test "${PIVAN_SOURCE_REPO_1_NAME+set}" != set
  test "$PIVAN_SOURCE_REPO" = pivan
  test "$PIVAN_SOURCE_REPO_COUNT" = 1
  test "$PIVAN_TASK_SCRATCH" = "$expected_scratch"
  printf "%s" "$PIVAN_SOURCE_FEATURE_BRANCH"
'
"#,
    );
    assert_eq!(output, "fixture");
}

#[cfg(unix)]
#[test]
fn pi_rpc_shell_context_child_with_a_different_startup_path_loads_full_context() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let child_context = root.join("child's context.sh");
    let parent_context = root.join("parent.sh");
    let task = root.join("epics/E0005-pivan/T0825-child");
    fs::create_dir(test_task_scratch(&task).join("source-worktree")).unwrap();
    write_kanban(
        &task,
        serde_json::json!([{"name":"child-source","featureBranch":"fresh","pullRequests":[]}]),
    );
    let child_input = PiRpcShellContextInput {
        task_path: Some(task.to_str().unwrap().into()),
        ..Default::default()
    };
    for (startup, repos, trees, input) in [
        (&parent_context, "/parent repos", "/parent trees", None),
        (
            &child_context,
            "/child repos",
            "/child trees",
            Some(&child_input),
        ),
    ] {
        let content = render_fixture_context(
            startup,
            root,
            Path::new(repos),
            Path::new(trees),
            input,
            &test_python3_path(),
        );
        fs::write(startup, content).unwrap();
    }
    let output = bash_without_session_env()
        .args([
            "-ec",
            r#"
export PIVAN_REPO_NAME=stale
BASH_ENV="$1" /bin/bash -ec '
  test "$PIVAN_REPOSITORIES_ROOT" = "/child repos"
  test "$PIVAN_WORKTREE_ROOT" = "/child trees"
  test "${PIVAN_REPO_NAME+set}" != set
  test "$PIVAN_LOADED_SHELL_CONTEXT" = "$BASH_ENV"
  printf "%s|%s" "$PIVAN_TASK_PATH" "$PIVAN_SOURCE_REPO"
'
"#,
            "parent",
        ])
        .arg(&child_context)
        .env("BASH_ENV", &parent_context)
        .output()
        .unwrap();
    assert!(output.status.success(), "{:?}", output.stderr);
    assert_eq!(
        String::from_utf8(output.stdout).unwrap(),
        format!("{}|child-source", task.display())
    );
}

#[cfg(unix)]
#[test]
fn pi_rpc_shell_context_recovers_runtime_and_late_source_setup_without_restart() {
    use std::os::unix::fs::symlink;
    let dir = tempdir().unwrap();
    let task = dir.path().join("epics/E0005-pivan/T0825-task with spaces");
    fs::create_dir_all(test_task_scratch(&task).join("")).unwrap();
    let runtime = dir.path().join("managed python");
    let context = test_task_scratch(&task).join("context.sh");
    fs::write(
        &context,
        render_fixture_context(
            &context,
            dir.path(),
            dir.path(),
            dir.path(),
            Some(&PiRpcShellContextInput {
                task_path: Some(task.to_string_lossy().to_string()),
                ..Default::default()
            }),
            runtime.to_str().unwrap(),
        ),
    )
    .unwrap();
    let inspect = || {
        let output = bash_without_session_env()
                .args(["-c", "printf '%s|%s|%s' \"$PIVAN_SOURCE_REPO_COUNT\" \"${PIVAN_SOURCE_REPO-unset}\" \"${PIVAN_SOURCE_REPO_1_NAME-unset}\""])
                .env("BASH_ENV", &context)
                .output().unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout).unwrap()
    };
    assert!(Path::new(&test_python3_path()).is_file());
    assert_eq!(inspect(), "0|unset|unset");
    fs::create_dir_all(test_task_scratch(&task).join("source-worktree")).unwrap();
    write_kanban(
        &task,
        serde_json::json!([{
            "name": "pivan", "baseBranch": "main", "featureBranch": "t0868", "pullRequests": []
        }]),
    );
    assert_eq!(inspect(), "0|unset|unset");
    symlink(test_python3_path(), &runtime).unwrap();
    assert_eq!(inspect(), "1|pivan|pivan");
    fs::write(task.join("kanban.json"), "invalid json").unwrap();
    assert_eq!(inspect(), "0|unset|unset");
}

#[cfg(unix)]
#[test]
fn tool_log_origin_captures_actual_late_source_context_and_freezes_aliases() {
    use std::os::unix::fs::symlink;
    let fixture = tempdir().unwrap();
    let workspace = fixture.path().canonicalize().unwrap();
    let task = workspace.join("epics/E0005-pivan/T0825-origin fixture");
    let scratch = test_task_scratch(&task);
    let old_tree = workspace.join("old-tree");
    let new_tree = workspace.join("new-tree");
    fs::create_dir(&old_tree).unwrap();
    fs::create_dir(&new_tree).unwrap();
    let alias = scratch.join("source-worktree");
    symlink(&old_tree, &alias).unwrap();
    write_kanban(
        &task,
        serde_json::json!([{"name":"pivan","baseBranch":"main","featureBranch":"fixture","pullRequests":[]} ]),
    );
    let context = scratch.join("context.sh");
    fs::write(
        &context,
        render_fixture_context(
            &context,
            &workspace,
            &workspace.join("repos"),
            &workspace.join("trees"),
            Some(&PiRpcShellContextInput {
                task_path: Some(task.to_string_lossy().into_owned()),
                ..Default::default()
            }),
            &test_python3_path(),
        ),
    )
    .unwrap();
    let capture = |call: &str| {
        let receipt = scratch.join(format!("{call}.json"));
        let output = bash_without_session_env()
            .current_dir(&workspace)
            .args(["-c", "__pivan_capture_log_origin; printf unchanged"])
            .env("BASH_ENV", &context)
            .env("PIVAN_LOG_ORIGIN_RECEIPT", &receipt)
            .env("PIVAN_LOG_OWNER_WORKSPACE", &workspace)
            .env("PIVAN_LOG_ORIGIN_CALL", call)
            .env("PIVAN_LOG_ORIGIN_INVOCATION", format!("opaque-{call}"))
            .env("PIVAN_LOG_ORIGIN_SESSION", "actual-pi-session")
            .env("PI_SESSION_ID", "external-rpc-session")
            .env("SYNTHETIC_SECRET", "never-retain")
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, b"unchanged");
        assert!(output.stderr.is_empty());
        let raw = fs::read(&receipt).unwrap();
        assert!(raw.len() <= 65536);
        let value: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        assert_eq!(value["toolCallId"], call);
        assert_eq!(value["sessionId"], "actual-pi-session");
        assert_eq!(value["invocationId"], format!("opaque-{call}"));
        assert!(!String::from_utf8(raw).unwrap().contains("never-retain"));
        value
    };
    let before = capture("before");
    assert_eq!(
        before["values"]["PIVAN_SOURCE_WORKTREE"],
        old_tree.to_string_lossy().as_ref()
    );
    assert_eq!(
        before["pathAliases"][alias.to_str().unwrap()],
        old_tree.to_string_lossy().as_ref()
    );
    fs::remove_file(&alias).unwrap();
    symlink(&new_tree, &alias).unwrap();
    let after = capture("after");
    assert_eq!(
        after["values"]["PIVAN_SOURCE_WORKTREE"],
        new_tree.to_string_lossy().as_ref()
    );
    assert_eq!(
        before["values"]["PIVAN_SOURCE_WORKTREE"],
        old_tree.to_string_lossy().as_ref()
    );
    fs::write(task.join("kanban.json"), "invalid metadata").unwrap();
    assert!(capture("unproven")["values"]["PIVAN_SOURCE_WORKTREE"].is_null());
}
#[test]
fn pi_rpc_shell_context_exports_one_repo_default_and_indexed_source_context() {
    let dir = tempdir().unwrap();
    let task_path = dir.path().join("epics/E0005-pivan/T0825-task with spaces");
    fs::create_dir_all(test_task_scratch(&task_path).join("source-worktree")).unwrap();
    write_kanban(
        &task_path,
        serde_json::json!([
            {
                "name": "pivan",
                "baseBranch": "origin/main",
                "featureBranch": "t0826-source-context",
                "pullRequests": []
            }
        ]),
    );

    let output = source_shell_context_env(
            &task_path,
            "printf 'repo=%s\ncount=%s\nidx=%s\nworktree=%s\nbase=%s\n' \"${PIVAN_SOURCE_REPO-}\" \"${PIVAN_SOURCE_REPO_COUNT-}\" \"${PIVAN_SOURCE_REPO_1_NAME-}\" \"${PIVAN_SOURCE_REPO_1_WORKTREE-}\" \"${PIVAN_SOURCE_BASE_BRANCH-}\"",
        );

    assert!(output.contains("repo=pivan\n"));
    assert!(output.contains("count=1\n"));
    assert!(output.contains("idx=pivan\n"));
    assert!(output.contains(&format!(
        "worktree={}\n",
        test_task_scratch(&task_path)
            .join("source-worktree")
            .display()
    )));
    assert!(output.contains("base=origin/main\n"));
}

#[cfg(unix)]
#[test]
fn pi_rpc_shell_context_multiple_allocations_export_only_corroborated_default() {
    use std::os::unix::fs::symlink;
    let dir = tempdir().unwrap();
    let task = dir.path().join("epics/E0005-pivan/T0825-task");
    let scratch = test_task_scratch(&task);
    let target = dir.path().join("default-tree");
    fs::create_dir(&target).unwrap();
    let output = Command::new("git")
        .args(["init", "-b", "default-branch"])
        .arg(&target)
        .output()
        .unwrap();
    assert!(output.status.success());
    fs::create_dir_all(scratch.join("source-worktrees")).unwrap();
    let alias = scratch.join("source-worktrees/pivan");
    symlink(&target, &alias).unwrap();
    write_kanban(
        &task,
        serde_json::json!([
            {"name":"pivan", "featureBranch":"secondary", "baseBranch":"other"},
            {"name":"pivan", "featureBranch":"default-branch", "baseBranch":"main"}
        ]),
    );
    let inspect = "printf '%s|%s|%s|%s' \"$PIVAN_SOURCE_REPO_COUNT\" \"${PIVAN_SOURCE_FEATURE_BRANCH-unset}\" \"${PIVAN_SOURCE_BASE_BRANCH-unset}\" \"${PIVAN_SOURCE_REPO_2_NAME-unset}\"";
    assert_eq!(
        source_shell_context_env(&task, inspect),
        "1|default-branch|main|unset"
    );
    fs::remove_file(&alias).unwrap();
    assert_eq!(
        source_shell_context_env(&task, inspect),
        "0|unset|unset|unset"
    );
}

#[test]
fn pi_rpc_shell_context_exports_multi_repo_indexed_context_without_default() {
    let dir = tempdir().unwrap();
    let task_path = dir.path().join("epics/E0005-pivan/T0825-task");
    fs::create_dir_all(test_task_scratch(&task_path).join("source-worktrees/pivan")).unwrap();
    fs::create_dir_all(test_task_scratch(&task_path).join("source-worktrees/pivan-workspace"))
        .unwrap();
    write_kanban(
        &task_path,
        serde_json::json!([
            {
                "name": "pivan",
                "baseBranch": "origin/main",
                "featureBranch": "t0826-pivan",
                "pullRequests": []
            },
            {
                "name": "pivan-workspace",
                "baseBranch": "origin/main",
                "featureBranch": "t0826-workspace",
                "pullRequests": []
            }
        ]),
    );

    let output = source_shell_context_env(
            &task_path,
            "printf 'default=%s\ncount=%s\nrepo1=%s\nrepo2=%s\nworktree2=%s\n' \"${PIVAN_SOURCE_REPO-<unset>}\" \"${PIVAN_SOURCE_REPO_COUNT-}\" \"${PIVAN_SOURCE_REPO_1_NAME-}\" \"${PIVAN_SOURCE_REPO_2_NAME-}\" \"${PIVAN_SOURCE_REPO_2_WORKTREE-}\"",
        );

    assert!(output.contains("default=<unset>\n"));
    assert!(output.contains("count=2\n"));
    assert!(output.contains("repo1=pivan\n"));
    assert!(output.contains("repo2=pivan-workspace\n"));
    assert!(output.contains(&format!(
        "worktree2={}\n",
        test_task_scratch(&task_path)
            .join("source-worktrees/pivan-workspace")
            .display()
    )));
}

#[test]
fn pi_rpc_shell_context_omits_source_context_when_alias_or_feature_branch_is_missing() {
    let dir = tempdir().unwrap();
    let task_path = dir.path().join("epics/E0005-pivan/T0825-task");
    fs::create_dir_all(test_task_scratch(&task_path).join("")).unwrap();
    write_kanban(
        &task_path,
        serde_json::json!([
            {
                "name": "pivan",
                "baseBranch": "origin/main",
                "featureBranch": "",
                "pullRequests": []
            },
            {
                "name": "pivan-workspace",
                "baseBranch": "origin/main",
                "featureBranch": "t0826-workspace",
                "pullRequests": []
            }
        ]),
    );

    let output = source_shell_context_env(
            &task_path,
            "printf 'default=%s\ncount=%s\nrepo1=%s\n' \"${PIVAN_SOURCE_REPO-<unset>}\" \"${PIVAN_SOURCE_REPO_COUNT-}\" \"${PIVAN_SOURCE_REPO_1_NAME-<unset>}\"",
        );

    assert!(output.contains("default=<unset>\n"));
    assert!(output.contains("count=0\n"));
    assert!(output.contains("repo1=<unset>\n"));
}

#[test]
fn pi_rpc_shell_context_shell_escapes_source_values() {
    let dir = tempdir().unwrap();
    let task_path = dir.path().join("epics/E0005-pivan/T0825-task");
    fs::create_dir_all(test_task_scratch(&task_path).join("source-worktree")).unwrap();
    write_kanban(
        &task_path,
        serde_json::json!([
            {
                "name": "repo's name",
                "baseBranch": "origin/main",
                "featureBranch": "feature/quote's-safe",
                "pullRequests": []
            }
        ]),
    );

    let output = source_shell_context_env(
            &task_path,
            "printf 'repo=%s\nfeature=%s\n' \"${PIVAN_SOURCE_REPO-}\" \"${PIVAN_SOURCE_FEATURE_BRANCH-}\"",
        );

    assert!(output.contains("repo=repo's name\n"));
    assert!(output.contains("feature=feature/quote's-safe\n"));
}
