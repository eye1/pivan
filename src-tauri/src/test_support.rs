pub(crate) mod inherited_writer;
pub(crate) mod task_world;
#[cfg(test)]
mod tests;

use std::ffi::OsString;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, OnceLock};

pub(crate) struct TestEnvironmentGuard {
    _lock: MutexGuard<'static, ()>,
    routing: Vec<(OsString, OsString)>,
}

fn is_session_routing(key: &str) -> bool {
    key.starts_with("PIVAN_SOURCE_")
        || matches!(
            key,
            "BASH_ENV"
                | "PIVAN_MANAGED_GIT_TOOLS_ROOT"
                | "PIVAN_WORKSPACE_ROOT"
                | "PIVAN_STATE_LOG_DIR"
                | "PIVAN_WORKTREE_ROOT"
                | "PIVAN_REPOSITORIES_ROOT"
                | "PIVAN_TASK_PATH"
                | "PIVAN_TASK_SCRATCH"
                | "PIVAN_EPIC_PATH"
                | "PIVAN_EPIC_ID"
                | "PIVAN_REPO_NAME"
                | "PIVAN_REPO_PATH"
                | "PIVAN_GUI_PATH"
                | "PIVAN_TASK_CREATED_CHANNEL"
                | "PIVAN_HARNESS_PYTHON"
                | "PIVAN_HARNESS_RUNTIME_ROOT"
                | "PIVAN_HARNESS_PACKAGE_ROOT"
        )
}

fn take_session_routing() -> Vec<(OsString, OsString)> {
    let routing: Vec<_> = std::env::vars_os()
        .filter(|(key, _)| is_session_routing(&key.to_string_lossy()))
        .collect();
    for (key, _) in &routing {
        std::env::remove_var(key);
    }
    routing
}

impl Drop for TestEnvironmentGuard {
    fn drop(&mut self) {
        take_session_routing();
        for (key, value) in &self.routing {
            std::env::set_var(key, value);
        }
    }
}

pub(crate) fn env_guard() -> TestEnvironmentGuard {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let lock = LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    TestEnvironmentGuard {
        _lock: lock,
        routing: take_session_routing(),
    }
}

const CHILD_TEST: &str = "PIVAN_TEST_ISOLATED_ENV";

fn is_isolated_child(name: &str) -> bool {
    std::env::var_os(CHILD_TEST).as_deref() == Some(std::ffi::OsStr::new(name))
}

pub(crate) fn relaunch_for_env_isolation() -> bool {
    const ENTERED: &str = "Pivan test entered its isolated environment";
    let thread = std::thread::current();
    let name = thread.name().expect("libtest must supply the test name");
    if is_isolated_child(name) {
        println!("{ENTERED}");
        return false;
    }

    let _env = env_guard();
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", name, "--nocapture"])
        .env(CHILD_TEST, name)
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        output.status.success() && stdout.contains(ENTERED),
        "{name}: isolated test did not pass ({})\n{stdout}\n{}",
        output.status,
        String::from_utf8_lossy(&output.stderr)
    );
    true
}

pub(crate) struct EnvVarGuard {
    key: &'static str,
    previous: Option<OsString>,
}

impl EnvVarGuard {
    pub(crate) fn set(key: &'static str, value: impl AsRef<std::ffi::OsStr>) -> Self {
        assert!(
            key != "PATH" || std::thread::current().name().is_some_and(is_isolated_child),
            "Tests must not change process PATH without isolation; use relaunch_for_env_isolation()"
        );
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

pub(crate) struct HomeGuard(Option<OsString>);

impl HomeGuard {
    pub(crate) fn set(path: &Path) -> Self {
        let previous = std::env::var_os("HOME");
        std::env::set_var("HOME", path);
        Self(previous)
    }
}

impl Drop for HomeGuard {
    fn drop(&mut self) {
        match &self.0 {
            Some(previous) => std::env::set_var("HOME", previous),
            None => std::env::remove_var("HOME"),
        }
    }
}

pub(crate) struct IsolatedWorkspaceRootGuard {
    _home: HomeGuard,
    _workspace_root: EnvVarGuard,
    _runtime_root: crate::workspace_ops::RuntimeWorkspaceRootGuard,
}

impl IsolatedWorkspaceRootGuard {
    pub(crate) fn set(workspace_root: &Path, home: &Path) -> Self {
        Self {
            _home: HomeGuard::set(home),
            _workspace_root: EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", workspace_root),
            _runtime_root: crate::workspace_ops::RuntimeWorkspaceRootGuard::clear(),
        }
    }
}

pub(crate) struct HelperHolder(std::process::Child);

impl HelperHolder {
    pub(crate) fn spawn(script: &str, args: &[&Path]) -> Self {
        use std::io::BufRead;
        let agent =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent");
        let mut child = std::process::Command::new("python3")
            .args(["-I", "-c", script])
            .arg(agent)
            .args(args)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let mut ready = String::new();
        std::io::BufReader::new(child.stdout.as_mut().unwrap())
            .read_line(&mut ready)
            .unwrap();
        assert_eq!(ready.trim(), "held", "helper holder did not acquire");
        Self(child)
    }

    pub(crate) fn release(mut self) {
        drop(self.0.stdin.take());
        assert!(self.0.wait().unwrap().success());
    }

    pub(crate) fn crash(mut self) {
        self.0.kill().unwrap();
        self.0.wait().unwrap();
    }
}

impl Drop for HelperHolder {
    fn drop(&mut self) {
        drop(self.0.kill());
        drop(self.0.wait());
    }
}
