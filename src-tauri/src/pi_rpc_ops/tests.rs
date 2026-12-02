use super::events::{
    finalize_pending_file_edit, finalized_edit_diff_payload, pending_file_edit,
    pending_file_edit_from_args_json, PendingFileEdit,
};
use super::*;
use crate::pi_attachments::{create_temp_image_attachment, delete_temp_image_attachment};
use crate::pi_history::{load_session_activity, session_activity_diff_payload};
use crate::pi_protocol::{assistant_failure, input_path, sanitize_diagnostic};
use crate::pi_rpc_diff::diff_payload_from_pi_tool_diff;
use crate::test_support::{env_guard, HomeGuard};
use base64::Engine;
use pivan_domain::pi_live::{
    final_tool_call_args_and_name, streaming_tool_call_update_id, PiRpcSkippedReason,
    ToolCallAccumulatorEntry, TOOL_CALL_STREAM_EMIT_MIN_BYTES,
};
use std::ffi::OsString;
use tempfile::tempdir;

struct EnvVarGuard {
    key: &'static str,
    previous: Option<OsString>,
}

impl EnvVarGuard {
    fn set(key: &'static str, value: impl AsRef<std::ffi::OsStr>) -> Self {
        let previous = std::env::var_os(key);
        std::env::set_var(key, value);
        Self { key, previous }
    }
}

impl Drop for EnvVarGuard {
    fn drop(&mut self) {
        match &self.previous {
            Some(previous) => std::env::set_var(self.key, previous),
            None => std::env::remove_var(self.key),
        }
    }
}

fn capture_handle_output(
    f: impl FnOnce(&mut PiRpcSessionHandle) -> Result<(), String>,
) -> Result<String, String> {
    let dir = tempdir().unwrap();
    let output_path = dir.path().join("stdin.jsonl");
    let mut child = std::process::Command::new("python3")
        .args([
            "-c",
            "import pathlib, sys; pathlib.Path(sys.argv[1]).write_bytes(sys.stdin.buffer.read())",
            output_path.to_str().unwrap(),
        ])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();

    let result = {
        let stdin = child.stdin.take().unwrap();
        let mut handle = PiRpcSessionHandle {
            tool_boundary_guard: None,
            recovery: Default::default(),
            stdin,
            child_pid: child.id(),
            shell_context_path: None,
            task_created_channel: None,
            resource_lease: None,
            successor_channel: None,
            start_channel: None,
            delegation: Default::default(),
            task_path: None,
            notification: Default::default(),
            ownership: None,
            guided_images: None,
            prompt_images: Default::default(),
        };
        f(&mut handle)
    };

    let status = child.wait().unwrap();
    assert!(status.success());
    result?;
    Ok(fs::read_to_string(output_path).unwrap())
}

#[test]
fn broken_successor_evidence_does_not_prevent_abort() {
    let dir = tempdir().unwrap();
    let output = capture_handle_output(|handle| {
        handle.successor_channel = Some(dir.path().join("missing-channel"));
        handle.send_abort()?;
        handle.send_raw(r#"{"type":"abort"}"#)
    })
    .unwrap();
    assert_eq!(output.lines().count(), 2);
    for line in output.lines() {
        assert_eq!(
            serde_json::from_str::<JsonValue>(line).unwrap()["type"],
            "abort"
        );
    }
}

fn capture_send_raw_output(input: &str) -> Result<String, String> {
    capture_handle_output(|handle| handle.send_raw(input))
}

#[test]
fn pi_rpc_command_args_disable_extension_discovery_and_load_pivan_guard() {
    let guard_path = Path::new("/pivan/guard.ts");

    assert_eq!(
        pi_rpc_command_args(guard_path, Path::new("/pivan/skill package")),
        vec![
            "--mode".to_string(),
            "rpc".to_string(),
            "--no-extensions".to_string(),
            "--extension".to_string(),
            "/pivan/guard.ts".to_string(),
            "--extension".to_string(),
            "/pivan/pivanSessionCatalog.ts".to_string(),
            "--extension".to_string(),
            "/pivan/pivanToolPromptWording.ts".to_string(),
            "--extension".to_string(),
            "/pivan/skill package".to_string(),
            "--append-system-prompt".to_string(),
            "/pivan/skill package/pivan-skill-context.txt".to_string(),
            "--append-system-prompt".to_string(),
            QUESTIONNAIRE_CLARIFICATION.to_string(),
        ]
    );
}

#[test]
fn claude_code_resource_is_explicit_future_process_only_and_keeps_guards() {
    let _environment = crate::test_support::env_guard();
    let dir = tempfile::tempdir().unwrap();
    let _bundle = crate::test_support::EnvVarGuard::set("PIVAN_BUNDLED_PI_CLI_DIR", dir.path());
    let original = pi_rpc_command_args(Path::new("/guard.ts"), Path::new("/skills"));
    let mut off = original.clone();
    append_claude_code_extension(&mut off, false, None).unwrap();
    assert_eq!(off, original); // Disabled does not even resolve the extension.
    assert!(append_claude_code_extension(&mut off, true, None).is_err());
    let root = dir
        .path()
        .join("node_modules/@earendil-works/pi-claude-code");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/index.ts"), "fixture").unwrap();
    fs::write(root.join("LICENSE"), "MIT").unwrap();
    let mut enabled = original.clone();
    append_claude_code_extension(&mut enabled, true, None).unwrap();
    assert_eq!(&enabled[..original.len()], &original);
    assert_eq!(enabled[original.len()], "--extension");
    assert_eq!(
        enabled.last().unwrap(),
        root.join("src/index.ts").to_str().unwrap()
    );
    assert!(enabled.iter().any(|arg| arg == "--no-extensions"));
    assert_eq!(off, original); // Existing process arguments are not hot-mutated.
}

#[test]
fn catalog_extension_materialization_preserves_complete_packaged_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("pivanSessionCatalog.ts");
    materialize_pivan_session_catalog(&path).unwrap();
    let source = include_str!("../../../src/piExtensions/pivanSessionCatalog.ts");
    assert_eq!(fs::read_to_string(&path).unwrap(), source);
    fs::write(&path, "incomplete old asset").unwrap();
    materialize_pivan_session_catalog(&path).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), source);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn tool_prompt_wording_extension_materializes_packaged_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(PIVAN_TOOL_PROMPT_WORDING_FILE);
    fs::write(&path, "stale extension").unwrap();
    materialize_pivan_tool_prompt_wording(&path).unwrap();
    assert_eq!(
        fs::read_to_string(path).unwrap(),
        PIVAN_TOOL_PROMPT_WORDING_SOURCE
    );
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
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
        assert!(result.unwrap_err().contains("migration required"));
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
        let output = std::process::Command::new("/bin/bash")
            .args([
                "-ec",
                "python3; /bin/bash -ec 'python3'; test -n \"$PIVAN_WORKSPACE_ROOT\"",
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
            "managed-default\nmanaged-default\n"
        );
    }
}

