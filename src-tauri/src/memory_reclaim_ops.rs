//! Fallible restart preparation. Leave the app and watcher usable if spawning fails.
use std::process::Command;
use tauri::Manager;

pub(crate) fn restart(app: &tauri::AppHandle) -> Result<(), String> {
    let env = app.env();
    let binary = tauri::process::current_binary(&env)
        .map_err(|error| format!("Cannot locate Pivan for restart: {error}"))?;
    let mut command = Command::new(binary);
    command.args(env.args_os.iter().skip(1));
    command.env(
        "PIVAN_MEMORY_RECLAIM_PARENT_PID",
        std::process::id().to_string(),
    );
    spawn_replacement(&mut command)?;
    // The production singleton waits for its launching parent to release the
    // process before acquiring the lock. Normal exit owns runtime cleanup.
    app.exit(0);
    Ok(())
}

fn spawn_replacement(command: &mut Command) -> Result<(), String> {
    command.spawn().map(|_| ()).map_err(|error| {
        format!("Cannot relaunch Pivan; the current app has not been closed: {error}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spawn_failure_is_reported_before_shutdown() {
        let dir = tempfile::tempdir().unwrap();
        let error =
            spawn_replacement(&mut Command::new(dir.path().join("missing-pivan"))).unwrap_err();
        assert!(error.contains("current app has not been closed"));
    }
}
