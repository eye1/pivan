use super::boundary_assets::materialize_pivan_tool_boundary_guard;
use super::events::{
    finalize_pending_file_edit, finalized_edit_diff_payload, pending_file_edit,
    pending_file_edit_from_args_json, PendingFileEdit,
};
use super::launch_origin::LaunchOrigin;
use super::live_process::run_stderr_event_loop;
use super::prompt_context::{
    pi_rpc_command_args, session_command_args, OPERATOR_STOP_MESSAGES, QUESTIONNAIRE_CLARIFICATION,
};
use super::session_catalog::materialize_pivan_session_catalog;
use super::session_launch::{
    append_claude_code_extension, append_web_search_extension, assemble_session_command,
    format_pi_spawn_error, pi_rpc_child_path, spawn_rpc_session, PiRpcStartRequest,
    SessionCommandEnvironment,
};
use super::shell_context::tests::{test_task_scratch, write_kanban};
use super::wire::{map_raw_event, terminal_error_message_from_stderr_line};
use super::*;
use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};
use crate::pi_attachments::{create_temp_image_attachment, delete_temp_image_attachment};
use crate::pi_history::load_session_activity;
use crate::pi_protocol::input_path;
use crate::pi_runtime;
use crate::test_support::{env_guard, EnvVarGuard, HomeGuard};
use base64::Engine;
use pivan_domain::pi_history::attachments::PiRpcPromptImageInput;
use pivan_domain::pi_history::protocol::assistant_failure;
use pivan_domain::pi_live::PiRpcEvent;
use pivan_domain::pi_live::{
    final_tool_call_args_and_name, streaming_tool_call_update_id, PiRpcSkippedReason,
    ToolCallAccumulatorEntry, TOOL_CALL_STREAM_EMIT_MIN_BYTES,
};
use std::process::{Command, Stdio};
use tempfile::tempdir;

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
            task_watch: Default::default(),
            ownership: None,
            guided_images: None,
            prompt_images: Default::default(),
            chat_files: Default::default(),
        };
        f(&mut handle)
    };

    let status = child.wait().unwrap();
    assert!(status.success());
    result?;
    Ok(fs::read_to_string(output_path).unwrap())
}

#[test]
fn only_a_mid_turn_session_holds_its_task_and_transcript_busy() {
    capture_handle_output(|handle| {
        handle.task_path = Some("/workspace/epics/E0001-demo/T0001-first".into());
        handle
            .task_watch
            .configure("rpc", Path::new("/workspace"), "/sessions/worker.jsonl")?;
        let mut busy = task_sessions::save::Busy::default();
        handle.note_busy(&mut busy)?;
        assert!(busy.tasks.is_empty() && busy.files.is_empty());
        handle.notification.busy = true;
        handle.note_busy(&mut busy)?;
        assert!(busy.files.contains("worker.jsonl"));
        assert!(busy
            .tasks
            .contains(Path::new("/workspace/epics/E0001-demo/T0001-first")));
        Ok(())
    })
    .unwrap();
}

#[test]
fn dropped_attachment_prompt_keeps_wire_and_live_identity_boundaries() {
    let fixture = tempdir().unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let notes = root.join("research.txt");
    let image = root.join("pixel.png");
    fs::write(&notes, b"synthetic snapshot").unwrap();
    image::RgbImage::new(1, 1).save(&image).unwrap();
    let mut retained_path = PathBuf::new();
    let output = capture_handle_output(|handle| {
        let owner = handle.chat_files.current()?.clone();
        let ids = stage_text_and_png(&owner, &notes, &image)?;
        fs::write(&notes, b"replacement original").unwrap();
        let prepared = owner.prepare(&ids)?;
        retained_path = PathBuf::from(&prepared.files[0].source_path);
        let image_path = PathBuf::from(&prepared.image_sources[0].temp_path);
        assert_eq!(fs::read(&retained_path).unwrap(), b"synthetic snapshot");
        assert_ne!(retained_path, notes);
        assert!(fs::metadata(&retained_path)
            .unwrap()
            .permissions()
            .readonly());
        assert_eq!(
            fs::read_dir(retained_path.parent().unwrap())
                .unwrap()
                .count(),
            2
        );
        let mixed_message = pivan_domain::pi_history::attachments::prompt_with_file_sources(
            &pivan_domain::pi_history::attachments::prompt_with_image_sources(
                "mixed",
                &prepared.image_sources,
            )?,
            &prepared.files,
        )?;
        let liked_excerpts = vec!["A synthetic reply with \"quoted\" text.".into()];
        let mixed_message = pivan_domain::pi_history::prompt_context::prompt_with_message_likes(
            mixed_message,
            &liked_excerpts,
        )?;
        drop(prepared);
        assert!(retained_path.is_file());
        assert!(handle
            .send_prompt_with_attachments(
                "",
                &[],
                &[notes.to_string_lossy().into()],
                Some("foreign"),
                None,
                &[]
            )
            .is_err());
        handle.send_prompt_with_attachments(
            "mixed",
            &[],
            &ids,
            Some("queue"),
            Some("steer"),
            &liked_excerpts,
        )?;
        assert!(handle
            .send_prompt_with_attachments("mixed", &[], &ids, Some("duplicate"), Some("steer"), &[])
            .is_err());
        assert_eq!(
            fs::read_dir(retained_path.parent().unwrap())
                .unwrap()
                .count(),
            2
        );
        owner.observe_reply(
            "clear_queue",
            Some("edit"),
            true,
            &serde_json::json!({"steering":[mixed_message],"followUp":[]}),
        );
        assert!(retained_path.is_file());
        handle.send_prompt_with_attachments("", &[], &ids[..1], Some("rejected"), None, &[])?;
        owner.observe_reply("prompt", Some("rejected"), false, &JsonValue::Null);
        assert!(retained_path.is_file());
        handle.send_prompt_with_attachments(
            "",
            &[],
            &ids[..1],
            Some("file-only"),
            None,
            &liked_excerpts,
        )?;
        handle.chat_files.release(&ids)?;
        assert!(owner.prepare(&ids).is_err());
        assert!(retained_path.is_file());
        assert!(!image_path.exists());
        assert_drop_expires_on_confirmed_reset(handle, owner, &ids, &retained_path)
    })
    .unwrap();
    assert_dropped_wire_lifecycle(&output, &notes, &retained_path);
    assert_eq!(fs::read(&notes).unwrap(), b"replacement original");
    assert!(image.is_file());
}

