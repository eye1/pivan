use super::*;
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

pub(super) fn write_until_received(
    rx: &Receiver<(String, FileWatchEvent)>,
    path: &Path,
    name: &str,
    contents: &str,
) -> Vec<(String, FileWatchEvent)> {
    let deadline = Instant::now() + Duration::from_secs(8);
    let mut events = Vec::new();
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        assert!(
            !remaining.is_zero(),
            "missing {name} for {}: got {events:?}",
            path.display()
        );
        fs::write(path, contents).unwrap();
        match rx.recv_timeout(remaining.min(Duration::from_millis(200))) {
            Ok(event) => {
                let found = event.0 == name && event.1.path == path.display().to_string();
                events.push(event);
                if found {
                    return events;
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(error) => panic!(
                "missing {name} for {}: {error}; got {events:?}",
                path.display()
            ),
        }
    }
}

#[test]
fn native_subscriptions_deliver_workspace_and_git_but_never_source_churn() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let ws = root.join("workspace");
    let repos = root.join("repositories");
    let trees = root.join("worktrees");
    let checkout = repos.join("repo");
    for path in [
        &ws,
        &trees,
        &checkout.join(".git"),
        &ws.join("repos/legacy"),
        &ws.join(".pivan-state-log"),
    ] {
        fs::create_dir_all(path).unwrap();
    }
    let source = checkout.join("source.txt");
    let artifact = ws.join("checklist.md");
    let git = checkout.join(".git/HEAD");
    fs::write(&source, "before").unwrap();
    fs::write(&artifact, "before").unwrap();
    fs::write(&git, "ref: refs/heads/main\n").unwrap();
    let (tx, rx) = channel();
    let watcher = FileWatcher::start_with_sink(
        WatchScope::new(ws.clone(), Some(repos), Some(trees)),
        move |name, payload| tx.send((name.into(), payload)).map_err(|e| e.to_string()),
    )
    .unwrap();
    fs::write(&source, "source edit").unwrap();
    fs::write(ws.join("repos/legacy/noise.txt"), "ignored").unwrap();
    fs::write(ws.join(".pivan-state-log/noise"), "ignored").unwrap();
    let mut events = write_until_received(&rx, &artifact, "file-changed", "workspace edit");
    events.extend(write_until_received(
        &rx,
        &git,
        "git-metadata-changed",
        "ref: refs/heads/task\n",
    ));
    let deadline = Instant::now() + Duration::from_millis(500);
    while let Ok(event) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        events.push(event);
        assert!(
            Instant::now() < deadline,
            "unexpected sustained fixture events"
        );
    }
    assert!(
        !events
            .iter()
            .any(|(_, p)| p.path == source.display().to_string()
                || p.path.contains("/legacy/")
                || p.path.contains("/.pivan-state-log/")),
        "{events:?}"
    );
    assert_eq!(fs::read_to_string(&source).unwrap(), "source edit");
    assert_eq!(fs::read_to_string(&artifact).unwrap(), "workspace edit");
    assert!(!checkout.join(".git/index").exists());
    drop(watcher);
}

#[test]
fn retained_artifacts_are_not_backup_interests_and_workspace_watching_survives() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let ws = root.join("workspace");
    let artifacts = ws.join("artifacts/E0001/T0001");
    fs::create_dir_all(&artifacts).unwrap();
    let file = artifacts.join("retained.data");
    let checklist = ws.join("checklist.md");
    fs::write(&file, "retained").unwrap();
    fs::write(&checklist, "before").unwrap();
    let (tx, rx) = channel();
    let watcher = FileWatcher::start_with_sink(
        WatchScope::new(ws.clone(), None, None),
        move |name, payload| tx.send((name.into(), payload)).map_err(|e| e.to_string()),
    )
    .unwrap();
    fs::write(artifacts.join("created"), "new retained output").unwrap();
    let events = write_until_received(&rx, &checklist, "file-changed", "workspace edit");
    for (name, payload) in events {
        assert_ne!(name, "artifact-changed");
        assert!(!Path::new(&payload.path).starts_with(ws.join("artifacts")));
    }
    let deadline = Instant::now() + Duration::from_millis(600);
    while let Ok((name, payload)) =
        rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
    {
        assert_ne!(name, "artifact-changed");
        assert!(!Path::new(&payload.path).starts_with(ws.join("artifacts")));
    }
    assert_eq!(fs::read_to_string(&file).unwrap(), "retained");
    drop(watcher);
}