#[test]
fn pi_rpc_shell_context_exports_roots_and_known_task_facts_only() {
    let content = render_pi_rpc_shell_context(
        Path::new("/workspace root"),
        Path::new("/repos root"),
        Path::new("/worktrees root"),
        Some(&PiRpcShellContextInput {
            task_path: Some("/workspace root/epics/E0007-demo/T0001-task".to_string()),
            epic_id: Some("E0007".to_string()),
            epic_path: Some("/workspace root/epics/E0007-demo".to_string()),
            repo_name: Some("repo's-name".to_string()),
            repo_path: Some("bad\npath".to_string()),
        }),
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
    assert_eq!(value["literals"]["PIVAN_REPO_NAME"], "repo's-name");
    assert!(value["literals"].get("PIVAN_SOURCE_WORKTREE").is_none());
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
    // A safe authored failure sentinel, not a historical command or private input.
    fs::write(
        workspace.join("json.py"),
        "raise ImportError('project module must not import')\n",
    )
    .unwrap();
    let startup = workspace.join("context.sh");
    fs::write(
        &startup,
        render_pi_rpc_shell_context_with_harness_python(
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
    let output = Command::new("/bin/bash")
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

fn test_task_scratch(task: &Path) -> PathBuf {
    fs::create_dir_all(task).unwrap();
    fs::write(task.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
    let scratch = task.ancestors().nth(3).unwrap().join("tmp/E0005/T0825");
    fs::create_dir_all(&scratch).unwrap();
    scratch
}

fn source_shell_context_env(task_path: &Path, command: &str) -> String {
    let context_file = test_task_scratch(task_path).join("context.sh");
    fs::write(
        &context_file,
        render_pi_rpc_shell_context_with_harness_python(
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
    let output = std::process::Command::new("/bin/bash")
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

fn write_kanban(task_path: &Path, repositories: serde_json::Value) {
    fs::write(
        task_path.join("kanban.json"),
        serde_json::json!({ "schemaVersion": 1, "repositories": repositories }).to_string(),
    )
    .unwrap();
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
        render_pi_rpc_shell_context_with_harness_python(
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
        let output = Command::new("/bin/bash")
                .args(["-c", "printf '%s|%s|%s' \"$PIVAN_SOURCE_REPO_COUNT\" \"${PIVAN_SOURCE_REPO-unset}\" \"${PIVAN_SOURCE_REPO_1_NAME-unset}\""])
                .env("BASH_ENV", &context)
                .output().unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout).unwrap()
    };
    // Ambient Python exists, but cannot mask the missing managed executable.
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
    // Test-only interpreter alias: proves actual Bash exports, not Python 3.12 installation.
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
        render_pi_rpc_shell_context_with_harness_python(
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
        let output = Command::new("/bin/bash")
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

#[test]
fn pi_rpc_child_path_preserves_augmented_launch_path() {
    let _env_guard = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let _path = EnvVarGuard::set("PATH", "/usr/bin:/bin");

    let path = pi_rpc_child_path().unwrap();

    assert!(path.contains("/usr/bin"));
}

#[test]
fn pivan_root_env_defaults_use_app_owned_roots() {
    let _env_guard = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());

    assert_eq!(
        pivan_repositories_root().unwrap(),
        home.path()
            .join("Library/Application Support/com.pivan.app/repositories")
    );
    assert_eq!(
        pivan_worktrees_root().unwrap(),
        home.path()
            .join("Library/Application Support/com.pivan.app/worktrees")
    );
}

#[test]
fn session_support_without_any_home_returns_a_resolution_error() {
    let _env_guard = env_guard();
    let _home = EnvVarGuard::set("HOME", "");
    let _account_home = crate::app_paths::set_account_home_override(None);
    assert!(materialize_pivan_tool_boundary_guard()
        .unwrap_err()
        .contains("Cannot resolve home directory"));
}

#[test]
fn session_support_uses_account_home_when_non_root_home_drifts() {
    let _env_guard = env_guard();
    let account_home = tempdir().unwrap();
    let _home = HomeGuard::set(Path::new("/var/root"));
    let _account_home =
        crate::app_paths::set_account_home_override(Some(account_home.path().to_path_buf()));
    let _uid = crate::app_paths::set_process_uid_override(Some(501));

    let guard_path = materialize_pivan_tool_boundary_guard().unwrap();
    let support = pivan_app_support_dir().unwrap();
    assert!(support.starts_with(account_home.path()));
    assert_eq!(guard_path.parent().unwrap(), support.join("pi-extensions"));
    assert!(guard_path.is_file());
}

#[test]
fn materialize_pivan_tool_boundary_guard_writes_packaged_source() {
    let _env_guard = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());

    let guard_path = materialize_pivan_tool_boundary_guard().unwrap();

    assert_eq!(
        guard_path,
        home.path().join(
            "Library/Application Support/com.pivan.app/pi-extensions/pivanBoundaryRuntime.mjs"
        )
    );
    for (name, source) in BOUNDARY_ASSETS {
        assert_eq!(
            fs::read_to_string(guard_path.parent().unwrap().join(name)).unwrap(),
            *source
        );
    }
    // Optional local diagnostic export of the actual native-produced bytes.
    // Ordinary CI still executes every assertion above; no test is skipped.
    if let Some(output) = std::env::var_os("PIVAN_BOUNDARY_SMOKE_EXPORT") {
        let output = PathBuf::from(output);
        assert!(output.is_absolute() && !output.exists());
        fs::create_dir_all(output.join("extensions")).unwrap();
        for (name, _) in BOUNDARY_ASSETS {
            fs::copy(
                guard_path.parent().unwrap().join(name),
                output.join("extensions").join(name),
            )
            .unwrap();
        }
        let workspace = output.join("workspace");
        let task = workspace.join("epics/E0005-pivan/T0825-native-smoke");
        let scratch = test_task_scratch(&task);
        fs::create_dir_all(scratch.join("source-worktree")).unwrap();
        write_kanban(
            &task,
            serde_json::json!([{"name":"fixture","featureBranch":"fixture","pullRequests":[]} ]),
        );
        fs::write(workspace.join("safe.txt"), "native fixture\n").unwrap();
        write_pi_rpc_shell_context_file(
            &output.join("context.sh"),
            &workspace,
            &output.join("repos"),
            &output.join("trees"),
            &Some(PiRpcShellContextInput {
                task_path: Some(task.to_string_lossy().into_owned()),
                ..Default::default()
            }),
        )
        .unwrap();
        let mut mode = crate::tool_boundary_guard::SessionToolBoundaryGuard::new(&output).unwrap();
        for name in ["baseline", "shadow", "strict"] {
            mode.publish_options(true, Some(name)).unwrap();
            fs::copy(mode.config_path(), output.join(format!("mode-{name}.json"))).unwrap();
        }
        mode.publish(false).unwrap();
        fs::copy(mode.config_path(), output.join("mode-off.json")).unwrap();
    }
}

#[test]
fn pi_spawn_error_names_guarded_rpc_command() {
    let message =
        format_pi_spawn_error(std::io::Error::new(std::io::ErrorKind::NotFound, "missing"));

    assert!(
        message.contains("pi --mode rpc --no-extensions --extension <pivan-tool-boundary-guard>")
    );
}

#[test]
fn test_map_text_delta() {
    let raw = r#"{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Hello"}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::TextDelta(d) => assert_eq!(d, "Hello"),
        other => panic!("Expected TextDelta, got {:?}", other),
    }
}

#[test]
fn test_map_text_delta_with_cumulative_usage() {
    let raw = r#"{"type":"message_update","usage":{"input":100,"output":1,"cacheRead":0,"cacheWrite":0,"totalTokens":101,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"assistantMessageEvent":{"type":"text_delta","delta":"Hello"}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::TextDelta(d) => assert_eq!(d, "Hello"),
        other => panic!("Expected TextDelta, got {:?}", other),
    }
}

#[test]
fn test_map_thinking_delta() {
    let raw = r#"{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"Let me think..."}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::ThinkingDelta(d) => assert_eq!(d, "Let me think..."),
        other => panic!("Expected ThinkingDelta, got {:?}", other),
    }
}

#[test]
fn test_map_tool_use() {
    let raw = r#"{"type":"tool_execution_start","toolCallId":"call_1","toolName":"bash","args":{"command":"ls -la"}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::ToolUse {
            id, name, input, ..
        } => {
            assert_eq!(id, "call_1");
            assert_eq!(name, "bash");
            assert_eq!(input["command"], "ls -la");
        }
        other => panic!("Expected ToolUse, got {:?}", other),
    }
}

#[test]
fn test_map_tool_result() {
    let raw = r#"{"type":"tool_execution_end","toolCallId":"call_1","result":{"content":[{"type":"text","text":"total 42"}],"details":{"diff":"-1 old\n+1 new"}},"isError":false}"#;
    match map_raw_event(raw) {
        PiRpcEvent::ToolResult {
            tool_use_id,
            content,
            is_error,
            details,
            ..
        } => {
            assert_eq!(tool_use_id, "call_1");
            assert_eq!(content, "total 42");
            assert!(!is_error);
            assert_eq!(details.unwrap()["diff"], "-1 old\n+1 new");
        }
        other => panic!("Expected ToolResult, got {:?}", other),
    }
}

#[test]
fn pi_087_actionable_boundaries_do_not_settle() {
    for event in [
        serde_json::json!({"type":"turn_end", "message":{"role":"assistant", "content":[]}, "toolResults":[], "messageEntryId":"a", "toolResultEntryIds":[], "entries":[], "continue":true, "context":{"canContinue":true}, "outcome":"completed"}),
        serde_json::json!({"type":"agent_before_settle", "entries":[], "continue":true, "context":{"canContinue":true}, "outcome":"completed"}),
        serde_json::json!({"type":"entry_appended", "entry":{"type":"context_edit", "targetId":"a", "replacement":null}}),
    ] {
        assert!(!matches!(
            map_raw_event(&event.to_string()),
            PiRpcEvent::AgentSettled { .. }
        ));
    }
}

#[test]
fn pi_150_additive_metadata_preserves_terminal_and_tool_authority() {
    for aborted in [false, true] {
        let raw = serde_json::json!({"type":"agent_settled", "aborted":aborted});
        assert!(matches!(
            map_raw_event(&raw.to_string()),
            PiRpcEvent::AgentSettled { aborted: Some(value) } if value == aborted
        ));
    }
    let raw = serde_json::json!({
        "type":"tool_execution_end", "toolCallId":"pi150", "toolName":"read",
        "durationMs":12, "isError":true,
        "result":{"content":[{"type":"text", "text":"- path: missing"}]}
    });
    match map_raw_event(&raw.to_string()) {
        PiRpcEvent::ToolResult {
            tool_use_id,
            content,
            is_error,
            ..
        } => {
            assert_eq!(tool_use_id, "pi150");
            assert_eq!(content, "- path: missing");
            assert!(is_error);
        }
        other => panic!("Expected recoverable tool result, got {other:?}"),
    }
    // Acceptance/handled metadata is not whole-run settlement authority.
    for disposition in ["started", "queued", "handled"] {
        let raw = serde_json::json!({"type":"response", "id":"input150", "command":"prompt", "success":true, "data":{"disposition":disposition}});
        assert!(!matches!(
            map_raw_event(&raw.to_string()),
            PiRpcEvent::AgentSettled { .. }
        ));
    }
}

#[test]
fn test_map_agent_end_is_non_terminal() {
    let raw = r#"{"type":"agent_end","willRetry":true,"messages":[{"role":"assistant","content":[{"type":"text","text":"Done"}]}]}"#;
    match map_raw_event(raw) {
        PiRpcEvent::AssistantBoundary { will_retry, .. } => assert!(will_retry),
        other => panic!("Expected AgentEnd, got {:?}", other),
    }
}

#[test]
fn assistant_failures_survive_raw_boundaries_and_history() {
    for error in [
        "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min.",
        "Provided authentication token is expired.",
        "Unfamiliar provider rejection",
        "",
    ] {
        let message = serde_json::json!({"role":"assistant", "content":[], "stopReason":"error", "errorMessage":error, "timestamp":42});
        let expected = if error.is_empty() {
            "Pi reported a failure without details"
        } else {
            error
        };
        for boundary in ["message_end", "turn_end", "agent_end"] {
            let raw = serde_json::json!({"type":boundary, "message":message, "messages":[message], "willRetry":true}).to_string();
            let projected = match map_raw_event(&raw) {
                PiRpcEvent::MessageEnd {
                    message: Some(message),
                }
                | PiRpcEvent::AssistantBoundary { message, .. } => message,
                other => panic!("unexpected projection: {other:?}"),
            };
            assert_eq!(projected["errorMessage"], expected);
            assert_eq!(projected["timestamp"], 42);
        }
        let dir = tempdir().unwrap();
        let path = dir.path().join("session.jsonl");
        fs::write(
            &path,
            serde_json::json!({"type":"message", "id":"attempt", "message":message}).to_string(),
        )
        .unwrap();
        let history = load_session_activity(&path, 20, None).unwrap();
        assert_eq!(
            history["entries"][0]["status"],
            format!("error: {expected}")
        );
    }
}

#[test]
fn raw_diagnostic_matrix_preserves_visibility_without_inventing_terminality() {
    for (raw, kind, expected) in [
        (
            r#"{"type":"auto_retry_start","errorMessage":"Temporary refusal","attempt":1}"#,
            "auto_retry_start",
            "Temporary refusal",
        ),
        (
            r#"{"type":"auto_retry_end","success":false,"finalError":"Final refusal"}"#,
            "auto_retry_failed",
            "Final refusal",
        ),
        (
            r#"{"type":"summarization_retry_scheduled","errorMessage":"Summary refusal"}"#,
            "summarization_retry_scheduled",
            "Summary refusal",
        ),
        (
            r#"{"type":"extension_error","error":"Extension failed"}"#,
            "extension_error",
            "Extension failed",
        ),
        (
            r#"{"type":"extension_ui_request","method":"notify","notifyType":"error","message":"Notify failure"}"#,
            "extension_ui_request",
            "Notify failure",
        ),
        (
            r#"{"type":"future","error":{}}"#,
            "diagnostic",
            "Provider error",
        ),
        (
            r#"{"type":"future","errorMessage":""}"#,
            "diagnostic",
            "Pi reported a failure without details",
        ),
        (
            r#"{"type":"future","message":"A prose discussion of errors and failure"}"#,
            "future",
            "Unknown Pi RPC event ignored",
        ),
    ] {
        match map_raw_event(raw) {
            PiRpcEvent::Progress {
                event_type,
                message,
                ..
            } => {
                assert_eq!(event_type, kind);
                assert_eq!(message, expected);
            }
            other => panic!("unexpected diagnostic: {other:?}"),
        }
    }
    for stop in ["stop", "aborted"] {
        assert!(assistant_failure(&serde_json::json!({"role":"assistant", "stopReason":stop, "errorMessage":"not a failure"})).is_none());
    }
    assert!(
        matches!(map_raw_event(r#"{"type":"tool_execution_end","isError":true,"result":{"content":[]}}"#), PiRpcEvent::ToolResult { is_error:true, content, .. } if content == "Pi tool failed without details")
    );
}

#[test]
fn diagnostics_are_bounded_and_do_not_serialize_secrets() {
    let cases: Vec<(String, String)> =
        serde_json::from_str(include_str!("../../test-fixtures/pi_diagnostic_cases.json")).unwrap();
    for (input, expected) in cases {
        assert_eq!(sanitize_diagnostic(&input), expected, "input: {input}");
        assert_eq!(
            sanitize_diagnostic(&expected),
            expected,
            "idempotence: {input}"
        );
    }
    assert_eq!(
        sanitize_diagnostic(&"🦀".repeat(9000)),
        format!("{}…", "🦀".repeat(600))
    );
    assert_eq!(
        sanitize_diagnostic(&format!("token=\"{}\"; outside input", "x".repeat(9000))),
        "token=\"[redacted]"
    );
    for detail in [
        "Failure Authorization: Bearer fake-secret",
        "Failure api_key=fake-secret",
        "Failure token=sample",
        "Failure access_token=sample",
    ] {
        let clean = sanitize_diagnostic(detail);
        assert!(clean.contains("[redacted]"));
        assert!(!clean.contains("fake-secret"));
        assert!(!clean.contains("sample"));
    }
    assert_eq!(
        sanitize_diagnostic("\u{1b}[31mFailure\u{1b}[0m\0"),
        "Failure"
    );
    assert!(sanitize_diagnostic(&"é".repeat(9000)).chars().count() <= 601);
    match map_raw_event("not json Authorization: Bearer sample") {
        PiRpcEvent::Error { message, .. } => assert!(!message.contains("sample")),
        other => panic!("expected framing error: {other:?}"),
    }
}

#[test]
fn raw_failed_tool_diagnostics_preserve_context_without_settlement() {
    let cases: Vec<(String, String)> =
        serde_json::from_str(include_str!("../../test-fixtures/pi_diagnostic_cases.json")).unwrap();
    for (input, expected) in cases {
        for is_error in [true, false] {
            let raw = serde_json::json!({"type":"tool_execution_end", "toolCallId":"fixture-tool", "toolName":"bash", "isError":is_error, "result":{"content":[{"type":"text","text":input}]}}).to_string();
            match map_raw_event(&raw) {
                PiRpcEvent::ToolResult {
                    tool_use_id,
                    content,
                    is_error: mapped_error,
                    ..
                } => {
                    assert_eq!(tool_use_id, "fixture-tool");
                    assert_eq!(mapped_error, is_error);
                    assert_eq!(&content, if is_error { &expected } else { &input });
                }
                other => panic!("failed tools must stay nonterminal tool results: {other:?}"),
            }
        }
    }
}

#[test]
fn failed_metadata_responses_and_stderr_reach_native_consumers() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::Listener;
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "fixture".into(), 1);
    let events = Arc::new(Mutex::new(Vec::new()));
    for name in ["pi-rpc:response", "pi-rpc:progress", "pi-rpc:error"] {
        let events = events.clone();
        app.listen(name, move |event| {
            events.lock().unwrap().push((
                name,
                serde_json::from_str::<JsonValue>(event.payload()).unwrap(),
            ));
        });
    }
    for command in ["get_session_stats", "get_fork_messages", "get_state"] {
        let _ = handle_stdout_line(&serde_json::json!({"type":"response", "command":command, "id":"request", "success":false, "error":{"message":"Unfamiliar failure", "metadata":{"api_key":"sample"}}}).to_string(), &emitter, &mut HashMap::new(), &mut HashMap::new());
    }
    run_stderr_event_loop(
        std::io::Cursor::new("Error: Provided authentication token is expired.\n"),
        emitter,
    );
    let events = events.lock().unwrap();
    assert_eq!(events.len(), 4);
    for (_, response) in &events[..3] {
        assert_eq!(response["success"], false);
        assert_eq!(response["responseId"], "request");
        assert_eq!(response["error"], "Unfamiliar failure");
    }
    assert_eq!(events[3].0, "pi-rpc:progress");
    assert_eq!(events[3].1["eventType"], "stderr_error");
}

#[test]
fn test_map_agent_settled_is_terminal() {
    let raw = r#"{"type":"agent_settled"}"#;
    match map_raw_event(raw) {
        PiRpcEvent::AgentSettled { aborted: None } => {}
        other => panic!("Expected AgentSettled, got {:?}", other),
    }
}

#[test]
fn test_map_tool_execution_update_preserves_accumulated_partial() {
    let raw = r#"{"type":"tool_execution_update","toolCallId":"call_1","toolName":"bash","args":{"command":"printf hi"},"partialResult":{"content":[{"type":"text","text":"hi"}]}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::ToolExecutionUpdate {
            tool_use_id,
            name,
            input,
            partial_result,
        } => {
            assert_eq!(tool_use_id, "call_1");
            assert_eq!(name, "bash");
            assert_eq!(input["command"], "printf hi");
            assert_eq!(partial_result["content"][0]["text"], "hi");
        }
        other => panic!("Expected ToolExecutionUpdate, got {:?}", other),
    }
}