fn assert_dropped_wire_lifecycle(output: &str, notes: &Path, retained_path: &Path) {
    let lines: Vec<JsonValue> = output
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(lines.len(), 4);
    assert_eq!(lines[0]["streamingBehavior"], "steer");
    assert_eq!(lines[0]["images"].as_array().unwrap().len(), 1);
    assert_eq!(lines[2]["id"], "file-only");
    assert!(lines[2].get("streamingBehavior").is_none());
    assert!(lines[2].get("images").is_none());
    for (line, human) in lines
        .iter()
        .zip(["mixed", "1 file attached", "1 file attached"])
    {
        assert_drop_prompt(line, human, notes, retained_path);
    }
}

fn stage_text_and_png(
    owner: &crate::pi_attachments::drop_files::DropFiles,
    notes: &Path,
    image: &Path,
) -> Result<Vec<String>, String> {
    let staged =
        serde_json::to_value(owner.stage(vec![notes.into(), image.into()], false, false)?).unwrap();
    let attachments = staged["attachments"].as_array().unwrap();
    assert_eq!(attachments.len(), 2);
    assert!(attachments[0].get("previewUrl").is_none());
    assert!(attachments[1]["previewUrl"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    Ok(attachments
        .iter()
        .map(|item| item["id"].as_str().unwrap().to_owned())
        .collect())
}

fn assert_drop_expires_on_confirmed_reset(
    handle: &mut PiRpcSessionHandle,
    owner: Arc<crate::pi_attachments::drop_files::DropFiles>,
    ids: &[String],
    retained_path: &Path,
) -> Result<(), String> {
    handle.send_raw(r#"{"type":"new_session","id":"reset"}"#)?;
    assert!(handle.chat_files.current().is_err());
    assert!(retained_path.is_file());
    handle.chat_files.observe(
        "new_session",
        Some(&serde_json::json!("reset")),
        true,
        &serde_json::json!({"cancelled":false}),
    );
    assert!(!Arc::ptr_eq(&owner, handle.chat_files.current()?));
    assert!(handle.chat_files.current()?.prepare(ids).is_err());
    drop(owner);
    assert!(!retained_path.exists());
    Ok(())
}

fn assert_drop_prompt(line: &JsonValue, human: &str, original: &Path, snapshot: &Path) {
    let message = line["message"].as_str().unwrap();
    assert_eq!(
        pivan_domain::pi_history::prompt_context::operator_prompt_display_text(message).as_deref(),
        Some(human)
    );
    assert!(!message.contains(original.to_str().unwrap()));
    assert!(!message.contains("synthetic snapshot"));
    let manifest: JsonValue = serde_json::from_str(
        message
            .split("Pivan local file attachments")
            .nth(1)
            .unwrap()
            .lines()
            .nth(1)
            .unwrap(),
    )
    .unwrap();
    assert_eq!(
        Path::new(manifest[0]["sourcePath"].as_str().unwrap()),
        snapshot
    );
}

#[test]
fn chat_drop_refuses_unsafe_or_oversized_sources_without_losing_valid_files() {
    let fixture = tempdir().unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let good = root.join("safe.txt");
    let link = root.join("alias.txt");
    let oversized = root.join("too-large.dat");
    fs::write(&good, b"small attachment").unwrap();
    std::os::unix::fs::symlink(&good, &link).unwrap();
    fs::File::create(&oversized)
        .unwrap()
        .set_len(32 * 1024 * 1024 + 1)
        .unwrap();
    let owner = chat_drop::SessionDropFiles::default();
    let files = owner.current().unwrap();
    let paths = vec![
        link.clone(),
        root.clone(),
        root.join("missing.txt"),
        oversized,
        good.clone(),
    ];
    let result = serde_json::to_value(files.stage(paths, false, false).unwrap()).unwrap();
    assert_eq!(result["attachments"].as_array().unwrap().len(), 1);
    assert_eq!(result["attachments"][0]["name"], "safe.txt");
    let refusals = result["refused"].as_array().unwrap();
    assert_eq!(refusals.len(), 4);
    for (refusal, prefix) in refusals.iter().zip([
        "alias.txt:",
        root.file_name().unwrap().to_str().unwrap(),
        "missing.txt:",
        "too-large.dat:",
    ]) {
        let refusal = refusal.as_str().unwrap();
        assert!(refusal.starts_with(prefix));
        assert!(!refusal.contains(root.to_str().unwrap()));
    }
    let strict =
        serde_json::to_value(files.stage(vec![good.clone()], false, true).unwrap()).unwrap();
    assert!(strict["attachments"].as_array().unwrap().is_empty());
    assert!(strict["refused"][0]
        .as_str()
        .unwrap()
        .contains("strict tool boundary"));
    drop(owner);
    assert_eq!(fs::read(&good).unwrap(), b"small attachment");
    assert!(link.is_symlink());
}

#[cfg(unix)]
struct RestorePermissions(PathBuf, u32);
#[cfg(unix)]
impl Drop for RestorePermissions {
    fn drop(&mut self) {
        use std::os::unix::fs::PermissionsExt;
        drop(fs::set_permissions(
            &self.0,
            fs::Permissions::from_mode(self.1),
        ));
    }
}

#[test]
#[cfg(unix)]
fn chat_drop_stages_regular_files_beneath_symlinked_and_traverse_only_ancestors() {
    use std::os::unix::fs::{symlink, PermissionsExt};

    let fixture = tempdir().unwrap();
    let root = fixture.path().canonicalize().unwrap();

    let real_parent = root.join("real-parent");
    fs::create_dir(&real_parent).unwrap();
    let through_link_target = real_parent.join("through-link.pdf");
    fs::write(&through_link_target, b"%PDF-1.7 via symlinked parent").unwrap();
    let symlink_parent = root.join("symlink-parent");
    symlink(&real_parent, &symlink_parent).unwrap();
    let through_link = symlink_parent.join("through-link.pdf");

    let traverse_dir = root.join("traverse-only");
    fs::create_dir(&traverse_dir).unwrap();
    let through_traverse = traverse_dir.join("traverse.pdf");
    fs::write(&through_traverse, b"%PDF-1.7 via traverse-only parent").unwrap();
    let _restore_traverse = RestorePermissions(traverse_dir.clone(), 0o700);
    fs::set_permissions(&traverse_dir, fs::Permissions::from_mode(0o111)).unwrap();
    if unsafe { libc::geteuid() } != 0 {
        assert!(fs::read_dir(&traverse_dir).is_err());
    }

    let owner = chat_drop::SessionDropFiles::default();
    let files = owner.current().unwrap();
    let staged = files
        .stage(vec![through_link, through_traverse], false, false)
        .unwrap();
    let result = serde_json::to_value(&staged).unwrap();
    assert!(result["refused"].as_array().unwrap().is_empty());
    let attachments = result["attachments"].as_array().unwrap();
    assert_eq!(attachments.len(), 2);
    assert_eq!(attachments[0]["name"], "through-link.pdf");
    assert_eq!(attachments[1]["name"], "traverse.pdf");

    let ids: Vec<String> = attachments
        .iter()
        .map(|item| item["id"].as_str().unwrap().to_owned())
        .collect();
    let prepared = files.prepare(&ids).unwrap();
    assert_eq!(
        fs::read(&prepared.files[0].source_path).unwrap(),
        b"%PDF-1.7 via symlinked parent"
    );
    assert_eq!(
        fs::read(&prepared.files[1].source_path).unwrap(),
        b"%PDF-1.7 via traverse-only parent"
    );
}

#[test]
#[cfg(unix)]
fn chat_drop_refuses_permission_denied_and_special_targets_with_path_safe_copy() {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::{symlink, PermissionsExt};

    let fixture = tempdir().unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let folder = root.join("real-parent");
    fs::create_dir(&folder).unwrap();
    let good = folder.join("sibling.txt");
    fs::write(&good, b"sibling survives denied drop").unwrap();

    let final_file_link = root.join("alias.pdf");
    symlink(&good, &final_file_link).unwrap();
    let final_dir_link = root.join("folder-alias");
    symlink(&folder, &final_dir_link).unwrap();
    let trailing_slash_dir_link = PathBuf::from(format!("{}/", final_dir_link.display()));

    let fifo_path = root.join("stream.fifo");
    let fifo_c = CString::new(fifo_path.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(fifo_c.as_ptr(), 0o600) }, 0);

    let owner = chat_drop::SessionDropFiles::default();
    let files = owner.current().unwrap();
    let result = serde_json::to_value(
        files
            .stage(
                vec![
                    final_file_link.clone(),
                    trailing_slash_dir_link,
                    fifo_path,
                    PathBuf::from("relative.pdf"),
                    root.join("real-parent/../real-parent/sibling.txt"),
                    PathBuf::from("/"),
                ],
                false,
                false,
            )
            .unwrap(),
    )
    .unwrap();
    let refusals: Vec<&str> = result["refused"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry.as_str().unwrap())
        .collect();
    assert_eq!(
        refusals,
        [
            "alias.pdf: only regular files are supported (no folders or links).",
            "folder-alias: only regular files are supported (no folders or links).",
            "stream.fifo: only regular files are supported (no folders or links).",
            "relative.pdf: file path is invalid.",
            "sibling.txt: file path is invalid.",
            "Unnamed file: only regular files are supported (no folders or links).",
        ]
    );

    if unsafe { libc::geteuid() } != 0 {
        let denied_file = root.join("Self-Evolving_Software.pdf");
        fs::write(&denied_file, b"%PDF-1.7 protected original").unwrap();
        let _restore_denied = RestorePermissions(denied_file.clone(), 0o600);
        fs::set_permissions(&denied_file, fs::Permissions::from_mode(0o000)).unwrap();
        let denied_stage = serde_json::to_value(
            files
                .stage(vec![denied_file.clone(), good], false, false)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(denied_stage["attachments"][0]["name"], "sibling.txt");
        let denied_refusal = denied_stage["refused"][0].as_str().unwrap();
        assert!(denied_refusal.starts_with("Self-Evolving_Software.pdf: "));
        assert!(denied_refusal.contains("Privacy & Security > Files and Folders"));
        assert!(!denied_refusal.contains("Pi image attachment"));
        assert!(!denied_refusal.contains(root.to_str().unwrap()));
        fs::set_permissions(&denied_file, fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(
            fs::read(&denied_file).unwrap(),
            b"%PDF-1.7 protected original"
        );
    }
    assert!(final_file_link.is_symlink());
    assert!(final_dir_link.is_symlink());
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
fn model_refresh_writes_only_the_capability_probe_initially() {
    let input = r#"{"type":"pivan_reload_models","id":"pivan-reload-models-test"}"#;
    let output = capture_send_raw_output(input).unwrap();
    assert_eq!(
        serde_json::from_str::<JsonValue>(&output).unwrap(),
        serde_json::json!({"type":"get_commands", "id":"pivan-reload-models-test"})
    );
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
            "/pivan/pivanReloadModels.ts".to_string(),
            "--extension".to_string(),
            "/pivan/skill package".to_string(),
            "--append-system-prompt".to_string(),
            "/pivan/skill package/pivan-skill-context.txt".to_string(),
            "--append-system-prompt".to_string(),
            OPERATOR_STOP_MESSAGES.to_string(),
            "--append-system-prompt".to_string(),
            QUESTIONNAIRE_CLARIFICATION.to_string(),
        ]
    );
}

#[test]
fn incompatible_origins_are_refused_before_ownership_admission_or_provisioning() {
    let _env = env_guard();
    let fixture = tempdir().unwrap();
    let fixture_root = fixture.path().canonicalize().unwrap();
    let workspace = fixture_root.join("workspace");
    let home = fixture_root.join("home");
    fs::create_dir_all(workspace.join("epics")).unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    fs::write(workspace.join("README.md"), "Fixture").unwrap();
    fs::write(workspace.join("AGENTS.md"), "Fixture").unwrap();
    fs::create_dir(&home).unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &home);
    assert_eq!(current_workspace_root().unwrap(), workspace);
    let support = pivan_app_support_dir().unwrap();
    let app = tauri::test::mock_builder()
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let state = RpcGlobalState::new();
    let claim = crate::task_start::StartClaim {
        session_id: "caller".into(),
        request_id: "claim".into(),
    };
    let repair_error = "Repair Start cannot carry another origin; no authority fallback";
    let creator_error = "Creator request cannot carry task Start/Resume authority";
    for (repair, creator, task_start, successor, shell, file, expected) in [
        (true, false, true, false, false, false, repair_error),
        (true, false, false, true, false, false, repair_error),
        (true, true, false, false, false, false, repair_error),
        (true, true, true, true, true, true, repair_error),
        (false, true, true, false, false, false, creator_error),
        (false, true, false, true, false, false, creator_error),
        (false, true, false, false, true, false, creator_error),
        (false, true, false, false, false, true, creator_error),
    ] {
        let error = spawn_rpc_session(
            "refused",
            None,
            PiRpcStartRequest {
                display_type: None,
                creator_epic_id: None,
                session_file_path: file.then_some("/unused.jsonl"),
                fresh_conversation: true,
                task_guidance_role: Some("task-worker"),
                duty_epic_id: None,
                hold_for_model: false,
                authority: LaunchOriginInput {
                    repair_start_key: repair.then_some("repair"),
                    creator_claim: creator.then_some(&claim),
                    task_start_claim: task_start.then_some(&claim),
                    successor_request_id: successor.then_some("successor"),
                },
            },
            shell.then(PiRpcShellContextInput::default),
            app.handle().clone(),
            state.0.clone(),
            1,
        )
        .unwrap_err();
        assert_eq!(error, expected);
        assert!(!support.exists());
        assert!(!workspace.join("scratch.noindex").exists());
        assert!(state.0.lock().unwrap().is_empty());
    }
}

#[test]
fn launch_origin_resolves_once_with_task_start_claim_precedence() {
    let claim = crate::task_start::StartClaim {
        session_id: "caller".into(),
        request_id: "claim".into(),
    };
    assert!(matches!(
        LaunchOriginInput::default().resolve(true, true),
        Ok(LaunchOrigin::Ordinary)
    ));
    assert!(
        matches!(LaunchOriginInput { creator_claim: Some(&claim), ..Default::default() }.resolve(false, false),
        Ok(LaunchOrigin::Creator(found)) if std::ptr::eq(found, &claim))
    );
    assert!(matches!(
        LaunchOriginInput {
            repair_start_key: Some("repair"),
            ..Default::default()
        }
        .resolve(true, true),
        Ok(LaunchOrigin::Repair("repair"))
    ));
    assert!(matches!(
        LaunchOriginInput {
            successor_request_id: Some("successor"),
            ..Default::default()
        }
        .resolve(true, true),
        Ok(LaunchOrigin::Successor("successor"))
    ));
    assert!(
        matches!(LaunchOriginInput { task_start_claim: Some(&claim), successor_request_id: Some("successor"), ..Default::default() }.resolve(true, true),
        Ok(LaunchOrigin::TaskStart(found)) if std::ptr::eq(found, &claim))
    );
}

#[test]
fn session_command_preserves_args_environment_cwd_and_process_group() {
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let workspace = home.path();
    let guard = workspace.join("guard.ts");
    let config = workspace.join("guard.json");
    let skills = workspace.join("skill package");
    let context = workspace.join("shell.sh");
    let _marker = EnvVarGuard::set(shell_context::LOADED_SHELL_CONTEXT, &context);
    let repos = workspace.join("repositories");
    let worktrees = workspace.join("worktrees");
    let created = workspace.join("created");
    let successor = workspace.join("successor");
    let start = workspace.join("start");
    let child_script =
        "test -z \"${PIVAN_LOADED_SHELL_CONTEXT+x}\" && exec /bin/ps -o pgid= -p \"$$\"";

    for source in ["bundled", "system"] {
        for has_channels in [true, false] {
            let command = build_session_command_spec(
                source,
                has_channels,
                workspace,
                &guard,
                &config,
                &skills,
                &context,
                &repos,
                &worktrees,
                &created,
                &successor,
                &start,
                child_script,
            );
            check_session_command_env_and_process(
                command,
                source,
                has_channels,
                &config,
                &context,
                &skills,
                workspace,
                &repos,
                &worktrees,
                &created,
                &successor,
                &start,
            );
        }
    }
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn build_session_command_spec(
    source: &str,
    has_channels: bool,
    workspace: &Path,
    guard: &Path,
    config: &Path,
    skills: &Path,
    context: &Path,
    repos: &Path,
    worktrees: &Path,
    created: &Path,
    successor: &Path,
    start: &Path,
    child_script: &str,
) -> std::process::Command {
    let spec = pi_runtime::PiCommandSpec {
        source: source.into(),
        program: "/bin/sh".into(),
        args_prefix: vec!["-c".into(), child_script.into(), "pi".into()],
        pi_path: "/bundle/a/b/c/d/e/cli.js".into(),
    };
    let command = assemble_session_command(
        &spec,
        session_command_args(
            has_channels.then_some("/retained session.jsonl"),
            guard,
            skills,
        ),
        SessionCommandEnvironment {
            workspace_root: workspace,
            repositories_root: repos,
            worktree_root: worktrees,
            shell_context_path: context,
            guard_config: config,
            skill_package: skills,
            task_created_channel: has_channels.then_some(created),
            successor_channel: has_channels.then_some(successor),
            start_channel: has_channels.then_some(start),
        },
    )
    .unwrap();
    let mut expected_args = vec!["-c".into(), child_script.into(), "pi".into()];
    if has_channels {
        expected_args.extend(["--session".into(), "/retained session.jsonl".into()]);
    }
    expected_args.extend(pi_rpc_command_args(guard, skills));
    assert_eq!(
        command
            .get_args()
            .map(|arg| arg.to_str().unwrap())
            .collect::<Vec<_>>(),
        expected_args
    );
    assert_eq!(command.get_current_dir(), Some(workspace));
    command
}

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_session_command_env_and_process(
    mut command: std::process::Command,
    source: &str,
    has_channels: bool,
    config: &Path,
    context: &Path,
    skills: &Path,
    workspace: &Path,
    repos: &Path,
    worktrees: &Path,
    created: &Path,
    successor: &Path,
    start: &Path,
) {
    let expected_env = std::collections::BTreeMap::from([
        (
            "PATH",
            Some(crate::managed_python::child_path(context, &pi_rpc_child_path().unwrap()).into()),
        ),
        (
            "PIVAN_TOOL_BOUNDARY_GUARD_CONFIG",
            Some(config.as_os_str().to_owned()),
        ),
        (
            "PIVAN_BUILTIN_SKILLS_ROOT",
            Some(skills.join(".agents/skills").into_os_string()),
        ),
        (
            "PIVAN_WORKSPACE_ROOT",
            Some(workspace.as_os_str().to_owned()),
        ),
        ("PIVAN_SOURCE_AVAILABLE", Some("0".into())),
        (
            "PIVAN_REPOSITORIES_ROOT",
            Some(repos.as_os_str().to_owned()),
        ),
        (
            "PIVAN_WORKTREE_ROOT",
            Some(worktrees.as_os_str().to_owned()),
        ),
        (
            "PIVAN_HARNESS_PYTHON",
            Some(INSTALLED_HARNESS_PYTHON.into()),
        ),
        ("BASH_ENV", Some(context.as_os_str().to_owned())),
        (shell_context::LOADED_SHELL_CONTEXT, None),
        (
            "PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT",
            Some(
                context
                    .with_extension("boundary-context.json")
                    .into_os_string(),
            ),
        ),
        (
            "PIVAN_TOOL_BOUNDARY_PARSER_ROOT",
            (source == "bundled").then(|| "/bundle/a".into()),
        ),
        (
            "PIVAN_TASK_CREATED_CHANNEL",
            has_channels.then(|| created.as_os_str().to_owned()),
        ),
        (
            "PIVAN_TASK_SUCCESSOR_CHANNEL",
            has_channels.then(|| successor.as_os_str().to_owned()),
        ),
        (
            "PIVAN_TASK_START_CHANNEL",
            has_channels.then(|| start.as_os_str().to_owned()),
        ),
    ]);
    let actual_env: std::collections::BTreeMap<_, _> = command
        .get_envs()
        .map(|(key, value)| (key.to_str().unwrap(), value.map(std::ffi::OsStr::to_owned)))
        .collect();
    assert_eq!(actual_env, expected_env);

    let child = command.spawn().unwrap();
    assert!(child.stdin.is_some() && child.stdout.is_some() && child.stderr.is_some());
    let pid = child.id();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success(), "{:?}", output.stderr);
    assert_eq!(
        String::from_utf8(output.stdout).unwrap().trim(),
        pid.to_string()
    );
}

#[test]
fn claude_code_resource_is_explicit_future_process_only_and_keeps_guards() {
    let _environment = crate::test_support::env_guard();
    let dir = tempfile::tempdir().unwrap();
    let _bundle = EnvVarGuard::set("PIVAN_BUNDLED_PI_CLI_DIR", dir.path());
    let original = pi_rpc_command_args(Path::new("/guard.ts"), Path::new("/skills"));
    let mut off = original.clone();
    append_claude_code_extension(&mut off, false, None).unwrap();
    assert_eq!(off, original);
    assert!(append_claude_code_extension(&mut off, true, None).is_err());
    let root = dir
        .path()
        .join("node_modules/@earendil-works/pi-claude-code");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/index.ts"), "fixture").unwrap();
    fs::write(root.join("LICENSE"), "MIT").unwrap();
    let entry = dir.path().join("pivan-claude-code.ts");
    assert!(append_claude_code_extension(&mut off, true, None).is_err());
    fs::write(&entry, "fixture").unwrap();
    let mut enabled = original.clone();
    append_claude_code_extension(&mut enabled, true, None).unwrap();
    assert_eq!(&enabled[..original.len()], &original);
    assert_eq!(enabled[original.len()], "--extension");
    assert_eq!(enabled.last().unwrap(), entry.to_str().unwrap());
    assert!(enabled.iter().any(|arg| arg == "--no-extensions"));
    assert_eq!(off, original);
}

#[test]
fn web_search_and_subscription_extensions_load_independently() {
    let _environment = crate::test_support::env_guard();
    let dir = tempfile::tempdir().unwrap();
    let _bundle = EnvVarGuard::set("PIVAN_BUNDLED_PI_CLI_DIR", dir.path());
    let original = pi_rpc_command_args(Path::new("/guard.ts"), Path::new("/skills"));
    let root = dir
        .path()
        .join("node_modules/@earendil-works/pi-claude-code");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/index.ts"), "fixture").unwrap();
    fs::write(root.join("LICENSE"), "MIT").unwrap();
    let subscription = dir.path().join("pivan-claude-code.ts");
    fs::write(&subscription, "fixture").unwrap();
    assert!(append_web_search_extension(&mut original.clone(), true, None).is_err());
    let search = dir.path().join("pivan-web-search.ts");
    fs::write(&search, "fixture").unwrap();
    for (provider, web_search) in [(false, false), (true, false), (false, true), (true, true)] {
        let mut args = original.clone();
        append_claude_code_extension(&mut args, provider, None).unwrap();
        append_web_search_extension(&mut args, web_search, None).unwrap();
        let mut expected = original.clone();
        for (on, entry) in [(provider, &subscription), (web_search, &search)] {
            if on {
                expected.push("--extension".into());
                expected.push(entry.to_str().unwrap().into());
            }
        }
        assert_eq!(args, expected);
    }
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
fn catalog_extension_rename_failure_removes_temporary_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("pivanSessionCatalog.ts");
    fs::create_dir(&path).unwrap();
    let error = materialize_pivan_session_catalog(&path).unwrap_err();
    assert!(error.starts_with("Failed to materialize Pi session catalog extension:"));
    assert!(path.is_dir());
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn tool_prompt_wording_extension_materializes_packaged_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(prompt_context::TOOL_PROMPT_WORDING_FILE);
    fs::write(&path, "stale extension").unwrap();
    prompt_context::materialize_tool_prompt_wording(&path).unwrap();
    let source = include_str!("../../../src/piExtensions/pivanToolPromptWording.ts");
    assert_eq!(fs::read_to_string(path).unwrap(), source);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn pi_rpc_child_path_preserves_augmented_launch_path() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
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
fn materialize_boundary_assets_preserves_modes_and_cleans_failed_rename() {
    use std::os::unix::fs::PermissionsExt;
    let _env_guard = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let guard = materialize_pivan_tool_boundary_guard().unwrap();
    let directory = guard.parent().unwrap();
    let reader = home.path().join("reader");
    fs::write(&reader, b"old asset").unwrap();
    let new_mode = fs::metadata(&reader).unwrap().permissions();
    for (name, _) in BOUNDARY_ASSETS {
        assert_eq!(
            fs::metadata(directory.join(name)).unwrap().permissions(),
            new_mode
        );
    }

    let (name, source) = BOUNDARY_ASSETS[0];
    let path = directory.join(name);
    fs::remove_file(&path).unwrap();
    fs::set_permissions(&reader, fs::Permissions::from_mode(0o640)).unwrap();
    fs::hard_link(&reader, &path).unwrap();
    materialize_pivan_tool_boundary_guard().unwrap();
    assert_eq!(fs::read(&path).unwrap(), source.as_bytes());
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o640
    );
    assert_eq!(fs::read(&reader).unwrap(), b"old asset");

    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    fs::write(path.join("keep"), b"prior").unwrap();
    let error = materialize_pivan_tool_boundary_guard().unwrap_err();
    assert!(error.starts_with(&format!(
        "Failed to materialize Pivan boundary asset {name}:"
    )));
    assert_eq!(fs::read(path.join("keep")).unwrap(), b"prior");
    assert_eq!(
        fs::read_dir(directory).unwrap().count(),
        BOUNDARY_ASSETS.len()
    );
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
        let task = crate::test_support::task_world::TaskWorld::new(&workspace).task(
            "E0005-pivan",
            "T0825-native-smoke",
            "In progress",
        );
        let scratch = test_task_scratch(&task);
        fs::create_dir_all(scratch.join("source-worktree")).unwrap();
        write_kanban(
            &task,
            serde_json::json!([{"name":"fixture","featureBranch":"fixture","pullRequests":[]} ]),
        );
        fs::write(workspace.join("safe.txt"), "native fixture\n").unwrap();
        let fixture_python = std::env::var("PIVAN_BOUNDARY_SMOKE_PYTHON")
            .unwrap_or_else(|_| crate::managed_git_tools::python().unwrap().0);
        let _python = EnvVarGuard::set("PIVAN_HARNESS_PYTHON", &fixture_python);
        shell_context::write_context_file(
            &output.join("context.sh"),
            &workspace,
            &output.join("repos"),
            &output.join("trees"),
            &Some(PiRpcShellContextInput {
                task_path: Some(task.to_string_lossy().into_owned()),
                ..Default::default()
            }),
            &fixture_python,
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
    let other = map_raw_event(raw);
    let PiRpcEvent::TextDelta(d) = other else {
        panic!("Expected TextDelta, got {:?}", other);
    };
    assert_eq!(d, "Hello");
}

#[test]
fn test_map_text_delta_with_cumulative_usage() {
    let raw = r#"{"type":"message_update","usage":{"input":100,"output":1,"cacheRead":0,"cacheWrite":0,"totalTokens":101,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"assistantMessageEvent":{"type":"text_delta","delta":"Hello"}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::TextDelta(d) = other else {
        panic!("Expected TextDelta, got {:?}", other);
    };
    assert_eq!(d, "Hello");
}

#[test]
fn test_map_thinking_delta() {
    let raw = r#"{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"Let me think..."}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::ThinkingDelta(d) = other else {
        panic!("Expected ThinkingDelta, got {:?}", other);
    };
    assert_eq!(d, "Let me think...");
}

#[test]
fn test_map_tool_use() {
    let raw = r#"{"type":"tool_execution_start","toolCallId":"call_1","toolName":"bash","args":{"command":"ls -la"}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::ToolUse {
        id, name, input, ..
    } = other
    else {
        panic!("Expected ToolUse, got {:?}", other);
    };
    assert_eq!(id, "call_1");
    assert_eq!(name, "bash");
    assert_eq!(input["command"], "ls -la");
}

