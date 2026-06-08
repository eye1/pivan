use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub fn acquire_single_instance_lock_if_enabled() -> Option<SingleInstanceGuard> {
    if !single_instance_enabled_for_build(cfg!(debug_assertions)) {
        eprintln!("repohub-gui dev build: single-instance lock disabled");
        return None;
    }

    Some(acquire_single_instance_lock())
}

pub fn acquire_single_instance_lock() -> SingleInstanceGuard {
    let lock_path = single_instance_lock_path();

    loop {
        match fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&lock_path)
        {
            Ok(mut file) => {
                let pid = std::process::id();
                let _ = writeln!(file, "{}", pid);
                return SingleInstanceGuard { path: lock_path };
            }
            Err(_) => match read_pid_from_lock(&lock_path) {
                Some(pid) if is_process_alive(pid) => {
                    eprintln!(
                        "repohub-gui is already running (PID {}). Only one instance allowed.",
                        pid
                    );
                    std::process::exit(1);
                }
                _ => {
                    let _ = fs::remove_file(&lock_path);
                }
            },
        }
    }
}

pub struct SingleInstanceGuard {
    path: PathBuf,
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn single_instance_enabled_for_build(debug_build: bool) -> bool {
    !debug_build
}

fn single_instance_lock_path() -> PathBuf {
    #[cfg(unix)]
    {
        let uid = unsafe { libc::getuid() };
        let suffix = if cfg!(debug_assertions) { "-dev" } else { "" };
        std::path::PathBuf::from(format!("/tmp/repohub-gui{}-{}.lock", suffix, uid))
    }
    #[cfg(not(unix))]
    {
        let suffix = if cfg!(debug_assertions) { "-dev" } else { "" };
        std::env::temp_dir().join(format!("repohub-gui{}.lock", suffix))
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
fn is_process_alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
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
        assert!(!single_instance_enabled_for_build(true));
        assert!(single_instance_enabled_for_build(false));
    }

    #[test]
    fn test_single_instance_guard_drop_removes_lock_file() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join("repohub-gui.lock");
        std::fs::write(&lock_path, "123\n").unwrap();

        {
            let _guard = SingleInstanceGuard {
                path: lock_path.clone(),
            };
            assert!(lock_path.exists());
        }

        assert!(!lock_path.exists());
    }

    #[cfg(unix)]
    #[test]
    fn test_is_process_alive_for_current_pid() {
        assert!(is_process_alive(std::process::id()));
    }
}
