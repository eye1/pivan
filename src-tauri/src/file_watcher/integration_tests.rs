use super::*;
use std::sync::mpsc::{channel, Receiver};
use std::time::Instant;

// Native notification transport is best-effort (not a write acknowledgment).
// Drive the exact fixture path until its real callback is observed, within the
// original deadline. This tests routing/subscription ownership, not delivery of
// one particular write during FSEvents root startup/coalescing. Never synthesize
// an event or retry the negative old-root/stop assertions.
fn write_until_received(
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
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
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
    // Finite observation window asserts absence after actual native delivery.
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
fn replacement_drops_obsolete_subscription_and_failure_leaves_none() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let old = root.join("old");
    let new = root.join("new");
    let state = FileWatcherState::default();
    let (tx, rx) = channel();
    state
        .replace_with(&old, || {
            FileWatcher::start_with_sink(WatchScope::new(old.clone(), None, None), move |n, p| {
                tx.send((n.into(), p)).map_err(|e| e.to_string())
            })
        })
        .unwrap();
    state
        .replace_with(&old, || panic!("same-root watcher must be retained"))
        .unwrap();
    write_until_received(&rx, &old.join("ready.txt"), "file-changed", "ready");
    let (tx2, rx2) = channel();
    state
        .replace_with(&new, || {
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
            .replace_with(&root.join("fail"), || Err("subscription failure".into()))
            .unwrap_err(),
        "subscription failure"
    );
    assert!(state.watcher.lock().unwrap().is_none());
    let (tx3, rx3) = channel();
    state
        .replace_with(&new, || {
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