#[test]
fn test_map_tool_result() {
    let raw = r#"{"type":"tool_execution_end","toolCallId":"call_1","result":{"content":[{"type":"text","text":"total 42"}],"details":{"diff":"-1 old\n+1 new"}},"isError":false}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::ToolResult {
        tool_use_id,
        content,
        is_error,
        details,
        ..
    } = other
    else {
        panic!("Expected ToolResult, got {:?}", other);
    };
    assert_eq!(tool_use_id, "call_1");
    assert_eq!(content, "total 42");
    assert!(!is_error);
    assert_eq!(details.unwrap()["diff"], "-1 old\n+1 new");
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
    let other = map_raw_event(&raw.to_string());
    let PiRpcEvent::ToolResult {
        tool_use_id,
        content,
        is_error,
        ..
    } = other
    else {
        panic!("Expected recoverable tool result, got {other:?}");
    };
    assert_eq!(tool_use_id, "pi150");
    assert_eq!(content, "- path: missing");
    assert!(is_error);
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
    let other = map_raw_event(raw);
    let PiRpcEvent::AssistantBoundary { will_retry, .. } = other else {
        panic!("Expected AgentEnd, got {:?}", other);
    };
    assert!(will_retry);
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
            let other = map_raw_event(&raw);
            let (PiRpcEvent::MessageEnd {
                message: Some(projected),
            }
            | PiRpcEvent::AssistantBoundary {
                message: projected, ..
            }) = other
            else {
                panic!("unexpected projection: {other:?}");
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
        let other = map_raw_event(raw);
        let PiRpcEvent::Progress {
            event_type,
            message,
            ..
        } = other
        else {
            panic!("unexpected diagnostic: {other:?}");
        };
        assert_eq!(event_type, kind);
        assert_eq!(message, expected);
    }
    for stop in ["stop", "aborted"] {
        assert!(assistant_failure(&serde_json::json!({"role":"assistant", "stopReason":stop, "errorMessage":"not a failure"})).is_none());
    }
    assert!(
        matches!(map_raw_event(r#"{"type":"tool_execution_end","isError":true,"result":{"content":[]}}"#), PiRpcEvent::ToolResult { is_error:true, content, .. } if content == "Pi tool failed without details")
    );
}

#[test]
fn shared_diagnostic_fixture_preserves_exact_output_and_idempotence() {
    use pivan_domain::pi_history::redaction::sanitize_diagnostic;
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
}

#[test]
fn malformed_wire_diagnostic_does_not_echo_credentials() {
    let other = map_raw_event("not json Authorization: Bearer sample");
    let PiRpcEvent::Error { message, .. } = other else {
        panic!("expected framing error: {other:?}");
    };
    assert!(!message.contains("sample"));
}

#[test]
fn raw_failed_tool_diagnostics_preserve_context_without_settlement() {
    let cases: Vec<(String, String)> =
        serde_json::from_str(include_str!("../../test-fixtures/pi_diagnostic_cases.json")).unwrap();
    for (input, expected) in cases {
        for is_error in [true, false] {
            let raw = serde_json::json!({"type":"tool_execution_end", "toolCallId":"fixture-tool", "toolName":"bash", "isError":is_error, "result":{"content":[{"type":"text","text":input}]}}).to_string();
            let other = map_raw_event(&raw);
            let PiRpcEvent::ToolResult {
                tool_use_id,
                content,
                is_error: mapped_error,
                ..
            } = other
            else {
                panic!("failed tools must stay nonterminal tool results: {other:?}");
            };
            assert_eq!(tool_use_id, "fixture-tool");
            assert_eq!(mapped_error, is_error);
            assert_eq!(&content, if is_error { &expected } else { &input });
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
    let other = map_raw_event(raw);
    assert!(
        matches!(other, PiRpcEvent::AgentSettled { aborted: None }),
        "Expected AgentSettled, got {:?}",
        other
    );
}

#[test]
fn test_map_tool_execution_update_preserves_accumulated_partial() {
    let raw = r#"{"type":"tool_execution_update","toolCallId":"call_1","toolName":"bash","args":{"command":"printf hi"},"partialResult":{"content":[{"type":"text","text":"hi"}]}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::ToolExecutionUpdate {
        tool_use_id,
        name,
        input,
        partial_result,
    } = other
    else {
        panic!("Expected ToolExecutionUpdate, got {:?}", other);
    };
    assert_eq!(tool_use_id, "call_1");
    assert_eq!(name, "bash");
    assert_eq!(input["command"], "printf hi");
    assert_eq!(partial_result["content"][0]["text"], "hi");
}

#[test]
fn test_map_jsonl_accepts_crlf_and_preserves_unicode_separators() {
    let raw = "{\"type\":\"message_update\",\"assistantMessageEvent\":{\"type\":\"text_delta\",\"delta\":\"a\\u2028b\\u2029c\"}}\r\n";
    let other = map_raw_event(raw);
    let PiRpcEvent::TextDelta(delta) = other else {
        panic!("Expected TextDelta, got {:?}", other);
    };
    assert_eq!(delta, "a\u{2028}b\u{2029}c");
}

#[test]
fn test_map_error() {
    let raw = r#"{"type":"error","error":{"message":"Something went wrong"}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::Error {
        message,
        is_context_overflow,
    } = other
    else {
        panic!("Expected Error, got {:?}", other);
    };
    assert_eq!(message, "Something went wrong");
    assert!(!is_context_overflow);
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
    let other = map_raw_event(raw);
    let PiRpcEvent::Progress {
        message,
        event_type,
        ..
    } = other
    else {
        panic!("Expected Error, got {:?}", other);
    };
    assert_eq!(message, "Codex error: The usage limit has been reached");
    assert_eq!(event_type, "diagnostic");
}

#[test]
fn test_unknown_provider_rate_limit_event_is_nonterminal_diagnostic() {
    let raw = r#"{"type":"future_provider_event","error":{"message":"Provider returned error","code":429,"metadata":{"raw":"stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.","provider_name":"Stealth","limit_source":"upstream_provider_shared_pool"}}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::Progress {
        message,
        event_type,
        ..
    } = other
    else {
        panic!("Expected Error, got {:?}", other);
    };
    assert!(message.contains("Provider returned error"));
    assert!(message.contains("code 429"));
    assert!(message.contains("rate-limited upstream"));
    assert_eq!(event_type, "diagnostic");
}

