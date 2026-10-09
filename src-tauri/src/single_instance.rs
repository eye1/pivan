use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub fn acquire_single_instance_lock_if_enabled() -> Option<SingleInstanceGuard> {
    let debug_build = cfg!(debug_assertions);
    let smoke_bridge = production_smoke_bridge_enabled();
    if !single_instance_enabled_for_build(debug_build, smoke_bridge) {
        let reason = if debug_build {
            "dev build"
        } else {
            "production smoke bridge"
        };
        eprintln!("Pivan {reason}: single-instance lock disabled");
        return None;
    }

    Some(acquire_single_instance_lock())
}

pub fn acquire_single_instance_lock() -> SingleInstanceGuard {
    acquire_lock_at(
        single_instance_lock_path(),
        std::time::Duration::from_secs(5),
    )
    .unwrap_or_else(|error| {
        eprintln!("{error}");
        std::process::exit(1);
    })
}

fn acquire_lock_at(
    lock_path: PathBuf,
    parent_exit_timeout: std::time::Duration,
) -> Result<SingleInstanceGuard, String> {
    acquire_lock_with_parent(lock_path, parent_exit_timeout, parent_process_id())
}

fn acquire_lock_with_parent(
    lock_path: PathBuf,
    parent_exit_timeout: std::time::Duration,
    parent_pid: u32,
) -> Result<SingleInstanceGuard, String> {
    // Capture the legitimate restart parent once. After exit getppid changes
    // before the old PID necessarily disappears (it can remain an unreaped
    // zombie). That transition is not evidence of a live non-parent owner.
    let started = std::time::Instant::now();
    loop {
        match fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&lock_path)
        {
            Ok(mut file) => {
                let pid = std::process::id();
                writeln!(file, "{}", pid)
                    .map_err(|error| format!("Cannot write Pivan lock: {error}"))?;
                return Ok(SingleInstanceGuard { path: lock_path });
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                match read_pid_from_lock(&lock_path) {
                    Some(pid) if is_process_alive(pid) => {
                        // A restart spawns its replacement before exiting. Wait only for
                        // our actual parent, never remove or bypass a live owner's lock.
                        if pid > 1 && pid == parent_pid && started.elapsed() < parent_exit_timeout {
                            std::thread::sleep(std::time::Duration::from_millis(25));
                            continue;
                        }
                        return Err(format!(
                            "Pivan is already running (PID {pid}). Only one instance allowed."
                        ));
                    }
                    _ => {
                        fs::remove_file(&lock_path)
                            .map_err(|error| format!("Cannot remove stale Pivan lock: {error}"))?;
                    }
                }
            }
            Err(error) => return Err(format!("Cannot create Pivan lock: {error}")),
        }
    }
}

pub struct SingleInstanceGuard {
    path: PathBuf,
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if read_pid_from_lock(&self.path) == Some(std::process::id()) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn single_instance_enabled_for_build(debug_build: bool, smoke_bridge: bool) -> bool {
    !debug_build && !smoke_bridge
}

fn production_smoke_bridge_enabled() -> bool {
    matches!(
        std::env::var("PIVAN_SMOKE_BRIDGE")
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase()
            .as_str(),
        "1" | "true" | "yes" | "on"
    )
}

fn single_instance_lock_path() -> PathBuf {
    #[cfg(unix)]
    {
        let uid = unsafe { libc::getuid() };
        let suffix = if cfg!(debug_assertions) { "-dev" } else { "" };
        std::path::PathBuf::from(format!("/tmp/pivan{}-{}.lock", suffix, uid))
    }
    #[cfg(not(unix))]
    {
        let suffix = if cfg!(debug_assertions) { "-dev" } else { "" };
        std::env::temp_dir().join(format!("pivan{}.lock", suffix))
    }
}

fn read_pid_from_lock(path: &Path) -> Option<u32> {
    let mut content = String::new();
    fs::File::open(path)
        .ok()?
        .read_to_string(&mut content)
        .ok()?;
    content.trim().parse::<u32>().ok()
}

#[cfg(unix)]
fn parent_process_id() -> u32 {
    unsafe { libc::getppid() as u32 }
}

#[cfg(not(unix))]
fn parent_process_id() -> u32 {
    0
}

#[cfg(unix)]
fn is_process_alive(pid: u32) -> bool {
    if pid == 0 || pid > i32::MAX as u32 {
        return false;
    }
    unsafe {
        libc::kill(pid as i32, 0) == 0
            || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
}

#[cfg(not(unix))]
fn is_process_alive(_pid: u32) -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_read_pid_from_lock_valid() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join("test.lock");
        std::fs::write(&lock_path, "12345\n").unwrap();
        assert_eq!(read_pid_from_lock(&lock_path), Some(12345));
    }