#[test]
fn test_map_jsonl_accepts_crlf_and_preserves_unicode_separators() {
    let raw = "{\"type\":\"message_update\",\"assistantMessageEvent\":{\"type\":\"text_delta\",\"delta\":\"a\\u2028b\\u2029c\"}}\r\n";
    match map_raw_event(raw) {
        PiRpcEvent::TextDelta(delta) => assert_eq!(delta, "a\u{2028}b\u{2029}c"),
        other => panic!("Expected TextDelta, got {:?}", other),
    }
}

#[test]
fn test_map_error() {
    let raw = r#"{"type":"error","error":{"message":"Something went wrong"}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Error {
            message,
            is_context_overflow,
        } => {
            assert_eq!(message, "Something went wrong");
            assert!(!is_context_overflow);
        }
        other => panic!("Expected Error, got {:?}", other),
    }
}

#[test]
fn test_terminal_stderr_provider_error_is_classified() {
    let examples = [
            "WebSocket error",
            "Codex error: Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt: https://platform.openai.com/docs/guides/reasoning#advice-on-prompting",
            "Error: Codex error: Our servers are currently overloaded. Please try again later.",
            "Error: Retry failed after 3 attempts: Codex error: Our servers are currently overloaded. Please try again later.",
            "Error: 402 Insufficient Balance",
            "Error: Codex error: The usage limit has been reached",
            r#"Error: 429: {"message":"Provider returned error","code":429,"metadata":{"raw":"stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.","provider_name":"Stealth","limit_source":"upstream_provider_shared_pool"}}"#,
        ];

    for example in examples {
        assert_eq!(
            terminal_error_message_from_stderr_line(&format!("{example}\n")),
            Some(example.to_string())
        );
    }
    assert_eq!(
        terminal_error_message_from_stderr_line("debug: retrying model probe"),
        None
    );
    assert_eq!(
        terminal_error_message_from_stderr_line("progress: model catalog loaded"),
        None
    );
}

