use super::*;

#[test]
fn portable_shallow_child_topology_uses_only_admitted_parent_facts() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let directory = root.join("scratch.noindex/expanded");
    fs::create_dir_all(&directory).unwrap();
    let mut plan = Plan::new();
    plan.insert(directory.clone(), node(&directory).unwrap().unwrap());
    let child = directory.join("missing-or-alias-child");
    let mut paths = BTreeSet::from([child.clone()]);
    add_shallow_topology_hints(&mut paths, &plan, &root.join("scratch.noindex"), false);
    assert_eq!(paths, BTreeSet::from([child.clone()]));
    add_shallow_topology_hints(&mut paths, &plan, &root.join("scratch.noindex"), true);
    assert!(paths.contains(&directory));
    assert_eq!(plan.len(), 1, "hints do not register children");
    let mut foreign = BTreeSet::from([root.join("foreign/child")]);
    add_shallow_topology_hints(&mut foreign, &plan, &root.join("scratch.noindex"), true);
    assert_eq!(foreign.len(), 1);
    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), &child).unwrap();
        let mut aliases = BTreeSet::from([child.clone()]);
        add_shallow_topology_hints(&mut aliases, &plan, &root.join("scratch.noindex"), true);
        assert!(aliases.contains(&directory));
        assert!(!plan.contains_key(&child));
    }
}

#[test]
fn shallow_scratch_plan_is_bounded_shared_and_no_follow() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let browsed = root.join("scratch.noindex/task/expanded");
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
            .filter(|path| path.starts_with(root.join("scratch.noindex")))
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
        std::os::unix::fs::symlink(&foreign, root.join("scratch.noindex/alias")).unwrap();
        let aliased =
            collect_plan(&scope, &roots, &[root.join("scratch.noindex/alias/child")]).unwrap();
        assert!(!aliased
            .keys()
            .any(|path| path.starts_with(root.join("scratch.noindex/alias"))));
        assert!(!aliased.keys().any(|path| path.starts_with(&foreign)));
    }
    fs::rename(&browsed, root.join("scratch.noindex/task/removed")).unwrap();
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
        "scratch.noindex/build",
        "target/debug",
        ".git/objects/pack",
        ".git/refs/heads",
        "repos/legacy",
        "artifacts/build/target/tmp",
        ".tools/charts-python/bin",
        ".pivan/artifact-backup",
    ] {
        fs::create_dir_all(root.join(dir)).unwrap();
    }
    for file in [
        "README.md",
        "epics/E0001/T0001/checklist.md",
        "scratch.noindex/build/noise",
        "artifacts/build/target/tmp/retained.data",
        ".tools/charts-python/bin/python",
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
        "scratch.noindex",
        "target",
        "repos",
        ".git/objects",
        "artifacts",
        ".tools",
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
        "scratch.noindex/task",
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
    for excluded in ["scratch.noindex", "target", ".git/objects", "artifacts"] {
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
    use descriptor_capacity::{test_support::representative_path_count, SPAWN_DESCRIPTOR_BOUNDARY};
    use std::os::fd::AsRawFd;
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let paths = representative_path_count();
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    for index in 0..paths - 1 {
        fs::write(root.join(format!("artifact-{index}")), "required").unwrap();
    }
    let scope = WatchScope::new(root.clone(), None, None);
    let plan = collect_plan(&scope, &[WatchRoot::recursive(root, false)], &[]).unwrap();
    assert_eq!(plan.len(), paths);
    let mut native = Native::new().unwrap();
    native.reconcile(&Plan::new(), &plan).unwrap();
    assert_eq!(native.registered_paths(), plan.keys().cloned().collect());
    for fd in native.registered_descriptors() {
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFD) };
        assert!(flags >= 0 && flags & libc::FD_CLOEXEC != 0, "vnode fd {fd}");
    }
    let mut command = Command::new("/usr/bin/true");
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command.process_group(0);
    let mut child = command
        .spawn()
        .expect("vnode scope must not consume Darwin child stdio range");
    for fd in [
        child.stdin.as_ref().unwrap().as_raw_fd(),
        child.stdout.as_ref().unwrap().as_raw_fd(),
        child.stderr.as_ref().unwrap().as_raw_fd(),
    ] {
        assert!(fd < SPAWN_DESCRIPTOR_BOUNDARY, "child stdio fd {fd}");
    }
    drop(child.stdin.take());
    assert!(child.wait().unwrap().success());
    drop(native);
}

#[test]
fn live_scratch_files_never_expand_scratch_or_follow_aliases() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir_all(root.join("scratch.noindex/task")).unwrap();
    fs::write(root.join("scratch.noindex/task/open.txt"), "live").unwrap();
    fs::write(root.join("scratch.noindex/task/unrelated.txt"), "noise").unwrap();
    let scope = WatchScope::new(root.clone(), None, None);
    let plan = collect_plan(
        &scope,
        &[WatchRoot::recursive(root.clone(), false)],
        &[root.join("scratch.noindex/task/open.txt")],
    )
    .unwrap();
    assert!(plan.contains_key(&root.join("scratch.noindex/task/open.txt")));
    assert!(!plan.contains_key(&root.join("scratch.noindex/task/unrelated.txt")));
}

fn task_folder(root: &Path, name: &str, status: &str) -> PathBuf {
    let folder = root.join("epics/E0001-fixture").join(name);
    fs::create_dir_all(folder.join("evidence")).unwrap();
    fs::write(
        folder.join("checklist.md"),
        format!("# Task\n\n## Status: {status}\n"),
    )
    .unwrap();
    for file in [
        "kanban.json",
        ".lock",
        "trace.md",
        "plan.md",
        "evidence/log.txt",
    ] {
        fs::write(folder.join(file), "fixture").unwrap();
    }
    folder
}

