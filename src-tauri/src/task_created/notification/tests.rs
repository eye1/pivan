use super::*;
use std::sync::mpsc::channel;

#[test]
fn atomic_publication_rename_notifies_but_ack_and_partial_writes_do_not() {
    let root = tempfile::tempdir().unwrap();
    let (send, events) = channel();
    let watch = Notification::start(
        root.path().into(),
        identity(root.path()).unwrap(),
        move |available| {
            send.send(available).unwrap();
        },
    )
    .unwrap();
    fs::write(root.path().join("temporary"), b"partial").unwrap();
    fs::write(root.path().join("acknowledged"), b"1").unwrap();
    assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
    fs::rename(
        root.path().join("temporary"),
        root.path().join("receipt-1.json"),
    )
    .unwrap();
    assert!(events.recv_timeout(Duration::from_secs(2)).unwrap());
    assert!(watch.is_active());
    drop(watch);
    fs::write(root.path().join("receipt-2.json"), b"new").unwrap();
    assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
}

#[test]
fn creator_name_slot_replacements_use_the_existing_notification() {
    let root = tempfile::tempdir().unwrap();
    let (send, events) = channel();
    let watch = Notification::start(
        root.path().into(),
        identity(root.path()).unwrap(),
        move |available| {
            send.send(available).unwrap();
        },
    )
    .unwrap();
    fs::write(
        root.path().join("creator-name-capability.json"),
        b"not a name record",
    )
    .unwrap();
    assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
    let slot = root.path().join(super::super::creator_name::RECORD);
    for value in [b"first", b"later"] {
        crate::atomic_file::replace(&slot, value).unwrap();
        assert!(events.recv_timeout(Duration::from_secs(2)).unwrap());
    }
    assert!(watch.is_active());
}

#[test]
fn settled_idle_watchers_do_no_inventory_io_and_capacity_fails_closed() {
    let roots: Vec<_> = (0..3).map(|_| tempfile::tempdir().unwrap()).collect();
    let watches: Vec<_> = roots
        .iter()
        .map(|root| {
            Notification::start(root.path().into(), identity(root.path()).unwrap(), |_| {}).unwrap()
        })
        .collect();
    let count = || {
        watches
            .iter()
            .map(|watch| watch._inventory_reads.load(Ordering::Relaxed))
            .sum::<usize>()
    };
    let before = count();
    thread::sleep(Duration::from_millis(600));
    assert_eq!(count(), before);
    drop(watches);
    for index in 0..513 {
        fs::write(roots[0].path().join(format!("receipt-{index}.json")), b"{}").unwrap();
    }
    assert!(Notification::start(
        roots[0].path().into(),
        identity(roots[0].path()).unwrap(),
        |_| {}
    )
    .is_err());
}

#[test]
fn portable_access_noise_cannot_displace_the_only_directory_move_hint() {
    use notify::event::{AccessKind, ModifyKind, RenameMode};
    let (receive, inbox) = PortableInbox::channel();
    receive(Ok(notify::Event::new(notify::EventKind::Access(
        AccessKind::Any,
    ))));
    receive(Ok(notify::Event::new(notify::EventKind::Modify(
        ModifyKind::Name(RenameMode::From),
    ))));
    assert!(
        inbox.changed().unwrap(),
        "startup inventory access must not consume the move hint slot"
    );
}

#[test]
fn portable_faults_and_rescans_survive_an_already_full_queue() {
    for fault in [
        Err(notify::Error::generic("fixture watcher error")),
        Ok(notify::Event::new(notify::EventKind::Other).set_flag(notify::event::Flag::Rescan)),
        Ok(
            notify::Event::new(notify::EventKind::Access(notify::event::AccessKind::Any))
                .set_flag(notify::event::Flag::Rescan),
        ),
    ] {
        let (receive, inbox) = PortableInbox::channel();
        receive(Ok(notify::Event::new(notify::EventKind::Any)));
        receive(fault);
        assert!(
            inbox.changed().is_err(),
            "coalescing must retain fault/rescan, not report ordinary availability"
        );
    }
}

#[test]
fn portable_bursts_retain_only_one_pending_wake() {
    let (receive, inbox) = PortableInbox::channel();
    for _ in 0..1000 {
        receive(Ok(notify::Event::new(notify::EventKind::Any)));
    }
    assert!(inbox.changed().unwrap());
    assert!(inbox.events.try_recv().is_err());
}

#[test]
fn directory_replacement_stops_owner_without_observing_replacement() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("origin");
    fs::create_dir(&path).unwrap();
    let (send, events) = channel();
    let watch = Notification::start(path.clone(), identity(&path).unwrap(), move |available| {
        send.send(available).unwrap();
    })
    .unwrap();
    fs::rename(&path, root.path().join("old")).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(!events.recv_timeout(Duration::from_secs(2)).unwrap());
    assert!(!watch.is_active());
    fs::write(
        path.join("receipt-1.json"),
        b"replacement must not be observed",
    )
    .unwrap();
    assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
    drop(watch);
}
