use super::*;

#[test]
fn portable_shallow_child_topology_uses_only_admitted_parent_facts() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let directory = root.join("tmp/expanded");
    fs::create_dir_all(&directory).unwrap();
    let mut plan = Plan::new();
    plan.insert(directory.clone(), node(&directory).unwrap().unwrap());
    let child = directory.join("missing-or-alias-child");
    let mut paths = BTreeSet::from([child.clone()]);
    add_shallow_topology_hints(&mut paths, &plan, &root.join("tmp"), false);
    assert_eq!(paths, BTreeSet::from([child.clone()]));
    add_shallow_topology_hints(&mut paths, &plan, &root.join("tmp"), true);
    assert!(paths.contains(&directory));
    assert_eq!(plan.len(), 1, "hints do not register children");
    let mut foreign = BTreeSet::from([root.join("foreign/child")]);
    add_shallow_topology_hints(&mut foreign, &plan, &root.join("tmp"), true);
    assert_eq!(foreign.len(), 1);
    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), &child).unwrap();
        let mut aliases = BTreeSet::from([child.clone()]);
        add_shallow_topology_hints(&mut aliases, &plan, &root.join("tmp"), true);
        assert!(aliases.contains(&directory));
        assert!(!plan.contains_key(&child));
    }
}

#[test]
fn shallow_scratch_plan_is_bounded_shared_and_no_follow() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let browsed = root.join("tmp/task/expanded");
    fs::create_dir_all(browsed.join("target/deep")).unwrap();
    for index in 0..1000 {
        fs::write(browsed.join(format!("entry-{index}")), "fixture").unwrap();
    }
    let open = browsed.join("open.md");
    fs::write(&open, "open").unwrap();
    let scope = WatchScope::new(root.clone(), None, None);
    let interests = WatchInterests {
        shallow_workspace_directories: vec![browsed.clone()],
        ..Default::default()
    };
    let roots = [WatchRoot::recursive(root.clone(), false)];
    let plan = collect_plan(&scope, &roots, &interests.paths()).unwrap();
    assert_eq!(
        plan.keys()
            .filter(|path| path.starts_with(root.join("tmp")))
            .count(),
        3
    );
    assert!(!plan.contains_key(&open));
    assert!(!plan.contains_key(&browsed.join("target")));
    let shared = WatchInterests {
        live_workspace_files: vec![open.clone()],
        ..interests
    };
    let plan = collect_plan(&scope, &roots, &shared.paths()).unwrap();
    assert!(plan.contains_key(&open));
    let live_only = collect_plan(&scope, &roots, &shared.live_workspace_files).unwrap();
    assert!(live_only.contains_key(&open));
    assert!(live_only.contains_key(&browsed));
    #[cfg(unix)]
    let foreign_temp = tempfile::tempdir().unwrap();
    #[cfg(unix)]
    let foreign = foreign_temp.path().canonicalize().unwrap();
    #[cfg(unix)]
    {
        fs::create_dir_all(foreign.join("child")).unwrap();
        std::os::unix::fs::symlink(&foreign, root.join("tmp/alias")).unwrap();
        let aliased = collect_plan(&scope, &roots, &[root.join("tmp/alias/child")]).unwrap();
        assert!(!aliased
            .keys()
            .any(|path| path.starts_with(root.join("tmp/alias"))));
        assert!(!aliased.keys().any(|path| path.starts_with(&foreign)));
    }
    fs::rename(&browsed, root.join("tmp/task/removed")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&foreign, &browsed).unwrap();
    let replaced = collect_plan(&scope, &roots, &shared.paths()).unwrap();
    assert!(!replaced.contains_key(&browsed));
    assert!(!replaced.contains_key(&open));
}
#[test]
fn native_plan_excludes_descendants_not_just_events() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    for dir in [
        "epics/E0001/T0001",
        "tmp/build",
        "target/debug",
        ".git/objects/pack",
        ".git/refs/heads",
        "repos/legacy",
        "artifacts/build/target/tmp",
        ".pivan/artifact-backup",
    ] {
        fs::create_dir_all(root.join(dir)).unwrap();
    }
    for file in [
        "README.md",
        "epics/E0001/T0001/checklist.md",
        "tmp/build/noise",
        "artifacts/build/target/tmp/retained.data",
        ".pivan/artifact-backup/rclone.conf",
        ".pivan/ordinary.json",
        "target/debug/noise",
        ".git/objects/pack/noise",
        ".git/refs/heads/main",
        ".git/HEAD",
    ] {
        fs::write(root.join(file), "before").unwrap();
    }
    let scope = WatchScope::new(root.clone(), None, None);
    let plan = collect_plan(
        &scope,
        &[
            WatchRoot::recursive(root.clone(), false),
            WatchRoot::recursive(root.join(".git"), false),
        ],
        &[],
    )
    .unwrap();
    assert!(plan.contains_key(&root.join("epics/E0001/T0001/checklist.md")));
    assert!(plan.contains_key(&root.join(".pivan/ordinary.json")));
    assert!(plan.contains_key(&root.join(".git/HEAD")));
    assert!(plan.contains_key(&root.join(".git/refs/heads/main")));
    for path in [
        "tmp",
        "target",
        "repos",
        ".git/objects",
        "artifacts",
        ".pivan/artifact-backup",
    ] {
        assert!(
            !plan.keys().any(|key| key.starts_with(root.join(path))),
            "{path}"
        );
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(root.join(".git"), root.join("alias")).unwrap();
        let plan = collect_plan(
            &scope,
            &[WatchRoot::recursive(root.clone(), false)],
            &[root.join("alias/HEAD")],
        )
        .unwrap();
        assert!(!plan.keys().any(|key| key.starts_with(root.join("alias"))));
    }
}
#[cfg(target_os = "macos")]
#[test]
fn actual_vnode_registration_excludes_churn_and_reports_partial_failure() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    for dir in [
        "tmp/task",
        "target/debug",
        ".git/objects/pack",
        ".git/refs/heads",
        "source-build",
        "artifacts/build/target/tmp",
    ] {
        fs::create_dir_all(root.join(dir)).unwrap();
    }
    fs::write(root.join("README.md"), "required").unwrap();
    fs::write(root.join(".git/HEAD"), "ref: refs/heads/main").unwrap();
    let scope = WatchScope::new(root.clone(), None, None);
    let roots = [
        WatchRoot::recursive(root.clone(), false),
        WatchRoot::recursive(root.join(".git"), false),
    ];
    let plan = collect_plan(&scope, &roots, &[]).unwrap();
    let mut native = Native::new().unwrap();
    native.reconcile(&Plan::new(), &plan).unwrap();
    assert_eq!(native.registered_paths(), plan.keys().cloned().collect());
    for excluded in ["tmp", "target", ".git/objects", "artifacts"] {
        assert!(!native
            .registered_paths()
            .iter()
            .any(|path| path.starts_with(root.join(excluded))));
        for i in 0..100 {
            fs::write(root.join(excluded).join(format!("noise-{i}")), "generated").unwrap();
        }
    }
    let (events, _) = native.receive(Duration::from_millis(250)).unwrap();
    assert!(
        events.is_empty(),
        "Native (not routed) ignored-descendant events: {events:?}"
    );
    fs::write(root.join(".git/HEAD"), "ref: refs/heads/task").unwrap();
    let (events, _) = native.receive(Duration::from_millis(250)).unwrap();
    assert!(events.contains(&root.join(".git/HEAD")));
    // Plan an existing path, remove it before native setup: error preserves
    // exact path and partial registration is never represented as success.
    let failure = collect_plan(&scope, &roots, &[]).unwrap();
    fs::remove_file(root.join("README.md")).unwrap();
    let mut partial = Native::new().unwrap();
    assert!(partial
        .reconcile(&Plan::new(), &failure)
        .unwrap_err()
        .contains("README.md"));
    drop(partial);
}