#[test]
fn replacement_drops_obsolete_subscription_and_failure_leaves_none() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let old = root.join("old");
    let new = root.join("new");
    let state = FileWatcherState::default();
    let (tx, rx) = channel();
    state
        .replace_with(&old, |_| {
            FileWatcher::start_with_sink(WatchScope::new(old.clone(), None, None), move |n, p| {
                tx.send((n.into(), p)).map_err(|e| e.to_string())
            })
        })
        .unwrap();
    state
        .replace_with(&old, |_| panic!("same-root watcher must be retained"))
        .unwrap();
    write_until_received(&rx, &old.join("ready.txt"), "file-changed", "ready");
    let (tx2, rx2) = channel();
    state
        .replace_with(&new, |_| {
            FileWatcher::start_with_sink(WatchScope::new(new.clone(), None, None), move |n, p| {
                tx2.send((n.into(), p)).map_err(|e| e.to_string())
            })
        })
        .unwrap();
    while rx.try_recv().is_ok() {}
    fs::write(old.join("after.txt"), "old edit").unwrap();
    let events = write_until_received(&rx2, &new.join("after.txt"), "file-changed", "new edit");
    assert!(events
        .iter()
        .all(|(_, p)| !Path::new(&p.path).starts_with(&old)));
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    assert_eq!(
        state
            .replace_with(&root.join("fail"), |_| Err("subscription failure".into()))
            .unwrap_err(),
        "subscription failure"
    );
    assert!(state.watcher.lock().unwrap().is_none());
    let (tx3, rx3) = channel();
    state
        .replace_with(&new, |_| {
            FileWatcher::start_with_sink(WatchScope::new(new.clone(), None, None), move |n, p| {
                tx3.send((n.to_string(), p)).map_err(|e| e.to_string())
            })
        })
        .unwrap();
    state.stop().unwrap();
    fs::write(new.join("stopped.txt"), "after stop").unwrap();
    assert!(rx3.recv_timeout(Duration::from_millis(300)).is_err());
}

#[test]
fn native_shallow_scratch_topology_is_live_without_descendant_content() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let browsed = root.join("scratch.noindex/task/expanded");
    fs::create_dir_all(browsed.join("target/deep")).unwrap();
    let deep = browsed.join("target/deep/noise");
    fs::write(&deep, "before").unwrap();
    let (tx, rx) = channel::<(String, FileWatchEvent)>();
    let watcher = FileWatcher::start_with_interests(
        WatchScope::new(root.clone(), None, None),
        WatchInterests {
            shallow_workspace_directories: vec![browsed.clone()],
            ..Default::default()
        },
        move |name, payload| {
            tx.send((name.into(), payload))
                .map_err(|error| error.to_string())
        },
    )
    .unwrap();
    let wait = |path: &Path| {
        let deadline = Instant::now() + Duration::from_secs(4);
        loop {
            let (name, event) = rx
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .expect("shallow directory topology");
            assert_ne!(name, "file-watcher-failed", "{event:?}");
            assert!(!event.path.contains("/target/"), "{event:?}");
            if name == "directory-changed" && event.path == path.display().to_string() {
                return event;
            }
        }
    };
    for index in 0..1000 {
        fs::write(browsed.join(format!("entry-{index}")), "fixture").unwrap();
    }
    wait(&browsed);
    for index in 0..1000 {
        fs::remove_file(browsed.join(format!("entry-{index}"))).unwrap();
    }
    wait(&browsed);
    fs::rename(browsed.join("target"), browsed.join("renamed")).unwrap();
    wait(&browsed);
    while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
    fs::write(browsed.join("renamed/deep/noise"), "ignored content").unwrap();
    assert!(rx.recv_timeout(Duration::from_millis(350)).is_err());
    let removed = root.join("scratch.noindex/task/moved");
    fs::rename(&browsed, &removed).unwrap();
    let event = wait(&browsed);
    assert_eq!(event.kind, "deleted");
    fs::create_dir(&browsed).unwrap();
    wait(&browsed);
    #[cfg(unix)]
    {
        fs::remove_dir(&browsed).unwrap();
        let foreign = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(foreign.path(), &browsed).unwrap();
        wait(&browsed);
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
        fs::write(foreign.path().join("foreign.txt"), "never observed").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(350)).is_err());
    }
    drop(watcher);
}