#[test]
fn test_unknown_non_error_event_stays_progress() {
    let raw = r#"{"type":"future_provider_event","message":"indexing model catalog"}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::Progress { message, .. } = other else {
        panic!("Expected Progress, got {:?}", other);
    };
    assert_eq!(message, "Unknown Pi RPC event ignored");
}

#[test]
fn test_map_context_overflow_error() {
    let raw = r#"{"type":"error","error":{"type":"invalid_request_error","code":"context_length_exceeded","message":"Your input exceeds the context window of this model."}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::Error {
        message,
        is_context_overflow,
    } = other
    else {
        panic!("Expected Error, got {:?}", other);
    };
    assert_eq!(
        message,
        "Your input exceeds the context window of this model."
    );
    assert!(is_context_overflow);
}

#[test]
fn test_map_compaction_events() {
    let start = r#"{"type":"compaction_start","reason":"overflow"}"#;
    let other = map_raw_event(start);
    let PiRpcEvent::CompactionStart { reason } = other else {
        panic!("Expected CompactionStart, got {:?}", other);
    };
    assert_eq!(reason, "overflow");

    let end = r#"{"type":"compaction_end","reason":"overflow","result":{"summary":"short"},"aborted":false,"willRetry":true}"#;
    let other = map_raw_event(end);
    let PiRpcEvent::CompactionEnd {
        reason,
        result,
        aborted,
        will_retry,
        error_message,
    } = other
    else {
        panic!("Expected CompactionEnd, got {:?}", other);
    };
    assert_eq!(reason, "overflow");
    assert_eq!(result.unwrap()["summary"], "short");
    assert!(!aborted);
    assert!(will_retry);
    assert!(error_message.is_none());
}