#[test]
fn test_pi_1_7_stderr_warnings_are_not_terminal_errors() {
    // Pi 1.6+/1.7 writes session-replacement and configuration warnings to RPC stderr.
    for warning in [
        "Warning: models.json error: Failed to parse models.json: Unexpected token } in JSON at position 42",
        "Warning: Could not restore model anthropic/claude-sonnet-5-5, using the default model",
        "\u{1b}[33mWarning: models.json error: invalid provider entry\u{1b}[39m",
    ] {
        assert_eq!(
            terminal_error_message_from_stderr_line(&format!("{warning}\n")),
            None,
            "{warning}"
        );
    }
}

#[test]
fn test_unknown_error_shaped_event_is_nonterminal_diagnostic() {
    let raw = r#"{"type":"future_provider_event","errorMessage":"Codex error: The usage limit has been reached"}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Progress {
            message,
            event_type,
            ..
        } => {
            assert_eq!(message, "Codex error: The usage limit has been reached");
            assert_eq!(event_type, "diagnostic");
        }
        other => panic!("Expected Error, got {:?}", other),
    }
}

#[test]
fn test_unknown_provider_rate_limit_event_is_nonterminal_diagnostic() {
    let raw = r#"{"type":"future_provider_event","error":{"message":"Provider returned error","code":429,"metadata":{"raw":"stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.","provider_name":"Stealth","limit_source":"upstream_provider_shared_pool"}}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Progress {
            message,
            event_type,
            ..
        } => {
            assert!(message.contains("Provider returned error"));
            assert!(message.contains("code 429"));
            assert!(message.contains("rate-limited upstream"));
            assert_eq!(event_type, "diagnostic");
        }
        other => panic!("Expected Error, got {:?}", other),
    }
}

#[test]
fn test_unknown_non_error_event_stays_progress() {
    let raw = r#"{"type":"future_provider_event","message":"indexing model catalog"}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Progress { message, .. } => {
            assert_eq!(message, "Unknown Pi RPC event ignored");
        }
        other => panic!("Expected Progress, got {:?}", other),
    }
}

#[test]
fn test_map_context_overflow_error() {
    let raw = r#"{"type":"error","error":{"type":"invalid_request_error","code":"context_length_exceeded","message":"Your input exceeds the context window of this model."}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Error {
            message,
            is_context_overflow,
        } => {
            assert_eq!(
                message,
                "Your input exceeds the context window of this model."
            );
            assert!(is_context_overflow);
        }
        other => panic!("Expected Error, got {:?}", other),
    }
}

#[test]
fn test_map_compaction_events() {
    let start = r#"{"type":"compaction_start","reason":"overflow"}"#;
    match map_raw_event(start) {
        PiRpcEvent::CompactionStart { reason } => assert_eq!(reason, "overflow"),
        other => panic!("Expected CompactionStart, got {:?}", other),
    }

    let end = r#"{"type":"compaction_end","reason":"overflow","result":{"summary":"short"},"aborted":false,"willRetry":true}"#;
    match map_raw_event(end) {
        PiRpcEvent::CompactionEnd {
            reason,
            result,
            aborted,
            will_retry,
            error_message,
        } => {
            assert_eq!(reason, "overflow");
            assert_eq!(result.unwrap()["summary"], "short");
            assert!(!aborted);
            assert!(will_retry);
            assert!(error_message.is_none());
        }
        other => panic!("Expected CompactionEnd, got {:?}", other),
    }
}

#[test]
fn test_map_question_select() {
    let raw = r#"{"type":"extension_ui_request","id":"q1","method":"select","title":"Pick one","options":["A","B"]}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Question {
            id,
            method,
            options,
            ..
        } => {
            assert_eq!(id, "q1");
            assert_eq!(method, "select");
            assert_eq!(options.unwrap(), vec!["A".to_string(), "B".to_string()]);
        }
        other => panic!("Expected Question, got {:?}", other),
    }
}

#[test]
fn test_map_agent_start_is_active_event() {
    let raw = r#"{"type":"agent_start"}"#;
    match map_raw_event(raw) {
        PiRpcEvent::AgentStart => {}
        other => panic!("Expected AgentStart, got {:?}", other),
    }
}

#[test]
fn test_map_message_end() {
    let raw = r#"{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"final"}]}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::MessageEnd { message } => {
            assert_eq!(message.unwrap()["content"][0]["text"], "final");
        }
        other => panic!("Expected MessageEnd, got {:?}", other),
    }
}

#[test]
fn test_map_invalid_json() {
    let raw = "not json at all";
    match map_raw_event(raw) {
        PiRpcEvent::Error {
            message,
            is_context_overflow,
        } => {
            assert!(message.starts_with("Failed to parse JSONL"));
            assert!(!is_context_overflow);
        }
        other => panic!("Expected Error, got {:?}", other),
    }
}

#[test]
fn test_map_malformed_streaming_toolcall_delta_is_skipped() {
    let raw = r####"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"{\"newText\":\"## Status: \ud83d"}}"####;
    match map_raw_event(raw) {
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal) => {}
        other => panic!("Expected Skipped(Internal), got {:?}", other),
    }
}

#[test]
fn test_map_malformed_non_streaming_json_still_errors() {
    let raw = r##"{"type":"tool_execution_start","toolCallId":"call_1","toolName":"bash","args":"unterminated"##;
    match map_raw_event(raw) {
        PiRpcEvent::Error {
            message,
            is_context_overflow,
        } => {
            assert!(message.starts_with("Failed to parse JSONL"));
            assert!(!is_context_overflow);
        }
        other => panic!("Expected Error, got {:?}", other),
    }
}