#[test]
fn native_directory_growth_atomic_replacement_and_live_scratch_converge() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir_all(root.join("scratch.noindex/task")).unwrap();
    let live = root.join("scratch.noindex/task/open.md");
    fs::write(&live, "before").unwrap();
    let (tx, rx) = channel();
    let watcher = FileWatcher::start_with_interests(
        WatchScope::new(root.clone(), None, None),
        WatchInterests {
            git_live: false,
            live_workspace_files: vec![live.clone()],
            ..Default::default()
        },
        move |name, payload| {
            tx.send((name.into(), payload))
                .map_err(|error| error.to_string())
        },
    )
    .unwrap();
    let artifact = root.join("epics/E0001/T0001/checklist.md");
    fs::create_dir_all(artifact.parent().unwrap()).unwrap();
    write_until_received(&rx, &artifact, "file-changed", "new task");
    let replacement = root.join("epics/E0001/T0001/replacement.md");
    fs::write(&replacement, "atomic content").unwrap();
    fs::rename(&replacement, &artifact).unwrap();
    write_until_received(&rx, &artifact, "file-changed", "after atomic replacement");
    write_until_received(&rx, &live, "file-changed", "live scratch");
    watcher.scoped.update(WatchInterests::default()).unwrap();
    while rx.try_recv().is_ok() {}
    fs::write(&live, "after scope removal").unwrap();
    let events = write_until_received(
        &rx,
        &artifact,
        "file-changed",
        "workspace survives interest changes",
    );
    assert!(!events
        .iter()
        .any(|(_, payload)| payload.path == live.display().to_string()));
    drop(watcher);
}