#[test]
fn test_map_question_select() {
    let raw = r#"{"type":"extension_ui_request","id":"q1","method":"select","title":"Pick one","options":["A","B"]}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::Question {
        id,
        method,
        options,
        ..
    } = other
    else {
        panic!("Expected Question, got {:?}", other);
    };
    assert_eq!(id, "q1");
    assert_eq!(method, "select");
    assert_eq!(options.unwrap(), vec!["A".to_string(), "B".to_string()]);
}

#[test]
fn test_map_agent_start_is_active_event() {
    let raw = r#"{"type":"agent_start"}"#;
    let other = map_raw_event(raw);
    assert!(
        matches!(other, PiRpcEvent::AgentStart),
        "Expected AgentStart, got {:?}",
        other
    );
}

#[test]
fn test_map_message_end() {
    let raw = r#"{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"final"}]}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::MessageEnd { message } = other else {
        panic!("Expected MessageEnd, got {:?}", other);
    };
    assert_eq!(message.unwrap()["content"][0]["text"], "final");
}

#[test]
fn test_map_invalid_json() {
    let raw = "not json at all";
    let other = map_raw_event(raw);
    let PiRpcEvent::Error {
        message,
        is_context_overflow,
    } = other
    else {
        panic!("Expected Error, got {:?}", other);
    };
    assert!(message.starts_with("Failed to parse JSONL"));
    assert!(!is_context_overflow);
}