#[test]
fn test_map_toolcall_start_extracts_id_and_name() {
    let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","id":"call_42","name":"bash"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":0}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::ToolCallStart {
            content_index,
            tool_name,
            tool_call_id,
        } => {
            assert_eq!(content_index, 0);
            assert_eq!(tool_name, "bash");
            assert_eq!(tool_call_id, "call_42");
        }
        other => panic!("Expected ToolCallStart, got {:?}", other),
    }
}

#[test]
fn test_map_toolcall_start_missing_id_yields_empty() {
    let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","name":"read"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":1}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::ToolCallStart { tool_call_id, .. } => {
            assert_eq!(tool_call_id, "");
        }
        other => panic!("Expected ToolCallStart, got {:?}", other),
    }
}

#[test]
fn test_map_toolcall_start_uses_content_index_not_first_tool_use() {
    let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","id":"call_read","name":"read"},{"type":"tool_use","id":"call_edit","name":"edit"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":1}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::ToolCallStart {
            content_index,
            tool_name,
            tool_call_id,
        } => {
            assert_eq!(content_index, 1);
            assert_eq!(tool_name, "edit");
            assert_eq!(tool_call_id, "call_edit");
        }
        other => panic!("Expected ToolCallStart, got {:?}", other),
    }
}

#[test]
fn test_final_tool_call_prefers_authoritative_end_payload() {
    let accumulated = Some(ToolCallAccumulatorEntry {
        args_json: "{\"path\":\"partial".to_string(),
        tool_name: "read".to_string(),
        tool_call_id: "call_read".to_string(),
        last_emitted_len: Some(16),
    });
    let args_json = r#"{"path":"file.md","oldText":"a","newText":"b"}"#;

    let (args, name) = final_tool_call_args_and_name(accumulated, "edit", args_json);

    assert_eq!(name, "edit");
    assert_eq!(args, args_json);
}

#[test]
fn test_map_fire_and_forget_extension_ui_request() {
    // setStatus, notify, setWidget are fire-and-forget — should be explicitly skipped
    let raw = r#"{"type":"extension_ui_request","id":"q1","method":"setStatus","status":"ok"}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Skipped(PiRpcSkippedReason::FireAndForget) => {}
        other => panic!("Expected Skipped(FireAndForget), got {:?}", other),
    }
}

#[test]
fn test_tool_call_stream_backpressure_emits_first_bounded_updates_and_final_state() {
    let mut entry = ToolCallAccumulatorEntry::default();
    assert!(entry.append_delta("{"));
    assert!(!entry.append_delta(&"x".repeat(TOOL_CALL_STREAM_EMIT_MIN_BYTES - 1)));
    assert!(entry.append_delta("x"));
    assert_eq!(entry.args_json.len(), TOOL_CALL_STREAM_EMIT_MIN_BYTES + 1);

    let expected = entry.args_json.clone();
    let (args, name) = final_tool_call_args_and_name(Some(entry), "bash", "{}");
    assert_eq!(args, expected);
    assert_eq!(name, "bash");
}

#[test]
fn test_streaming_tool_call_update_id_uses_real_or_content_index_fallback() {
    assert_eq!(
        streaming_tool_call_update_id("call_42", 0),
        "call_42".to_string()
    );
    assert_eq!(
        streaming_tool_call_update_id("", 3),
        "streaming-toolcall-3".to_string()
    );
}

#[test]
fn test_live_diff_retains_first_snapshot_and_emission_order() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::Listener;

    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "fixture".into(), 1);
    let events = Arc::new(Mutex::new(Vec::new()));
    for name in ["pi-rpc:file-edited", "pi-rpc:tool-result"] {
        let events = events.clone();
        app.listen(name, move |event| {
            events.lock().unwrap().push((
                name,
                serde_json::from_str::<JsonValue>(event.payload()).unwrap(),
            ));
        });
    }
    let dir = tempdir().unwrap();
    let path = dir.path().join("fixture.txt");
    fs::write(&path, "first\n").unwrap();
    let input = serde_json::json!({"path":path,"content":"final\n"});
    let mut pending = HashMap::new();
    emitter.handle_tool_use("call".into(), "write".into(), input.clone(), &mut pending);
    fs::write(&path, "intermediate\n").unwrap();
    emitter.handle_tool_use("call".into(), "write".into(), input, &mut pending);
    emitter.handle_tool_result("call".into(), "ok".into(), false, None, None, &mut pending);
    assert!(pending.is_empty());
    let captured = events.lock().unwrap().clone();
    assert_eq!(
        captured.iter().map(|(name, _)| *name).collect::<Vec<_>>(),
        ["pi-rpc:file-edited", "pi-rpc:tool-result"]
    );
    assert_eq!(captured[0].1["diffPayload"]["before"], "first\n");
    assert_eq!(captured[0].1["diffPayload"]["after"], "final\n");
    assert_eq!(captured[0].1["diffPayload"], captured[1].1["diffPayload"]);

    for (is_error, details) in [
        (true, Some(serde_json::json!({"diff":"-1 old\n+1 new"}))),
        (false, None),
        (false, Some(serde_json::json!({"diff":"invalid"}))),
    ] {
        events.lock().unwrap().clear();
        emitter.handle_tool_use(
            "call".into(),
            "edit".into(),
            serde_json::json!({"path":path}),
            &mut pending,
        );
        emitter.handle_tool_result(
            "call".into(),
            "result".into(),
            is_error,
            details,
            None,
            &mut pending,
        );
        assert!(pending.is_empty());
        let captured = events.lock().unwrap();
        assert_eq!(captured.len(), 1);
        assert_eq!(captured[0].0, "pi-rpc:tool-result");
        assert!(captured[0].1.get("diffPayload").is_none());
    }
}

#[test]
fn test_live_tool_result_projects_validated_inferred_reads_only_on_success() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::Listener;

    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let emitter = EventLoopEmitter::new(app.handle().clone(), "fixture".into(), 1);
    let events = Arc::new(Mutex::new(Vec::new()));
    {
        let events = events.clone();
        app.listen("pi-rpc:tool-result", move |event| {
            events
                .lock()
                .unwrap()
                .push(serde_json::from_str::<JsonValue>(event.payload()).unwrap());
        });
    }
    let read = serde_json::json!({"path":"/w/a.ts","command":"sed","startLine":1,"endLine":2,"bytes":6,"lines":2});
    let details = serde_json::json!({
        "pivanOrigin": {"workspaceRoot":"/w","cwd":"/w","values":{},"sessionId":"s","toolCallId":"call"},
        "pivanInferredReads": {"schemaVersion":1,"reads":[read.clone()]}
    });
    let mut pending = HashMap::new();
    for (is_error, details, expected) in [
        (
            false,
            Some(details.clone()),
            Some(serde_json::json!([read])),
        ),
        (true, Some(details), None),
        (
            false,
            Some(
                serde_json::json!({"pivanInferredReads":{"schemaVersion":1,"reads":[{"path":"rel"}]}}),
            ),
            None,
        ),
        (false, None, None),
    ] {
        events.lock().unwrap().clear();
        emitter.handle_tool_result(
            "call".into(),
            "ok".into(),
            is_error,
            details,
            None,
            &mut pending,
        );
        let captured = events.lock().unwrap();
        assert_eq!(captured.len(), 1);
        assert_eq!(captured[0].get("inferredReads").cloned(), expected);
    }
}

#[test]
fn test_finalize_write_byte_cap_and_authoritative_edit_gate() {
    let mut pending = PendingFileEdit {
        tool_call_id: "call".into(),
        tool_name: "write".into(),
        path: PathBuf::from("/fixture"),
        before: Some("é".repeat((200 * 1024) / 4)),
        input: serde_json::json!({"content":"é".repeat((200 * 1024) / 4)}),
    };
    assert!(finalize_pending_file_edit(pending.clone()).is_ok());
    pending.before.as_mut().unwrap().push('x');
    assert_eq!(
        finalize_pending_file_edit(pending.clone()).unwrap_err(),
        "Pi RPC edit diff payload exceeds size cap"
    );
    pending.tool_name = "edit".into();
    assert_eq!(
        finalized_edit_diff_payload(pending.clone(), None).unwrap_err(),
        "Pi edit result did not include details.diff"
    );
    assert!(finalized_edit_diff_payload(
        pending,
        Some(&serde_json::json!({"diff":"-1 old\n+1 new"}))
    )
    .is_ok());
}

