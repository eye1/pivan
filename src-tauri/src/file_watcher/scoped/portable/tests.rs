use super::registration::tolerate_vanished_add;
use super::{retire_result, Native, PathBuf};
use notify::event::{AccessKind, AccessMode, DataChange, ModifyKind};
use notify::{Config, Event, EventKind, RecommendedWatcher, Watcher};
use std::sync::mpsc::channel;
use std::time::Duration;

#[test]
fn directory_access_neither_publishes_nor_triggers_discovery() {
    let (tx, events) = channel();
    let native = Native {
        watcher: RecommendedWatcher::new(|_| {}, Config::default()).unwrap(),
        events,
        directories: Default::default(),
    };
    let directory = std::env::current_dir().unwrap();
    for access in [
        AccessKind::Open(AccessMode::Any),
        AccessKind::Close(AccessMode::Read),
        AccessKind::Close(AccessMode::Write),
    ] {
        tx.send(Ok(
            Event::new(EventKind::Access(access)).add_path(directory.clone())
        ))
        .unwrap();
    }
    let (paths, topology) = native.receive(Duration::from_millis(1)).unwrap();
    assert!(paths.is_empty());
    assert!(!topology);

    let file = directory.join("changed-file");
    tx.send(Ok(Event::new(EventKind::Modify(ModifyKind::Data(
        DataChange::Any,
    )))
    .add_path(file.clone())))
        .unwrap();
    let (paths, _) = native.receive(Duration::from_millis(1)).unwrap();
    assert_eq!(paths, [file].into_iter().collect());
}

#[test]
fn vanished_registration_is_tolerated_only_during_incremental_reconcile() {
    let path = PathBuf::from("removed-worktree-index");
    let vanished = || Err(notify::Error::new(notify::ErrorKind::PathNotFound));
    assert_eq!(tolerate_vanished_add(&path, true, Ok(())), Ok(()));
    assert_eq!(tolerate_vanished_add(&path, true, vanished()), Ok(()));
    let initial = tolerate_vanished_add(&path, false, vanished()).unwrap_err();
    assert!(initial.contains("removed-worktree-index"));
    let error = tolerate_vanished_add(
        &path,
        true,
        Err(notify::Error::generic("unexpected failure")),
    )
    .unwrap_err();
    assert!(error.contains("unexpected failure"));
}

#[test]
fn owned_watch_retirement_accepts_only_already_removed_interest() {
    let path = PathBuf::from("owned-git-metadata");
    assert!(retire_result(&path, Ok(())).is_ok());
    assert!(retire_result(
        &path,
        Err(notify::Error::new(notify::ErrorKind::WatchNotFound))
    )
    .is_ok());
    let error =
        retire_result(&path, Err(notify::Error::generic("unexpected failure"))).unwrap_err();
    assert!(error.contains("owned-git-metadata"));
    assert!(error.contains("unexpected failure"));
}