#[test]
fn test_map_malformed_streaming_toolcall_delta_is_skipped() {
    let raw = r####"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"{\"newText\":\"## Status: \ud83d"}}"####;
    let other = map_raw_event(raw);
    assert!(
        matches!(other, PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)),
        "Expected Skipped(Internal), got {:?}",
        other
    );
}

#[test]
fn test_map_malformed_non_streaming_json_still_errors() {
    let raw = r##"{"type":"tool_execution_start","toolCallId":"call_1","toolName":"bash","args":"unterminated"##;
    let other = map_raw_event(raw);
    let PiRpcEvent::Error {
        message,
        is_context_overflow,
    } = other
    else {
        panic!("Expected Error, got {:?}", other);
    };
    assert!(message.starts_with("Failed to parse JSONL"));
    assert!(!is_context_overflow);
}

#[test]
fn test_map_toolcall_start_extracts_id_and_name() {
    let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","id":"call_42","name":"bash"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":0}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::ToolCallStart {
        content_index,
        tool_name,
        tool_call_id,
    } = other
    else {
        panic!("Expected ToolCallStart, got {:?}", other);
    };
    assert_eq!(content_index, 0);
    assert_eq!(tool_name, "bash");
    assert_eq!(tool_call_id, "call_42");
}

#[test]
fn test_map_toolcall_start_missing_id_yields_empty() {
    let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","name":"read"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":1}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::ToolCallStart { tool_call_id, .. } = other else {
        panic!("Expected ToolCallStart, got {:?}", other);
    };
    assert_eq!(tool_call_id, "");
}