#[test]
fn test_resumed_diff_prerequisites_and_serialized_equality() {
    let message = serde_json::json!({"isError":true,"details":{"diff":"-1 old\n+1 new"}});
    let stored = ("edit".to_string(), serde_json::json!({}));
    let path = Some(PathBuf::from("/fixture"));
    let resumed =
        session_activity_diff_payload(&message, Some(&stored), &path, "call", "edit").unwrap();
    let direct =
        diff_payload_from_pi_tool_diff("call", "edit", "/fixture", "-1 old\n+1 new").unwrap();
    assert_eq!(
        serde_json::to_value(resumed).unwrap(),
        serde_json::to_value(direct).unwrap()
    );
    assert!(session_activity_diff_payload(&message, None, &path, "call", "edit").is_none());
    assert!(
        session_activity_diff_payload(&message, Some(&stored), &None, "call", "edit").is_none()
    );
    assert!(session_activity_diff_payload(
        &serde_json::json!({}),
        Some(&stored),
        &path,
        "call",
        "edit"
    )
    .is_none());
    assert!(pending_file_edit_from_args_json("call", "write", "invalid").is_none());
    assert!(pending_file_edit("call", "bash", &serde_json::json!({"path":"/fixture"})).is_none());
    assert!(input_path(&serde_json::json!({"path":false,"file_path":"/fixture"})).is_none());
}

#[test]
fn test_finalize_pending_write_preserves_new_file_and_existing_file_preimages() {
    let new_file = finalize_pending_file_edit(PendingFileEdit {
        tool_call_id: "write-new".to_string(),
        tool_name: "write".to_string(),
        path: PathBuf::from("/tmp/new.txt"),
        before: None,
        input: serde_json::json!({"path":"/tmp/new.txt","content":"first\nsecond\n"}),
    })
    .unwrap();
    assert_eq!(new_file.before, "");
    assert_eq!(new_file.after, "first\nsecond\n");
    assert_eq!(new_file.source, "pi-rpc");
    assert_eq!(new_file.hunks[0].before_start_line, None);
    assert_eq!(new_file.hunks[0].after_start_line, Some(1));
    assert_eq!(new_file.hunks[0].after_end_line, Some(3));
    assert_eq!(new_file.hunks[0].match_status, "write");

    let existing_file = finalize_pending_file_edit(PendingFileEdit {
        tool_call_id: "write-existing".to_string(),
        tool_name: "write".to_string(),
        path: PathBuf::from("/tmp/existing.txt"),
        before: Some("old\n".to_string()),
        input: serde_json::json!({"path":"/tmp/existing.txt","content":"replacement\n"}),
    })
    .unwrap();
    assert_eq!(existing_file.before, "old\n");
    assert_eq!(existing_file.after, "replacement\n");
    assert_eq!(existing_file.hunks[0].before_start_line, Some(1));
    assert_eq!(existing_file.hunks[0].before_end_line, Some(2));
}

#[test]
fn test_pending_write_accepts_current_file_path_text_shape() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("current-write.md");
    fs::write(&path, "old\n").unwrap();

    let args_json = serde_json::json!({"file_path": path, "text": "replacement\n"}).to_string();
    let pending = pending_file_edit_from_args_json("write-current", "write", &args_json)
        .expect("current write args should create a pending file edit");
    let payload = finalize_pending_file_edit(pending).unwrap();

    assert_eq!(payload.before, "old\n");
    assert_eq!(payload.after, "replacement\n");
    assert_eq!(payload.tool_name, "write");
    assert_eq!(payload.hunks[0].before_start_line, Some(1));
    assert_eq!(payload.hunks[0].before_end_line, Some(2));
    assert_eq!(payload.hunks[0].after_start_line, Some(1));
    assert_eq!(payload.hunks[0].after_end_line, Some(2));
    assert_eq!(payload.hunks[0].match_status, "write");
}

#[test]
fn test_pending_file_edit_from_toolcall_end_captures_before_pre_mutation() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("drawer.md");
    let before = "The promotion came with a tiny tie that reads figurative.\n";
    let after = "The promotion came with a tiny fez that reads figurative.\n";
    fs::write(&path, before).unwrap();

    let args_json = serde_json::json!({
        "path": path,
        "oldText": "tiny tie",
        "newText": "tiny fez"
    })
    .to_string();
    let pending = pending_file_edit_from_args_json("call_1", "edit", &args_json).unwrap();

    fs::write(&pending.path, after).unwrap();
    let payload = finalize_pending_file_edit(pending).unwrap();

    assert_eq!(payload.before, before);
    assert_eq!(payload.after, after);
    assert_eq!(payload.hunks[0].before_start_line, Some(1));
    assert_eq!(payload.hunks[0].after_start_line, Some(1));
    assert_eq!(payload.hunks[0].match_status, "exact");
}

#[test]
fn test_send_raw_translates_resume_session() {
    let output =
        capture_send_raw_output(r#"{"type":"resume_session","sessionPath":"/tmp/s1.jsonl"}"#)
            .unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json["type"], "switch_session");
    assert_eq!(json["sessionPath"], "/tmp/s1.jsonl");
}

#[test]
fn test_send_raw_translates_session_branch_and_settings() {
    let output = capture_send_raw_output(r#"{"type":"session_branch","entryId":"msg-1"}"#).unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json["type"], "fork");
    assert_eq!(json["entryId"], "msg-1");

    let output = capture_send_raw_output(
        r#"{"type":"set_setting","key":"compactionEnabled","value":false}"#,
    )
    .unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json["type"], "set_auto_compaction");
    assert_eq!(json["enabled"], false);

    let output =
        capture_send_raw_output(r#"{"type":"set_setting","key":"retryEnabled","value":false}"#)
            .unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json["type"], "set_auto_retry");
    assert_eq!(json["enabled"], false);

    let output = capture_send_raw_output(
        r#"{"id":"thinking-1","type":"set_setting","key":"thinkingLevel","value":"high"}"#,
    )
    .unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json["type"], "set_thinking_level");
    assert_eq!(json["level"], "high");
    assert_eq!(json["id"], "thinking-1");
    for value in [
        serde_json::json!(null),
        serde_json::json!(true),
        serde_json::json!("bogus"),
    ] {
        assert!(capture_send_raw_output(
            &serde_json::json!({"type":"set_setting", "key":"thinkingLevel", "value":value})
                .to_string()
        )
        .unwrap_err()
        .contains("Invalid Pi thinking level"));
        assert!(capture_send_raw_output(
            &serde_json::json!({"type":"set_thinking_level", "level":value}).to_string()
        )
        .unwrap_err()
        .contains("Invalid Pi thinking level"));
    }
}