    #[test]
    fn test_read_pid_from_lock_missing() {
        assert_eq!(read_pid_from_lock(Path::new("/nonexistent/pid.lock")), None);
    }

    #[test]
    fn test_read_pid_from_lock_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join("test.lock");
        std::fs::write(&lock_path, "not-a-pid").unwrap();
        assert_eq!(read_pid_from_lock(&lock_path), None);
    }

    #[test]
    fn test_single_instance_enabled_for_build_keeps_release_singleton_only() {
        assert!(!single_instance_enabled_for_build(true, false));
        assert!(!single_instance_enabled_for_build(true, true));
        assert!(single_instance_enabled_for_build(false, false));
        assert!(!single_instance_enabled_for_build(false, true));
    }

    #[test]
    fn test_production_smoke_bridge_env_disables_release_singleton() {
        std::env::set_var("PIVAN_SMOKE_BRIDGE", "1");
        assert!(production_smoke_bridge_enabled());
        std::env::set_var("PIVAN_SMOKE_BRIDGE", "true");
        assert!(production_smoke_bridge_enabled());
        std::env::set_var("PIVAN_SMOKE_BRIDGE", "0");
        assert!(!production_smoke_bridge_enabled());
        std::env::remove_var("PIVAN_SMOKE_BRIDGE");
        assert!(!production_smoke_bridge_enabled());
    }

    #[test]
    fn test_single_instance_guard_drop_removes_lock_file() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join("pivan.lock");
        std::fs::write(&lock_path, format!("{}\n", std::process::id())).unwrap();

        {
            let _guard = SingleInstanceGuard {
                path: lock_path.clone(),
            };
            assert!(lock_path.exists());
        }

        assert!(!lock_path.exists());
    }

    // Re-exec test fixtures exercise the real PID-file algorithm without ever
    // consulting the operator's production lock path.
    #[test]
    fn restart_child_fixture() {
        let Ok(root) = std::env::var("T0928_LOCK_FIXTURE") else {
            return;
        };
        let root = PathBuf::from(root);
        let parent = parent_process_id();
        let path = root.join("instance.lock");
        assert_eq!(read_pid_from_lock(&path), Some(parent));
        assert!(acquire_lock_with_parent(path.clone(), std::time::Duration::ZERO, parent).is_err());
        assert_eq!(read_pid_from_lock(&path), Some(parent));
        // Admission is now observed, not merely child process startup. The
        // parent may exit immediately without racing the identity capture.
        fs::write(root.join("child-started"), "live parent refused").unwrap();
        let started = std::time::Instant::now();
        while parent_process_id() == parent {
            assert!(started.elapsed() < std::time::Duration::from_secs(2));
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        // The outer coordinator deliberately has not reaped the old parent.
        // Force the observed race instead of hoping to hit a scheduling window.
        assert!(is_process_alive(parent));
        let bounded_wait = std::time::Duration::from_millis(30);
        let started = std::time::Instant::now();
        assert!(acquire_lock_with_parent(path.clone(), bounded_wait, parent).is_err());
        assert!(started.elapsed() >= bounded_wait);
        assert_eq!(read_pid_from_lock(&path), Some(parent));
        fs::write(
            root.join("reparented-owner"),
            "captured parent still waitable",
        )
        .unwrap();
        let guard =
            acquire_lock_with_parent(path, std::time::Duration::from_secs(2), parent).unwrap();
        fs::write(
            root.join("replacement-ready"),
            std::process::id().to_string(),
        )
        .unwrap();
        drop(guard);
        fs::write(root.join("replacement-completed"), "guard released").unwrap();
    }

    #[test]
    fn restart_parent_fixture() {
        let Ok(root) = std::env::var("T0928_PARENT_FIXTURE") else {
            return;
        };
        let root = PathBuf::from(root);
        let _guard =
            acquire_lock_at(root.join("instance.lock"), std::time::Duration::ZERO).unwrap();
        let _child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "single_instance::tests::restart_child_fixture",
                "--nocapture",
            ])
            .env_remove("T0928_PARENT_FIXTURE")
            .env("T0928_LOCK_FIXTURE", &root)
            .spawn()
            .unwrap();
        let started = std::time::Instant::now();
        while !root.join("child-started").exists() {
            assert!(started.elapsed() < std::time::Duration::from_secs(3));
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(
            fs::read_to_string(root.join("child-started")).unwrap(),
            "live parent refused"
        );
        assert!(!root.join("replacement-ready").exists());
        // Match Tauri's process exit: stack guards are not dropped.
        std::process::exit(0);
    }

    #[cfg(unix)]
    #[test]
    fn replacement_waits_for_live_parent_then_acquires_stale_lock() {
        use std::os::unix::process::CommandExt;
        use std::process::Stdio;
        let dir = tempfile::tempdir().unwrap();
        let mut command = std::process::Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "single_instance::tests::restart_parent_fixture",
                "--nocapture",
            ])
            .env("T0928_PARENT_FIXTURE", dir.path())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .process_group(0);
        let mut parent = command.spawn().unwrap();
        let group = parent.id() as i32;
        let mut stdout = parent.stdout.take().unwrap();
        let mut stderr = parent.stderr.take().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let reader = std::thread::spawn(move || {
            let mut out = String::new();
            let mut err = String::new();
            stdout.read_to_string(&mut out).unwrap();
            stderr.read_to_string(&mut err).unwrap();
            let _ = tx.send((out, err));
        });
        let started = std::time::Instant::now();
        while !dir.path().join("reparented-owner").exists() {
            if started.elapsed() >= std::time::Duration::from_secs(3) {
                unsafe { libc::kill(-group, libc::SIGKILL) };
                parent.wait().unwrap();
                reader.join().unwrap();
                panic!("restart parent did not exit within deadline");
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let status = parent.wait().unwrap();
        // Reap the parent before collecting inherited pipes. EOF proves the
        // replacement test process exited too, rather than only becoming ready.
        let output =
            rx.recv_timeout(std::time::Duration::from_secs(3).saturating_sub(started.elapsed()));
        if output.is_err() {
            unsafe { libc::kill(-group, libc::SIGKILL) };
        }
        reader.join().unwrap();
        let (out, err) = output.expect("replacement did not exit within deadline");
        assert!(status.success(), "{out}\n{err}");
        assert!(
            dir.path().join("replacement-ready").exists(),
            "{out}\n{err}"
        );
        assert!(
            dir.path().join("replacement-completed").exists(),
            "{out}\n{err}"
        );
        assert!(!dir.path().join("instance.lock").exists(), "{out}\n{err}");
    }

    #[test]
    fn live_non_parent_owner_is_never_bypassed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("instance.lock");
        fs::write(&path, std::process::id().to_string()).unwrap();
        assert!(acquire_lock_at(path.clone(), std::time::Duration::ZERO).is_err());
        assert_eq!(read_pid_from_lock(&path), Some(std::process::id()));
    }

    #[cfg(unix)]
    #[test]
    fn live_parent_timeout_preserves_lock() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("instance.lock");
        let parent = unsafe { libc::getppid() as u32 };
        fs::write(&path, parent.to_string()).unwrap();
        assert!(acquire_lock_at(path.clone(), std::time::Duration::from_millis(30)).is_err());
        assert_eq!(read_pid_from_lock(&path), Some(parent));
    }

    #[test]
    fn guard_does_not_remove_replacement_owner_lock() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("instance.lock");
        fs::write(&path, "123").unwrap();
        drop(SingleInstanceGuard { path: path.clone() });
        assert_eq!(read_pid_from_lock(&path), Some(123));
    }

    #[cfg(unix)]
    #[test]
    fn test_is_process_alive_for_current_pid() {
        assert!(is_process_alive(std::process::id()));
    }
}