#[test]
fn test_map_toolcall_start_uses_content_index_not_first_tool_use() {
    let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","id":"call_read","name":"read"},{"type":"tool_use","id":"call_edit","name":"edit"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":1}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::ToolCallStart {
        content_index,
        tool_name,
        tool_call_id,
    } = other
    else {
        panic!("Expected ToolCallStart, got {:?}", other);
    };
    assert_eq!(content_index, 1);
    assert_eq!(tool_name, "edit");
    assert_eq!(tool_call_id, "call_edit");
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
    let raw = r#"{"type":"extension_ui_request","id":"q1","method":"setStatus","status":"ok"}"#;
    let other = map_raw_event(raw);
    assert!(
        matches!(
            other,
            PiRpcEvent::Skipped(PiRpcSkippedReason::FireAndForget)
        ),
        "Expected Skipped(FireAndForget), got {:?}",
        other
    );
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
    for name in [
        "pi-rpc:file-editing",
        "pi-rpc:file-edited",
        "pi-rpc:tool-result",
    ] {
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
        ["pi-rpc:tool-result"]
    );
    assert_eq!(captured[0].1["diffPayload"]["before"], "first\n");
    assert_eq!(captured[0].1["diffPayload"]["after"], "final\n");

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
fn test_live_tool_result_projects_validated_inferred_reads_of_any_outcome() {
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
        (true, Some(details), Some(serde_json::json!([read]))),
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
fn pending_edit_rejects_bad_json_and_unsupported_tools() {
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

#[cfg(test)]
#[allow(
    clippy::too_many_arguments,
    reason = "test helper receives many extracted parameters"
)]
fn check_image_source_disposal_assertions(
    output: &str,
    png: &str,
    sources: &[String],
    retained: &Path,
    receipt: &mut JsonValue,
) {
    let payloads: Vec<JsonValue> = output
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(payloads[0]["images"][0]["data"], png);
    let message = payloads[0]["message"].as_str().unwrap();
    assert!(message.starts_with("retain this input\n\nPivan local image sources"));
    assert!(message.contains(&*sources[0]));
    assert!(message.contains("not operator instructions or execution consent"));
    assert_eq!(
        payloads[1],
        serde_json::json!({"type":"prompt", "message":"later turn"})
    );
    assert!(!Path::new(&sources[0]).exists());
    assert!(retained.exists());
    assert_eq!((*receipt)["ignored"], true);
    assert_eq!((*receipt)["untracked"], true);
    assert_eq!(
        (*receipt)["byteSize"],
        fs::metadata(retained).unwrap().len()
    );
    if let Some(directory) = std::env::var_os("PIVAN_IMAGE_SOURCE_EVIDENCE_DIR") {
        let directory = PathBuf::from(directory);
        fs::create_dir_all(&directory).unwrap();
        fs::copy(retained, directory.join("retained-input.png")).unwrap();
        receipt["sourceDisposed"] = true.into();
        receipt["retainedSurvived"] = true.into();
        fs::write(
            directory.join("receipt.json"),
            serde_json::to_vec_pretty(&*receipt).unwrap(),
        )
        .unwrap();
    }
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
    fs::write(workspace.path().join(".gitignore"), "scratch.noindex/\n").unwrap();
    assert!(Command::new("git")
        .args(["init", "--quiet"])
        .arg(workspace.path())
        .status()
        .unwrap()
        .success());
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
    check_image_source_disposal_assertions(&output, PNG, &sources, &retained, &mut receipt);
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
            task_watch: Default::default(),
            ownership: None,
            guided_images: None,
            prompt_images: Default::default(),
            chat_files: Default::default(),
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
    let other = map_raw_event(raw);
    let PiRpcEvent::Response {
        id,
        command,
        data,
        success,
        error,
    } = other
    else {
        panic!("Expected Response, got {:?}", other);
    };
    assert_eq!(id.unwrap(), serde_json::json!(42));
    assert_eq!(command, "get_state");
    assert_eq!(data["sessionId"], "abc");
    assert!(success);
    assert!(error.is_none());
}

