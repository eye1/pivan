use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub fn acquire_single_instance_lock_if_enabled() -> Option<SingleInstanceGuard> {
    // A replacement must not initialize AppKit/WebKit while its launching app
    // is still exiting. This ordering also applies to dev/smoke without locks.
    if let Ok(parent) = std::env::var("PIVAN_MEMORY_RECLAIM_PARENT_PID") {
        std::env::remove_var("PIVAN_MEMORY_RECLAIM_PARENT_PID");
        if let Err(error) = wait_for_reclaim_parent(&parent, std::time::Duration::from_secs(5)) {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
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

fn wait_for_reclaim_parent(parent: &str, timeout: std::time::Duration) -> Result<(), String> {
    let pid = parent
        .parse::<u32>()
        .ok()
        .filter(|pid| *pid > 1 && *pid <= i32::MAX as u32)
        .ok_or_else(|| "Invalid memory-reclaim parent identity".to_string())?;
    let started = std::time::Instant::now();
    while is_parent_process(pid) {
        if started.elapsed() >= timeout {
            return Err("Memory-reclaim parent did not exit; replacement startup cancelled".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    Ok(())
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
                        if is_parent_process(pid) && started.elapsed() < parent_exit_timeout {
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
fn is_parent_process(pid: u32) -> bool {
    pid > 1 && pid == unsafe { libc::getppid() as u32 }
}

#[cfg(not(unix))]
fn is_parent_process(_pid: u32) -> bool {
    false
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
        fs::write(root.join("child-started"), "ready").unwrap();
        let _guard = acquire_lock_at(
            root.join("instance.lock"),
            std::time::Duration::from_secs(2),
        )
        .unwrap();
        fs::write(
            root.join("replacement-ready"),
            std::process::id().to_string(),
        )
        .unwrap();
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
        std::thread::sleep(std::time::Duration::from_millis(150));
        assert!(!root.join("replacement-ready").exists());
        // Match Tauri's process exit: stack guards are not dropped.
        std::process::exit(0);
    }

    #[cfg(unix)]
    #[test]
    fn replacement_waits_for_live_parent_then_acquires_stale_lock() {
        let dir = tempfile::tempdir().unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "single_instance::tests::restart_parent_fixture",
                "--nocapture",
            ])
            .env("T0928_PARENT_FIXTURE", dir.path())
            .status()
            .unwrap();
        assert!(status.success());
        let started = std::time::Instant::now();
        while !dir.path().join("replacement-ready").exists() {
            assert!(
                started.elapsed() < std::time::Duration::from_secs(3),
                "replacement did not become ready"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }

    #[test]
    fn reclaim_parent_identity_is_validated() {
        for value in ["", "0", "1", "-1", "4294967295", "not-a-pid"] {
            assert!(wait_for_reclaim_parent(value, std::time::Duration::ZERO).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn reclaim_parent_timeout_fails_before_app_startup() {
        let parent = unsafe { libc::getppid() }.to_string();
        assert!(wait_for_reclaim_parent(&parent, std::time::Duration::ZERO).is_err());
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
