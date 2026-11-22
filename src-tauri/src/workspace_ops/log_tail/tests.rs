use super::*;
#[test]
fn log_tail_production_roots_bind_workspace_catalog_and_registered_worktrees() {
    use crate::test_support::{env_guard, EnvVarGuard, HomeGuard};
    use crate::workspace_ops::RuntimeWorkspaceRootGuard;
    let _environment = env_guard();
    let fixture = tempfile::tempdir().unwrap();
    let _home = HomeGuard::set(fixture.path());
    let workspace = fixture.path().join("workspace");
    let catalog = fixture.path().join("catalog");
    let trees = fixture.path().join("trees");
    fs::create_dir_all(workspace.join("epics")).unwrap();
    fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
    fs::write(workspace.join("AGENTS.md"), "fixture instructions").unwrap();
    fs::write(workspace.join("README.md"), "fixture workspace").unwrap();
    fs::create_dir_all(&catalog).unwrap();
    fs::create_dir_all(&trees).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let _runtime = RuntimeWorkspaceRootGuard::set(&workspace);
    let _catalog = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", &catalog);
    let _trees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", &trees);
    let checkout = catalog.join("fixture");
    let tree = trees.join("registered");
    let git = |cwd: &Path, args: &[&str]| {
        let result = std::process::Command::new("git")
            .current_dir(cwd)
            .args(args)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    };
    git(&catalog, &["init", checkout.to_str().unwrap()]);
    git(
        &checkout,
        &[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "--allow-empty",
            "-m",
            "fixture",
        ],
    );
    git(
        &checkout,
        &["worktree", "add", "--detach", tree.to_str().unwrap()],
    );
    let roots = authorized_roots(&workspace).unwrap();
    assert!(roots.contains(&checkout.canonicalize().unwrap()));
    assert!(roots.contains(&tree.canonicalize().unwrap()));
    assert!(!roots.contains(&catalog.canonicalize().unwrap()));
    assert!(!roots.contains(&trees.canonicalize().unwrap()));
    let request = |path: &Path| LogTailRequest {
        workspace: workspace.to_string_lossy().into_owned(),
        path: path.to_string_lossy().into_owned(),
    };
    for root in [&workspace, &checkout, &tree] {
        let path = root.join("text");
        fs::write(&path, "authorized").unwrap();
        assert_eq!(read(request(&path)).unwrap().text, "authorized");
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&tree, workspace.join("source-alias")).unwrap();
        assert_eq!(
            read(request(&workspace.join("source-alias/text")))
                .unwrap()
                .path,
            tree.canonicalize().unwrap().join("text").to_string_lossy()
        );
    }
    assert_eq!(
        read(request(Path::new("/usr/bin/true"))).unwrap().state,
        "rejected"
    );
    let foreign = LogTailRequest {
        workspace: "/foreign".into(),
        path: workspace.join("text").to_string_lossy().into_owned(),
    };
    assert_eq!(read(foreign).unwrap().state, "rejected");
    let _malformed_temp = EnvVarGuard::set("TMPDIR", fixture.path());
    assert!(
        !authorized_roots(&workspace)
            .unwrap()
            .contains(&fixture.path().canonicalize().unwrap()),
        "An environment variable cannot authorize a broad home/temp parent"
    );
}
#[test]
fn log_tail_bounds_text_and_tracks_replacement() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let path = root.join("odd-extension");
    fs::write(&path, format!("{}日本語", "a".repeat(100_000))).unwrap();
    let snapshot = read_with_roots(path.to_str().unwrap(), std::slice::from_ref(&root));
    assert_eq!(snapshot.state, "ready");
    assert!(snapshot.text.len() <= MAX_LOG_TAIL_BYTES as usize);
    assert!(snapshot.omitted_prefix);
    assert!(snapshot.text.ends_with("日本語"));
    fs::remove_file(&path).unwrap();
    assert_eq!(
        read_with_roots(path.to_str().unwrap(), std::slice::from_ref(&root)).state,
        "missing"
    );
    fs::write(&path, "short\r\nlast").unwrap();
    let replaced = read_with_roots(path.to_str().unwrap(), &[root]);
    assert_eq!(replaced.text, "short\r\nlast");
    assert_eq!(replaced.start, 0);
    fs::write(&path, format!("\0{}", "a".repeat(100_000))).unwrap();
    assert_eq!(
        read_with_roots(
            path.to_str().unwrap(),
            &[path.parent().unwrap().to_path_buf()]
        )
        .state,
        "nontext",
        "An obvious binary header is not hidden by a text-looking tail"
    );
}
#[cfg(unix)]
#[test]
fn log_tail_rejects_escape_special_binary_and_symlink_swaps() {
    use std::os::unix::fs::symlink;
    let temp = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let secret = outside.path().join("outside");
    fs::write(&secret, "secret").unwrap();
    symlink(&secret, root.join("escape")).unwrap();
    assert_eq!(
        read_with_roots(
            root.join("escape").to_str().unwrap(),
            std::slice::from_ref(&root)
        )
        .state,
        "rejected"
    );
    symlink(&root, root.join("safe")).unwrap();
    fs::write(root.join("text"), "okay").unwrap();
    assert_eq!(
        read_with_roots(
            root.join("safe/text").to_str().unwrap(),
            std::slice::from_ref(&root)
        )
        .text,
        "okay"
    );
    fs::write(root.join("binary"), b"a\0b").unwrap();
    assert_eq!(
        read_with_roots(
            root.join("binary").to_str().unwrap(),
            std::slice::from_ref(&root)
        )
        .state,
        "nontext"
    );
    assert_eq!(
        read_with_roots(
            root.join("safe").to_str().unwrap(),
            std::slice::from_ref(&root)
        )
        .state,
        "rejected"
    );
    let fifo = root.join("fifo");
    let name = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    assert_eq!(
        read_with_roots(fifo.to_str().unwrap(), std::slice::from_ref(&root)).state,
        "unavailable"
    );
    // Production descriptor walk refuses a final or intermediate swapped alias.
    assert!(open_regular(&root.join("safe/text")).is_err());
    assert!(open_regular(&root.join("escape")).is_err());
    assert_eq!(
        read_with_roots(root.join("../outside").to_str().unwrap(), &[root]).state,
        "rejected"
    );
}
