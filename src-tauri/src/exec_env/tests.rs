use super::*;
use crate::test_support::{env_guard, HomeGuard};
use std::fs;
use tempfile::tempdir;

struct PathGuard(Option<std::ffi::OsString>);
impl PathGuard {
    fn set(value: &str) -> Self {
        let previous = env::var_os("PATH");
        env::set_var("PATH", value);
        Self(previous)
    }
}
impl Drop for PathGuard {
    fn drop(&mut self) {
        match &self.0 {
            Some(previous) => env::set_var("PATH", previous),
            None => env::remove_var("PATH"),
        }
    }
}

fn touch_exec(path: &Path) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, "#!/bin/sh\nexit 0\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(path).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(path, perms).unwrap();
    }
}

#[test]
fn merge_paths_dedupes_and_preserves_order() {
    let merged = merge_paths(&[
        "/usr/bin:/bin".to_string(),
        "/opt/homebrew/bin:/usr/bin".to_string(),
        String::new(),
        "/opt/homebrew/bin".to_string(),
    ]);
    assert_eq!(merged, "/usr/bin:/bin:/opt/homebrew/bin");
}

#[test]
fn startup_safe_augmented_path_does_not_query_login_shell() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let _path = PathGuard::set("/usr/bin:/bin");
    let shell_dir = tempdir().unwrap();
    let shell_path = shell_dir.path().join("login-shell");
    let marker_path = shell_dir.path().join("queried-marker");
    fs::write(
        &shell_path,
        format!(
            "#!/bin/sh\nprintf touched > \"{}\"\nprintf %s /shell-only/bin\n",
            marker_path.display()
        ),
    )
    .unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(&shell_path).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&shell_path, perms).unwrap();
    }
    env::set_var("SHELL", &shell_path);

    let safe = startup_safe_augmented_path();

    assert!(safe.starts_with("/usr/bin:/bin"));
    assert!(!safe.contains("/shell-only/bin"));
    assert!(
        !marker_path.exists(),
        "startup path must not run login shell"
    );
}

#[test]
fn resolve_prefers_inherited_path() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let _env = env_guard();
    let dir = tempdir().unwrap();
    touch_exec(&dir.path().join("gadget"));
    let _path = PathGuard::set(&format!("{}:/usr/bin:/bin", dir.path().display()));

    match resolve_executable("gadget") {
        ExecResolution::InPath(path) => {
            assert_eq!(path, dir.path().join("gadget").to_string_lossy());
        }
        other @ (ExecResolution::KnownLocation(_) | ExecResolution::NotFound) => {
            panic!("expected InPath, got {other:?}")
        }
    }
}

#[test]
fn resolve_falls_back_to_known_nvm_location() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let _path = PathGuard::set("/usr/bin:/bin");
    touch_exec(&home.path().join(".nvm/versions/node/v20.0.0/bin/widget"));
    touch_exec(&home.path().join(".nvm/versions/node/v22.0.0/bin/widget"));

    match resolve_executable("widget") {
        ExecResolution::KnownLocation(path) => {
            assert_eq!(
                path,
                home.path()
                    .join(".nvm/versions/node/v22.0.0/bin/widget")
                    .to_string_lossy()
            );
        }
        other @ (ExecResolution::InPath(_) | ExecResolution::NotFound) => {
            panic!("expected KnownLocation, got {other:?}")
        }
    }
}

#[test]
fn resolve_reports_not_found_for_unknown_binary() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let _path = PathGuard::set("/usr/bin:/bin");

    assert_eq!(
        resolve_executable("pivan-nonexistent-binary-xyz"),
        ExecResolution::NotFound
    );
}

#[test]
fn resolve_accepts_absolute_path() {
    let _env = env_guard();
    let dir = tempdir().unwrap();
    let exe = dir.path().join("tool");
    touch_exec(&exe);

    assert_eq!(
        resolve_executable(&exe.to_string_lossy()),
        ExecResolution::InPath(exe.to_string_lossy().to_string())
    );
    assert_eq!(
        resolve_executable("/no/such/tool"),
        ExecResolution::NotFound
    );
}