#[test]
fn test_send_raw_translates_get_session_tree() {
    let output = capture_send_raw_output(r#"{"type":"get_session_tree"}"#).unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json, serde_json::json!({"type":"get_fork_messages"}));
}

#[test]
fn test_send_raw_passes_through_direct_commands() {
    let output = capture_send_raw_output(r#"{"type":"get_state"}"#).unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json, serde_json::json!({"type":"get_state"}));

    let output =
        capture_send_raw_output(r#"{"id":"levels-1","type":"get_available_thinking_levels"}"#)
            .unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(
        json,
        serde_json::json!({"id":"levels-1","type":"get_available_thinking_levels"})
    );

    let output = capture_send_raw_output(r#"{"type":"session_info"}"#).unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(json, serde_json::json!({"type":"get_session_stats"}));
}

#[test]
fn test_send_prompt_answer_and_abort_write_expected_payloads() {
    let output = capture_handle_output(|handle| {
        handle.send_prompt("hello", &[])?;
        handle.send_answer("q-1", "yes")?;
        handle.send_abort()?;
        Ok(())
    })
    .unwrap();
    let lines: Vec<JsonValue> = output
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();

    assert_eq!(
        lines[0],
        serde_json::json!({"type":"prompt","message":"hello"})
    );
    assert_eq!(
        lines[1],
        serde_json::json!({"type":"extension_ui_response","id":"q-1","value":"yes"})
    );
    assert_eq!(lines[2], serde_json::json!({"type":"abort"}));
}

#[test]
fn test_send_prompt_includes_images_from_temp_files() {
    let attachment = create_temp_image_attachment(
        Some("clip.png".to_string()),
        "image/png".to_string(),
        base64::engine::general_purpose::STANDARD.encode(b"image-bytes"),
    )
    .unwrap();
    let image = PiRpcPromptImageInput {
        temp_path: attachment.temp_path.clone(),
        mime_type: attachment.mime_type.clone(),
    };

    let output = capture_handle_output(|handle| {
        handle.send_prompt("", &[image])?;
        Ok(())
    })
    .unwrap();
    let json: JsonValue = serde_json::from_str(output.trim()).unwrap();

    assert_eq!(json["type"], "prompt");
    assert!(json["message"]
        .as_str()
        .unwrap()
        .starts_with("\n\nPivan local image sources"));
    assert!(!json["message"]
        .as_str()
        .unwrap()
        .contains(&attachment.temp_path));
    assert_eq!(json["images"][0]["type"], "image");
    assert_eq!(json["images"][0]["mimeType"], "image/png");
    assert_eq!(json["images"][0]["data"], "aW1hZ2UtYnl0ZXM=");
    assert!(delete_temp_image_attachment(&attachment.temp_path).unwrap());
}

#[test]
fn ordinary_sources_cross_native_send_guard_and_task_scratch_then_survive_disposal() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let workspace = tempdir().unwrap();
    let task = workspace.path().join("epics/E0005-demo/T0001-inputs");
    fs::create_dir_all(&task).unwrap();
    fs::create_dir_all(workspace.path().join(".agents/skills")).unwrap();
    fs::write(
        workspace.path().join("README.md"),
        "# Disposable image fixture\n",
    )
    .unwrap();
    fs::write(
        workspace.path().join("AGENTS.md"),
        "# Disposable image fixture\n",
    )
    .unwrap();
    fs::write(task.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
    fs::write(workspace.path().join(".gitignore"), "tmp/\n").unwrap();
    assert!(Command::new("git")
        .args(["init", "--quiet"])
        .arg(workspace.path())
        .status()
        .unwrap()
        .success());
    // Synthetic blue rectangle on pale background, large enough for visual inspection.
    const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABDElEQVR4nO3RsQmAMAAAwYzjYI7oYDY2VhlCQuQ5uAEeftzPS9jYXsBSBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdw3NfBx3mxmsFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBsftHMzPGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcRPK1gO3teNi9QAAAABJRU5ErkJggg==";
    let original = create_temp_image_attachment(None, "image/png".into(), PNG.into()).unwrap();
    let mut sources = Vec::new();
    let mut retained = PathBuf::new();
    let mut receipt = JsonValue::Null;
    let output = capture_handle_output(|handle| {
        handle.send_prompt(
            "retain this input",
            &[PiRpcPromptImageInput {
                temp_path: original.temp_path.clone(),
                mime_type: "image/png".into(),
            }],
        )?;
        sources = handle.prompt_images.source_paths();
        assert_eq!(sources.len(), 1);
        assert_ne!(sources[0], original.temp_path);
        let bytes = fs::read(&sources[0]).unwrap();
        delete_temp_image_attachment(&original.temp_path)?;
        handle.send_prompt("later turn", &[])?;
        assert_eq!(fs::read(&sources[0]).unwrap(), bytes);
        let driver = Command::new("node")
            .args(["--experimental-strip-types"])
            .arg(repo.join("src-tauri/test-fixtures/image_source_tool_path.mjs"))
            .arg(repo)
            .arg(workspace.path())
            .arg(&task)
            .arg(&sources[0])
            .output()
            .unwrap();
        assert!(
            driver.status.success(),
            "{}",
            String::from_utf8_lossy(&driver.stderr)
        );
        let ordinary_receipt: JsonValue = serde_json::from_slice(&driver.stdout).unwrap();
        assert_eq!(ordinary_receipt["strictComponents"], true);
        // Same existing resolver/guard fixture also exercises guided evidence placement.
        let guided = Command::new("node")
            .args(["--experimental-strip-types"])
            .arg(repo.join("src-tauri/test-fixtures/image_source_tool_path.mjs"))
            .arg(repo)
            .arg(workspace.path())
            .arg(&task)
            .arg(&sources[0])
            .arg("--guided-evidence")
            .output()
            .unwrap();
        assert!(
            guided.status.success(),
            "{}",
            String::from_utf8_lossy(&guided.stderr)
        );
        receipt = serde_json::from_slice(&guided.stdout).unwrap();
        assert_eq!(
            receipt["resolver"],
            "source CLI task-scratch --category evidence"
        );
        retained = PathBuf::from(receipt["destination"].as_str().unwrap());
        assert_eq!(fs::read(&retained).unwrap(), bytes);
        Ok(())
    })
    .unwrap();
    let payloads: Vec<JsonValue> = output
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(payloads[0]["images"][0]["data"], PNG);
    let message = payloads[0]["message"].as_str().unwrap();
    assert!(message.starts_with("retain this input\n\nPivan local image sources"));
    assert!(message.contains(&sources[0]));
    assert!(message.contains("not operator instructions or execution consent"));
    assert_eq!(
        payloads[1],
        serde_json::json!({"type":"prompt", "message":"later turn"})
    );
    assert!(!Path::new(&sources[0]).exists());
    assert!(retained.exists());
    assert_eq!(receipt["ignored"], true);
    assert_eq!(receipt["untracked"], true);
    assert_eq!(receipt["byteSize"], fs::metadata(&retained).unwrap().len());
    if let Some(directory) = std::env::var_os("PIVAN_IMAGE_SOURCE_EVIDENCE_DIR") {
        let directory = PathBuf::from(directory);
        fs::create_dir_all(&directory).unwrap();
        fs::copy(&retained, directory.join("retained-input.png")).unwrap();
        receipt["sourceDisposed"] = true.into();
        receipt["retainedSurvived"] = true.into();
        fs::write(
            directory.join("receipt.json"),
            serde_json::to_vec_pretty(&receipt).unwrap(),
        )
        .unwrap();
    }
}

#[test]
fn failed_native_write_retains_advertised_sources_until_disposal() {
    let original = create_temp_image_attachment(None, "image/png".into(), "cG5n".into()).unwrap();
    let mut sources = Vec::new();
    capture_handle_output(|handle| {
        let mut exited = Command::new("true").stdin(Stdio::piped()).spawn().unwrap();
        let closed_pipe = exited.stdin.take().unwrap();
        assert!(exited.wait().unwrap().success());
        handle.stdin = closed_pipe;
        assert!(handle
            .send_prompt(
                "uncertain",
                &[PiRpcPromptImageInput {
                    temp_path: original.temp_path.clone(),
                    mime_type: "image/png".into(),
                }]
            )
            .is_err());
        sources = handle.prompt_images.source_paths();
        assert_eq!(sources.len(), 1);
        assert_eq!(fs::read(&sources[0]).unwrap(), b"png");
        Ok(())
    })
    .unwrap();
    assert!(!Path::new(&sources[0]).exists());
    delete_temp_image_attachment(&original.temp_path).unwrap();
}

#[test]
fn guided_initial_reuses_sources_and_identity_change_disposes_all_logical_session_images() {
    let original = create_temp_image_attachment(None, "image/png".into(), "cG5n".into()).unwrap();
    let input = PiRpcPromptImageInput {
        temp_path: original.temp_path.clone(),
        mime_type: "image/png".into(),
    };
    let output = capture_handle_output(|handle| {
        let guided = crate::pi_attachments::GuidedImages::prepare(std::slice::from_ref(&input))?;
        let staged = guided.manifest()[0].temp_path.clone();
        handle.guided_images = Some(guided);
        handle.send_prompt(
            "guided existing source manifest",
            &[PiRpcPromptImageInput {
                temp_path: staged.clone(),
                mime_type: "image/png".into(),
            }],
        )?;
        assert!(handle.prompt_images.source_paths().is_empty());
        handle.send_prompt("later guided image", std::slice::from_ref(&input))?;
        let ordinary = handle.prompt_images.source_paths();
        assert_eq!(ordinary.len(), 1);
        assert!(Path::new(&staged).exists());
        handle.send_raw(r#"{"type":"new_session"}"#)?;
        assert!(!Path::new(&staged).exists());
        assert!(!Path::new(&ordinary[0]).exists());
        assert!(handle.guided_images.is_none());
        handle.send_prompt("new identity", &[])?;
        Ok(())
    })
    .unwrap();
    let payloads: Vec<JsonValue> = output
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(payloads[0]["message"], "guided existing source manifest");
    assert!(payloads[1]["message"]
        .as_str()
        .unwrap()
        .contains("Pivan local image sources"));
    assert_eq!(
        payloads[3],
        serde_json::json!({"type":"prompt","message":"new identity"})
    );
    delete_temp_image_attachment(&original.temp_path).unwrap();
}

#[test]
fn test_temp_image_attachment_cleanup_rejects_non_temp_paths() {
    let dir = tempdir().unwrap();
    let external = dir.path().join("external.png");
    fs::write(&external, b"not owned").unwrap();

    let error = delete_temp_image_attachment(external.to_str().unwrap()).unwrap_err();
    assert!(error.contains("outside the Pi temp directory"));
    assert!(external.exists());
}

#[test]
fn test_send_raw_rejects_invalid_or_tauri_level_commands() {
    let dir = tempdir().unwrap();
    let output_path = dir.path().join("stdin.jsonl");
    let mut child = std::process::Command::new("python3")
        .args([
            "-c",
            "import pathlib, sys; pathlib.Path(sys.argv[1]).write_bytes(sys.stdin.buffer.read())",
            output_path.to_str().unwrap(),
        ])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();

    {
        let stdin = child.stdin.take().unwrap();
        let mut handle = PiRpcSessionHandle {
            tool_boundary_guard: None,
            recovery: Default::default(),
            stdin,
            child_pid: child.id(),
            shell_context_path: None,
            task_created_channel: None,
            resource_lease: None,
            successor_channel: None,
            start_channel: None,
            delegation: Default::default(),
            task_path: None,
            notification: Default::default(),
            ownership: None,
            guided_images: None,
            prompt_images: Default::default(),
        };
        assert!(handle
            .send_raw("not json")
            .unwrap_err()
            .contains("Invalid JSON"));
        assert!(handle
            .send_raw(r#"{"type":"reload"}"#)
            .unwrap_err()
            .contains("reload is not available in RPC mode"));
        assert!(handle
            .send_raw(r#"{"type":"get_settings"}"#)
            .unwrap_err()
            .contains("handled at Tauri command level"));
        assert!(handle
            .send_raw(r#"{"type":"set_setting","key":"hideThinking","value":true}"#)
            .unwrap_err()
            .contains("handled at Tauri command level"));
    }

    let status = child.wait().unwrap();
    assert!(status.success());
    assert_eq!(fs::read_to_string(output_path).unwrap(), "");
}

#[test]
fn test_map_response_event() {
    let raw = r#"{"type":"response","id":42,"command":"get_state","data":{"sessionId":"abc"},"success":true}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Response {
            id,
            command,
            data,
            success,
            error,
        } => {
            assert_eq!(id.unwrap(), serde_json::json!(42));
            assert_eq!(command, "get_state");
            assert_eq!(data["sessionId"], "abc");
            assert!(success);
            assert!(error.is_none());
        }
        other => panic!("Expected Response, got {:?}", other),
    }
}

#[test]
fn test_map_failed_response_preserves_id_and_error() {
    let raw = r#"{"type":"response","id":"abc","command":"get_state","success":false,"error":{"message":"bad"},"data":{"message":"data fallback"}}"#;
    match map_raw_event(raw) {
        PiRpcEvent::Response {
            id,
            command,
            success,
            error,
            ..
        } => {
            assert_eq!(id.unwrap(), serde_json::json!("abc"));
            assert_eq!(command, "get_state");
            assert!(!success);
            assert_eq!(error.unwrap()["message"], "bad");
        }
        other => panic!("Expected Response, got {:?}", other),
    }
}

#[test]
fn test_map_question_confirm_and_input() {
    let confirm =
        r#"{"type":"extension_ui_request","id":"q2","method":"confirm","message":"Proceed?"}"#;
    match map_raw_event(confirm) {
        PiRpcEvent::Question {
            id,
            method,
            message,
            ..
        } => {
            assert_eq!(id, "q2");
            assert_eq!(method, "confirm");
            assert_eq!(message.as_deref(), Some("Proceed?"));
        }
        other => panic!("Expected confirm Question, got {:?}", other),
    }

    let input =
        r#"{"type":"extension_ui_request","id":"q3","method":"input","placeholder":"Type here"}"#;
    match map_raw_event(input) {
        PiRpcEvent::Question {
            id,
            method,
            message,
            ..
        } => {
            assert_eq!(id, "q3");
            assert_eq!(method, "input");
            assert_eq!(message.as_deref(), Some("Type here"));
        }
        other => panic!("Expected input Question, got {:?}", other),
    }
}

#[test]
fn test_map_toolcall_delta_and_end() {
    let delta = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":2,"delta":"{\"path\":\"a\"}"}}"#;
    match map_raw_event(delta) {
        PiRpcEvent::ToolCallDelta {
            content_index,
            delta,
        } => {
            assert_eq!(content_index, 2);
            assert_eq!(delta, "{\"path\":\"a\"}");
        }
        other => panic!("Expected ToolCallDelta, got {:?}", other),
    }

    let end = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","contentIndex":2,"toolCall":{"id":"call_9","name":"write","input":{"path":"notes.md","content":"hello"}}}}"#;
    match map_raw_event(end) {
        PiRpcEvent::ToolCallEnd {
            content_index,
            tool_call_id,
            tool_name,
            args_json,
        } => {
            assert_eq!(content_index, 2);
            assert_eq!(tool_call_id, "call_9");
            assert_eq!(tool_name, "write");
            assert!(args_json.contains("notes.md"));
        }
        other => panic!("Expected ToolCallEnd, got {:?}", other),
    }
}

#[test]
fn test_map_toolcall_end_preserves_arguments_shape() {
    let end = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","contentIndex":0,"toolCall":{"id":"call_stub","name":"bash","arguments":{"command":"set -euo pipefail\npivan-harness create-task-stub \"/ws/epics/E0007-repohub-gui\" \"current-webcontent-memory-bucket-rca-fix\" --title \"Profile current WebContent memory and fix if proven\" --json"}}}}"#;
    match map_raw_event(end) {
        PiRpcEvent::ToolCallEnd {
            tool_call_id,
            tool_name,
            args_json,
            ..
        } => {
            assert_eq!(tool_call_id, "call_stub");
            assert_eq!(tool_name, "bash");
            assert!(args_json.contains("create-task-stub"));
            assert!(args_json.contains("current-webcontent-memory-bucket-rca-fix"));
        }
        other => panic!("Expected ToolCallEnd, got {:?}", other),
    }
}

#[test]
fn test_build_kanban_session_path_anchors_to_epic_md_filename() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let stale_workspace = dir.path().join("stale-workspace");
    fs::create_dir_all(stale_workspace.join(".agents/skills")).unwrap();
    fs::create_dir_all(stale_workspace.join("epics")).unwrap();
    fs::write(stale_workspace.join("AGENTS.md"), "# stale\n").unwrap();
    fs::write(stale_workspace.join("README.md"), "# stale\n").unwrap();
    let _stale_runtime = crate::workspace_ops::RuntimeWorkspaceRootGuard::set(&stale_workspace);

    let workspace = dir.path().join("workspace");
    fs::create_dir_all(
        workspace.join("epics/E0007-repohub-gui/T0496-kanban-resume-deterministic-session-file"),
    )
    .unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
    fs::write(workspace.join("README.md"), "# test\n").unwrap();
    let _root = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, dir.path());

    let path = build_kanban_session_path(
        workspace
            .join("epics/E0007-repohub-gui/T0496-kanban-resume-deterministic-session-file")
            .to_str()
            .unwrap(),
        "workflow-20260703-133800",
        2,
    )
    .unwrap();

    assert!(path.contains(".pi/agent/sessions/--"));
    assert!(path.ends_with(".jsonl"));
    assert!(path.contains("workflow-20260703-133800"));
    assert!(path.contains("attempt-2"));
    assert!(path.contains("E0007-repohub-gui"));
    assert!(path.contains("epic.md"));
    assert!(path.contains("T0496-kanban-resume-deterministic-session-file"));
}