#[test]
fn native_git_interest_and_new_removed_worktree_topology_stay_live() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let ws = root.join("workspace");
    let repos = root.join("repositories");
    let trees = root.join("worktrees");
    let repo = repos.join("repo");
    fs::create_dir_all(&repo).unwrap();
    fs::create_dir_all(&ws).unwrap();
    fs::write(repo.join("README.md"), "source").unwrap();
    let git = |args: &[&str]| {
        let output = std::process::Command::new("git")
            .arg("-C")
            .arg(&repo)
            .args([
                "-c",
                "init.templateDir=",
                "-c",
                "user.name=Native fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "-c",
                "core.hooksPath=/dev/null",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    git(&["init", "-b", "main"]);
    git(&["add", "README.md"]);
    git(&["commit", "-m", "fixture"]);
    let (tx, rx) = channel();
    let watcher = FileWatcher::start_with_interests(
        WatchScope::new(ws.clone(), Some(repos), Some(trees.clone())),
        WatchInterests::default(),
        move |name, payload| {
            tx.send((name.into(), payload))
                .map_err(|error| error.to_string())
        },
    )
    .unwrap();
    fs::write(repo.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    assert!(
        rx.recv_timeout(Duration::from_millis(300)).is_err(),
        "Sources-only must not observe external metadata"
    );
    watcher
        .scoped
        .update(WatchInterests {
            git_live: true,
            ..Default::default()
        })
        .unwrap();
    write_until_received(
        &rx,
        &repo.join(".git/HEAD"),
        "git-metadata-changed",
        "ref: refs/heads/main\n",
    );
    fs::create_dir_all(trees.join("repo")).unwrap();
    check_git_interest_worktree_phase(&git, &repo, &trees, &ws, watcher, &rx);
}

#[cfg(test)]
fn check_git_interest_worktree_phase(
    git: &impl Fn(&[&str]),
    repo: &Path,
    trees: &Path,
    workspace: &Path,
    watcher: FileWatcher,
    rx: &std::sync::mpsc::Receiver<(String, FileWatchEvent)>,
) {
    let worktree = trees.join("repo/task");
    git(&["worktree", "add", "-b", "task", worktree.to_str().unwrap()]);
    let head = repo.join(".git/worktrees/task/HEAD");
    write_until_received(rx, &head, "git-metadata-changed", "ref: refs/heads/task\n");
    git(&["worktree", "remove", worktree.to_str().unwrap()]);
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        let event = rx
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .expect("removed worktree metadata event");
        if event.0 == "git-metadata-changed"
            && event.1.path == head.display().to_string()
            && event.1.kind == "deleted"
        {
            break;
        }
    }
    watcher.scoped.update(WatchInterests::default()).unwrap();
    while rx.try_recv().is_ok() {}
    fs::write(repo.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    let deadline = Instant::now() + Duration::from_millis(300);
    loop {
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok((name, payload)) => {
                assert_eq!(
                    name, "directory-changed",
                    "late event after Git release: {payload:?}"
                );
                assert!(
                    [
                        repo.to_path_buf(),
                        repo.parent().unwrap().to_path_buf(),
                        trees.to_path_buf(),
                        trees.join("repo")
                    ]
                    .iter()
                    .any(|path| payload.path == path.display().to_string()),
                    "non-catalog event after Git release: {payload:?}"
                );
                assert_eq!(payload.kind, "modified");
                assert!(
                    Instant::now() < deadline,
                    "sustained catalog events after Git release"
                );
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
            Err(error) => panic!("watcher disconnected after Git release: {error}"),
        }
    }
    write_until_received(
        rx,
        &workspace.join("README.md"),
        "file-changed",
        "still live",
    );
    drop(watcher);
}

#[test]
fn selected_workspace_metadata_remains_live_without_external_git_consumers() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir(root.join(".git")).unwrap();
    fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    let (tx, rx) = channel();
    let watcher = FileWatcher::start_with_interests(
        WatchScope::new(root.clone(), None, None),
        WatchInterests::default(),
        move |name, payload| {
            tx.send((name.into(), payload))
                .map_err(|error| error.to_string())
        },
    )
    .unwrap();
    write_until_received(
        &rx,
        &root.join(".git/HEAD"),
        "git-metadata-changed",
        "ref: refs/heads/task\n",
    );
    drop(watcher);
}

#[test]
fn watcher_lifecycle_serializes_selection_and_interest_admission() {
    let state = std::sync::Arc::new(FileWatcherState::default());
    let (entered_tx, entered_rx) = channel();
    let (release_tx, release_rx) = channel();
    let first_state = state.clone();
    let first = std::thread::spawn(move || {
        first_state.with_lifecycle(|| {
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(())
        })
    });
    entered_rx.recv().unwrap();
    let (second_tx, second_rx) = channel();
    let second = std::thread::spawn(move || {
        state.with_lifecycle(|| {
            second_tx.send(()).unwrap();
            Ok(())
        })
    });
    assert!(second_rx.recv_timeout(Duration::from_millis(100)).is_err());
    release_tx.send(()).unwrap();
    second_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    first.join().unwrap().unwrap();
    second.join().unwrap().unwrap();
}

#[test]
fn native_sink_payload_contract_includes_deletion_and_suppression() {
    use std::cell::RefCell;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir(root.join("folder")).unwrap();
    fs::create_dir(root.join(".git")).unwrap();
    let events = RefCell::new(vec![]);
    let sink = |name: &str, payload: FileWatchEvent| {
        events
            .borrow_mut()
            .push((name.to_string(), serde_json::to_value(payload).unwrap()));
        Ok(())
    };
    let scope = WatchScope::new(root.clone(), None, None);
    for path in [
        "folder",
        "deleted.txt",
        ".git/HEAD",
        ".git/objects/noise",
        "repos/legacy/file",
    ] {
        emit_event_for_path(&root.join(path), &sink, &scope);
    }
    let events = events.into_inner();
    assert_eq!(events.len(), 3);
    for ((name, value), (expected_name, path, kind)) in events.iter().zip([
        ("directory-changed", "folder", "modified"),
        ("file-changed", "deleted.txt", "deleted"),
        ("git-metadata-changed", ".git/HEAD", "deleted"),
    ]) {
        assert_eq!(name, expected_name);
        assert_eq!(
            *value,
            serde_json::json!({"path":root.join(path).display().to_string(), "kind":kind})
        );
    }
}

#[test]
fn terminal_task_folder_events_stay_live_with_fewer_descriptors() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let folder = root.join("epics/E0001-fixture/T0001-done");
    fs::create_dir_all(&folder).unwrap();
    let checklist = folder.join("checklist.md");
    let kanban = folder.join("kanban.json");
    let trace = folder.join("trace.md");
    let plan = folder.join("plan.md");
    fs::write(&checklist, "## Status: ✅ Done\n").unwrap();
    for file in [&kanban, &trace, &plan] {
        fs::write(file, "before").unwrap();
    }
    let (tx, rx) = channel();
    let watcher = FileWatcher::start_with_interests(
        WatchScope::new(root.clone(), None, None),
        WatchInterests::default(),
        move |name, payload| {
            tx.send((name.into(), payload))
                .map_err(|error| error.to_string())
        },
    )
    .unwrap();
    write_until_received(&rx, &kanban, "file-changed", "{\"x\":1}");
    let replacement = folder.join(".plan.tmp");
    fs::write(&replacement, "atomic").unwrap();
    fs::rename(&replacement, &plan).unwrap();
    let deadline = Instant::now() + Duration::from_secs(8);
    while !rx
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map(|(_, payload)| {
            payload.path == folder.display().to_string()
                || payload.path == plan.display().to_string()
        })
        .unwrap()
    {}
    watcher
        .scoped
        .update(WatchInterests {
            live_workspace_files: vec![trace.clone()],
            ..Default::default()
        })
        .unwrap();
    write_until_received(&rx, &trace, "file-changed", "live in-place append");
    watcher.scoped.update(WatchInterests::default()).unwrap();
    write_until_received(
        &rx,
        &checklist,
        "file-changed",
        "## Status: 🟡 In progress\n",
    );
    write_until_received(&rx, &trace, "file-changed", "covered again after reopen");
    drop(watcher);
}