#[cfg(target_os = "macos")]
#[test]
fn representative_vnode_scope_preserves_child_stdio_spawn() {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    for index in 0..11_000 {
        fs::write(root.join(format!("artifact-{index}")), "required").unwrap();
    }
    let scope = WatchScope::new(root.clone(), None, None);
    let plan = collect_plan(&scope, &[WatchRoot::recursive(root, false)], &[]).unwrap();
    let mut native = Native::new().unwrap();
    native.reconcile(&Plan::new(), &plan).unwrap();
    assert_eq!(native.registered_paths().len(), 11_001);
    let mut command = Command::new("/usr/bin/true");
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command.process_group(0);
    let mut child = command
        .spawn()
        .expect("vnode scope must not consume Darwin child stdio range");
    drop(child.stdin.take());
    assert!(child.wait().unwrap().success());
    drop(native);
}

#[test]
fn live_scratch_files_never_expand_scratch_or_follow_aliases() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir_all(root.join("tmp/task")).unwrap();
    fs::write(root.join("tmp/task/open.txt"), "live").unwrap();
    fs::write(root.join("tmp/task/unrelated.txt"), "noise").unwrap();
    let scope = WatchScope::new(root.clone(), None, None);
    let plan = collect_plan(
        &scope,
        &[WatchRoot::recursive(root.clone(), false)],
        &[root.join("tmp/task/open.txt")],
    )
    .unwrap();
    assert!(plan.contains_key(&root.join("tmp/task/open.txt")));
    assert!(!plan.contains_key(&root.join("tmp/task/unrelated.txt")));
}