#[test]
fn terminal_task_folders_register_only_status_files_and_live_interests() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let done = task_folder(&root, "T0001-done", "✅ Done");
    let cancelled = task_folder(&root, "T0002-cancelled", "❌ Cancelled");
    let active = task_folder(&root, "T0003-active", "🟡 In progress");
    let scope = WatchScope::new(root.clone(), None, None);
    let roots = [WatchRoot::recursive(root.clone(), false)];
    let plan = collect_plan(&scope, &roots, &[]).unwrap();
    for folder in [&done, &cancelled] {
        let registered: BTreeSet<_> = plan
            .keys()
            .filter(|path| path.starts_with(folder))
            .map(|path| path.strip_prefix(folder).unwrap().to_path_buf())
            .collect();
        assert_eq!(
            registered,
            ["", "checklist.md", "kanban.json", ".lock"]
                .into_iter()
                .map(PathBuf::from)
                .collect::<BTreeSet<_>>(),
            "{}",
            folder.display()
        );
    }
    for file in ["trace.md", "plan.md", "evidence", "evidence/log.txt"] {
        assert!(plan.contains_key(&active.join(file)), "{file}");
    }
    let live = done.join("trace.md");
    let with_live = collect_plan(&scope, &roots, std::slice::from_ref(&live)).unwrap();
    assert!(with_live.contains_key(&live));
    assert!(!with_live.contains_key(&done.join("plan.md")));
    assert_eq!(with_live.len(), plan.len() + 1);
}

#[test]
fn non_ascii_epic_is_not_recognized_for_checklist_replanning() {
    let root = PathBuf::from("workspace");
    let scope = WatchScope::new(root.clone(), None, None);
    let checklist = root.join("epics/E000é-x/T0001-a/checklist.md");
    assert_eq!(checklist_task_folder(&scope, &checklist), None);
}

#[test]
fn unreadable_or_aliased_checklists_keep_full_task_coverage() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let missing = task_folder(&root, "T0004-missing", "✅ Done");
    fs::remove_file(missing.join("checklist.md")).unwrap();
    let not_task = root.join("epics/E0001-fixture/content");
    fs::create_dir_all(&not_task).unwrap();
    fs::write(not_task.join("checklist.md"), "## Status: ✅ Done\n").unwrap();
    fs::write(not_task.join("notes.md"), "notes").unwrap();
    let scope = WatchScope::new(root.clone(), None, None);
    let plan = collect_plan(&scope, &[WatchRoot::recursive(root.clone(), false)], &[]).unwrap();
    assert!(plan.contains_key(&missing.join("trace.md")));
    assert!(plan.contains_key(&not_task.join("notes.md")));
    #[cfg(unix)]
    {
        let aliased = task_folder(&root, "T0005-aliased", "🟡 In progress");
        let target = root.join("done-checklist.md");
        fs::write(&target, "## Status: ✅ Done\n").unwrap();
        fs::remove_file(aliased.join("checklist.md")).unwrap();
        std::os::unix::fs::symlink(&target, aliased.join("checklist.md")).unwrap();
        let plan = collect_plan(&scope, &[WatchRoot::recursive(root.clone(), false)], &[]).unwrap();
        assert!(plan.contains_key(&aliased.join("trace.md")));
    }
}

#[test]
fn non_ascii_epic_folder_does_not_panic_is_task_folder() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let scope = WatchScope::new(root.clone(), None, None);
    for bad_epic in [
        "epics/E123é-x/T0001-task",
        "epics/E0001éx/T0001-task",
        "epics/É0001-x/T0001-task",
        "epics/E0001-valid/not-a-task",
    ] {
        let path = root.join(bad_epic);
        assert!(!is_task_folder(&scope, &path), "{bad_epic}");
    }
    let valid = root.join("epics/E0001-valid/T0001-task");
    assert!(is_task_folder(&scope, &valid), "expected valid path to be recognised");
    let non_ascii_slug = root.join("epics/E0001-émoji/T0001-task");
    assert!(is_task_folder(&scope, &non_ascii_slug), "non-ASCII slug must be accepted");
    assert!(!is_task_folder(&scope, &root.join("epics/E0001-valid")));
    assert!(!is_task_folder(&scope, &root.join("epics/E0001-valid/T0001-task/child")));
}

#[test]
fn checklist_status_flip_replans_only_that_folder() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let folder = task_folder(&root, "T0006-closing", "🟡 In progress");
    let other = task_folder(&root, "T0007-other", "🟡 In progress");
    let scope = WatchScope::new(root.clone(), None, None);
    let mut plan = collect_plan(&scope, &[WatchRoot::recursive(root.clone(), false)], &[]).unwrap();
    assert!(plan.contains_key(&folder.join("trace.md")));
    assert_eq!(
        checklist_task_folder(&scope, &folder.join("checklist.md")),
        Some(folder.clone())
    );
    assert_eq!(
        checklist_task_folder(&scope, &folder.join("trace.md")),
        None
    );
    fs::write(folder.join("checklist.md"), "## Status: ✅ Done\n").unwrap();
    replan_task_folders(&mut plan, &scope, &BTreeSet::from([folder.clone()])).unwrap();
    assert!(!plan.contains_key(&folder.join("trace.md")));
    assert!(plan.contains_key(&folder.join("kanban.json")));
    assert!(plan.contains_key(&other.join("trace.md")));
    fs::write(folder.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
    replan_task_folders(&mut plan, &scope, &BTreeSet::from([folder.clone()])).unwrap();
    assert!(plan.contains_key(&folder.join("evidence/log.txt")));
}
