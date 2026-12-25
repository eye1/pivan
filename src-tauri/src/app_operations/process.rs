use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, Stdio};

pub(super) fn spawn_child_process(
    workspace: &Path,
    path: PathBuf,
    name: &str,
    id: &str,
    graceful_cancellation: bool,
) -> Result<(Child, ChildStdin, ChildStdout, ChildStderr), String> {
    let mut command = Command::new(path);
    command.arg("app");
    configure_app_command(&mut command, workspace, name, id, graceful_cancellation);
    let mut child = command
        .spawn()
        .map_err(|err| format!("Failed to start app operation {name}: {err}"))?;
    let stdin = child
        .stdin
        .take()
        .ok_or("App operation stdin unavailable")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("App operation stdout unavailable")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("App operation stderr unavailable")?;
    Ok((child, stdin, stdout, stderr))
}

fn configure_app_command(
    command: &mut Command,
    workspace: &Path,
    name: &str,
    id: &str,
    graceful_cancellation: bool,
) {
    if cfg!(test) && name == "retention.sweep" {
        command.env_remove("TMPDIR");
    }
    if graceful_cancellation {
        command.arg("--parent-stream");
    }
    command
        .current_dir(workspace)
        .env("PATH", crate::exec_env::startup_safe_augmented_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("PIVAN_RETENTION_RUN_ID", id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
}

pub(super) fn stop_child(child: &mut Child) {
    match child.kill() {
        Err(error) if error.raw_os_error() != Some(libc::ESRCH) => {
            eprintln!("[app-operations] Could not stop child: {:?}", error.kind());
        }
        _ => {}
    }
}
