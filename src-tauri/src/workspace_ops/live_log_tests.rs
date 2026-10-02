use super::live_logs::read_live_log;
use std::fs;
use std::os::unix::fs::symlink;

#[test]
fn live_log_containment_bounds_and_recreation() {
    let _env = crate::test_support::env_guard();
    let fixture = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(fixture.path());
    let root = fs::canonicalize(fixture.path()).unwrap();
    fs::create_dir(root.join("epics")).unwrap();
    fs::write(root.join("AGENTS.md"), "fixture").unwrap();
    fs::write(root.join("README.md"), "fixture").unwrap();
    fs::create_dir_all(root.join(".agents/skills")).unwrap();
    let _selected = super::RuntimeWorkspaceRootGuard::set(&root);
    fs::create_dir(root.join("tmp")).unwrap();
    let path = root.join("tmp/run.log");
    let read = || read_live_log(root.display().to_string(), path.display().to_string()).unwrap();
    assert_eq!(read().status, "missing");
    fs::write(&path, "").unwrap();
    assert_eq!(read().text, "");
    fs::write(&path, format!("{}END", "a".repeat(3 * 1024 * 1024))).unwrap();
    let tail = read();
    assert!(tail.omitted);
    assert!(tail.text.len() <= 128 * 1024);
    assert!(tail.text.ends_with("END"));
    fs::write(&path, "new\nno final newline").unwrap();
    let short = read();
    assert_eq!(short.text, "new\nno final newline");
    assert!(!short.omitted);
    assert!(short.size < tail.size);
    fs::rename(&path, root.join("tmp/old.log")).unwrap();
    fs::write(&path, "replacement").unwrap();
    assert_ne!(read().version, short.version);
    fs::remove_file(&path).unwrap();
    assert_eq!(read().status, "missing");
    fs::write(&path, "recreated").unwrap();
    assert_eq!(read().text, "recreated");
    let wire = tauri::async_runtime::block_on(crate::transport::read_workspace_log_tail(
        root.display().to_string(),
        path.display().to_string(),
    ))
    .unwrap();
    assert_eq!(wire.text, "recreated");
    fs::write(root.join("secret.log"), "must never read outside tmp").unwrap();
    for p in [
        root.join("secret.log"),
        root.join("tmp/../secret.log"),
        root.join("tmp/a.txt"),
        root.join("tmp-other/a.log"),
    ] {
        assert_eq!(
            read_live_log(root.display().to_string(), p.display().to_string())
                .unwrap()
                .status,
            "rejected"
        );
    }
    assert_eq!(
        read_live_log("/stale".into(), path.display().to_string())
            .unwrap()
            .status,
        "rejected"
    );
    fs::create_dir(root.join("tmp/directory.log")).unwrap();
    assert_eq!(
        read_live_log(
            root.display().to_string(),
            root.join("tmp/directory.log").display().to_string()
        )
        .unwrap()
        .status,
        "rejected"
    );
    symlink(root.join("tmp"), root.join("tmp/alias")).unwrap();
    assert_eq!(
        read_live_log(
            root.display().to_string(),
            root.join("tmp/alias/run.log").display().to_string()
        )
        .unwrap()
        .status,
        "rejected"
    );
    symlink(root.join("secret.log"), root.join("tmp/escape.log")).unwrap();
    assert_eq!(
        read_live_log(
            root.display().to_string(),
            root.join("tmp/escape.log").display().to_string()
        )
        .unwrap()
        .status,
        "rejected"
    );
}

#[test]
fn live_log_utf8_binary_and_fifo_are_bounded() {
    let _env = crate::test_support::env_guard();
    let fixture = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(fixture.path());
    let root = fs::canonicalize(fixture.path()).unwrap();
    fs::create_dir(root.join("epics")).unwrap();
    fs::write(root.join("AGENTS.md"), "fixture").unwrap();
    fs::write(root.join("README.md"), "fixture").unwrap();
    fs::create_dir_all(root.join(".agents/skills")).unwrap();
    let _selected = super::RuntimeWorkspaceRootGuard::set(&root);
    fs::create_dir(root.join("tmp")).unwrap();
    let path = root.join("tmp/run.log");
    fs::write(&path, format!("{}END", "界".repeat(100_000))).unwrap();
    let result = read_live_log(root.display().to_string(), path.display().to_string()).unwrap();
    assert!(!result.text.contains('\u{fffd}'));
    assert!(result.text.ends_with("END"));
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    assert_eq!(
        read_live_log(root.display().to_string(), path.display().to_string())
            .unwrap()
            .status,
        "unavailable"
    );
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    fs::write(&path, [0, 255, 0]).unwrap();
    assert_eq!(
        read_live_log(root.display().to_string(), path.display().to_string())
            .unwrap()
            .status,
        "unavailable"
    );
    fs::remove_file(&path).unwrap();
    let cpath = std::ffi::CString::new(path.to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(cpath.as_ptr(), 0o600) }, 0);
    assert_eq!(
        read_live_log(root.display().to_string(), path.display().to_string())
            .unwrap()
            .status,
        "rejected"
    );
}