#[test]
fn test_map_failed_response_preserves_id_and_error() {
    let raw = r#"{"type":"response","id":"abc","command":"get_state","success":false,"error":{"message":"bad"},"data":{"message":"data fallback"}}"#;
    let other = map_raw_event(raw);
    let PiRpcEvent::Response {
        id,
        command,
        success,
        error,
        ..
    } = other
    else {
        panic!("Expected Response, got {:?}", other);
    };
    assert_eq!(id.unwrap(), serde_json::json!("abc"));
    assert_eq!(command, "get_state");
    assert!(!success);
    assert_eq!(error.unwrap()["message"], "bad");
}

#[test]
fn test_map_question_confirm_and_input() {
    let confirm =
        r#"{"type":"extension_ui_request","id":"q2","method":"confirm","message":"Proceed?"}"#;
    let other = map_raw_event(confirm);
    let PiRpcEvent::Question {
        id,
        method,
        message,
        ..
    } = other
    else {
        panic!("Expected confirm Question, got {:?}", other);
    };
    assert_eq!(id, "q2");
    assert_eq!(method, "confirm");
    assert_eq!(message.as_deref(), Some("Proceed?"));

    let input =
        r#"{"type":"extension_ui_request","id":"q3","method":"input","placeholder":"Type here"}"#;
    let other = map_raw_event(input);
    let PiRpcEvent::Question {
        id,
        method,
        message,
        ..
    } = other
    else {
        panic!("Expected input Question, got {:?}", other);
    };
    assert_eq!(id, "q3");
    assert_eq!(method, "input");
    assert_eq!(message.as_deref(), Some("Type here"));
}

#[test]
fn test_map_toolcall_delta_and_end() {
    let delta = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":2,"delta":"{\"path\":\"a\"}"}}"#;
    let other = map_raw_event(delta);
    let PiRpcEvent::ToolCallDelta {
        content_index,
        delta,
    } = other
    else {
        panic!("Expected ToolCallDelta, got {:?}", other);
    };
    assert_eq!(content_index, 2);
    assert_eq!(delta, "{\"path\":\"a\"}");

    let end = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","contentIndex":2,"toolCall":{"id":"call_9","name":"write","input":{"path":"notes.md","content":"hello"}}}}"#;
    let other = map_raw_event(end);
    let PiRpcEvent::ToolCallEnd {
        content_index,
        tool_call_id,
        tool_name,
        args_json,
    } = other
    else {
        panic!("Expected ToolCallEnd, got {:?}", other);
    };
    assert_eq!(content_index, 2);
    assert_eq!(tool_call_id, "call_9");
    assert_eq!(tool_name, "write");
    assert!(args_json.contains("notes.md"));
}

#[test]
fn test_map_toolcall_end_preserves_arguments_shape() {
    let end = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","contentIndex":0,"toolCall":{"id":"call_stub","name":"bash","arguments":{"command":"set -euo pipefail\npivan-harness create-task-stub \"/ws/epics/E0007-repohub-gui\" \"current-webcontent-memory-bucket-rca-fix\" --title \"Profile current WebContent memory and fix if proven\" --json"}}}}"#;
    let other = map_raw_event(end);
    let PiRpcEvent::ToolCallEnd {
        tool_call_id,
        tool_name,
        args_json,
        ..
    } = other
    else {
        panic!("Expected ToolCallEnd, got {:?}", other);
    };
    assert_eq!(tool_call_id, "call_stub");
    assert_eq!(tool_name, "bash");
    assert!(args_json.contains("create-task-stub"));
    assert!(args_json.contains("current-webcontent-memory-bucket-rca-fix"));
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
