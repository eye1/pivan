use super::*;
use std::fs;

#[test]
fn log_route_rejects_non_log_paths() {
    assert!(is_log_path("/outside/BUILD.LOG"));
    assert!(!is_log_path("/outside/file.md"));
    assert!(!is_log_path("/outside/file.log.txt"));
}

#[cfg(unix)]
#[test]
fn missing_root_is_distinct_from_a_dangling_root() {
    let temp = tempfile::tempdir().unwrap();
    let missing = temp.path().join("missing");
    assert_eq!(canonical_root_if_present(&missing), Ok(None));
    let dangling = temp.path().join("dangling");
    std::os::unix::fs::symlink(&missing, &dangling).unwrap();
    assert!(canonical_root_if_present(&dangling).is_err());
    assert!(canonical_root_if_present(&dangling.join("nested")).is_err());
}

#[test]
fn bundled_skill_subtree_is_protected_without_excluding_other_assets() {
    let temp = tempfile::tempdir().unwrap();
    let support = temp.path().canonicalize().unwrap();
    let generation = "a".repeat(64);
    let skills = support
        .join("harness-skills")
        .join(&generation)
        .join(".agents/skills");
    fs::create_dir_all(&skills).unwrap();
    let candidate = skills.join("escaped.md");
    assert!(is_bundled_skill_request(&candidate, &support));
    assert!(!is_bundled_skill_request(
        &support
            .join("harness-skills")
            .join(generation)
            .join("package.json"),
        &support
    ));
}

#[test]
fn handoff_checks_current_owner_and_propagates_launch_errors() {
    use std::cell::Cell;
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("file with spaces.md");
    fs::write(&file, "fixture").unwrap();
    let calls = Cell::new(0);
    let path = file.to_str().unwrap();
    assert_eq!(
        handoff(
            path,
            &[],
            || Ok(false),
            |_| {
                calls.set(calls.get() + 1);
                Ok(())
            }
        ),
        Ok(false)
    );
    assert_eq!(calls.get(), 0);
    assert_eq!(
        handoff(
            path,
            &[],
            || Ok(true),
            |p| {
                calls.set(calls.get() + 1);
                assert_eq!(p, file.canonicalize().unwrap());
                Err("launch failed".into())
            }
        ),
        Err("launch failed".into())
    );
    assert_eq!(calls.get(), 1);
    assert_eq!(
        handoff(
            path,
            &[temp.path().canonicalize().unwrap()],
            || Ok(true),
            |_| {
                calls.set(calls.get() + 1);
                Ok(())
            }
        ),
        Ok(false)
    );
    assert_eq!(calls.get(), 1);
}

#[test]
fn outside_regular_files_only_and_no_rooted_symlink_escape() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let root = base.join("workspace");
    fs::create_dir(&root).unwrap();
    let inside = root.join("inside.md");
    let outside = base.join("outside with spaces.md");
    fs::write(&inside, "inside").unwrap();
    fs::write(&outside, "outside").unwrap();
    let roots = vec![root.clone()];
    assert_eq!(
        outside_regular_file(outside.to_str().unwrap(), &roots),
        Some(outside.clone())
    );
    assert_eq!(outside_regular_file(inside.to_str().unwrap(), &roots), None);
    assert_eq!(outside_regular_file(base.to_str().unwrap(), &roots), None);
    assert_eq!(
        outside_regular_file(base.join("missing.md").to_str().unwrap(), &roots),
        None
    );
    assert_eq!(
        outside_regular_file("https://example.test/a.md", &roots),
        None
    );
    assert_eq!(
        outside_regular_file(
            root.join("../outside with spaces.md").to_str().unwrap(),
            &roots
        ),
        None
    );
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, root.join("escape.md")).unwrap();
        assert_eq!(
            outside_regular_file(root.join("escape.md").to_str().unwrap(), &roots),
            None
        );
        std::os::unix::fs::symlink(&inside, base.join("alias.md")).unwrap();
        assert_eq!(
            outside_regular_file(base.join("alias.md").to_str().unwrap(), &roots),
            None
        );
        std::os::unix::fs::symlink(base.join("missing"), base.join("dangling.md")).unwrap();
        assert_eq!(
            outside_regular_file(base.join("dangling.md").to_str().unwrap(), &roots),
            None
        );
        use std::os::unix::ffi::OsStrExt;
        let fifo = base.join("pipe.log");
        let fifo_name = std::ffi::CString::new(fifo.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo_name.as_ptr(), 0o600) }, 0);
        assert_eq!(outside_regular_file(fifo.to_str().unwrap(), &roots), None);
    }
}