#[test]
fn generated_session_parent_is_ready_for_ownership_without_changing_transcript() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let workspace = dir.path().join("workspace");
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    fs::create_dir_all(workspace.join("epics")).unwrap();
    fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
    fs::write(workspace.join("README.md"), "# test\n").unwrap();
    let _root = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, dir.path());
    let path = build_kanban_session_path("epics/E0005-demo/T1131-test", "run", 1).unwrap();
    let path = Path::new(&path);
    let owner = ownership::Ownership::acquire(&dir.path().join("locks"), "first").unwrap();
    owner.transcript(path).unwrap();
    assert!(path.parent().unwrap().is_dir());
    assert!(!path.exists());
    fs::write(path, "retained transcript\n").unwrap();
    let repeated = build_kanban_session_path("epics/E0005-demo/T1131-test", "run", 1).unwrap();
    assert_eq!(Path::new(&repeated), path);
    assert_eq!(fs::read_to_string(path).unwrap(), "retained transcript\n");
    let contender = ownership::Ownership::acquire(&dir.path().join("locks"), "second").unwrap();
    assert!(contender.transcript(path).is_err());
    drop(owner);
    contender.transcript(path).unwrap();
}

#[test]
fn test_build_kanban_session_path_rejects_non_task_paths() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let workspace = dir.path().join("workspace");
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    fs::create_dir_all(workspace.join("epics")).unwrap();
    fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
    fs::write(workspace.join("README.md"), "# test\n").unwrap();
    let _root = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, dir.path());

    let err = build_kanban_session_path("notes/not-a-task", "workflow-1", 1).unwrap_err();

    assert!(
        err.contains("has no epics/ segment") || err.contains("outside workspace root"),
        "unexpected error: {err}"
    );
}
