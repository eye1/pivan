use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

pub(super) fn app_command(
    path: PathBuf,
    workspace: &Path,
    name: &str,
    id: &str,
    graceful_cancellation: bool,
) -> Command {
    let mut command = Command::new(path);
    command.arg("app");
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
    command
}

pub(super) fn stop_child(child: &mut Child) {
    match child.kill() {
        Err(error) if error.raw_os_error() != Some(libc::ESRCH) => {
            eprintln!("[app-operations] Could not stop child: {:?}", error.kind());
        }
        _ => {}
    }
}
