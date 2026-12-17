use super::*;

#[test]
fn io_and_device_failures_are_distinct_from_disappearance_and_unsafe_paths() {
    assert_eq!(
        io_reason(std::io::Error::from_raw_os_error(libc::EIO)),
        "io-error"
    );
    assert_eq!(
        io_reason(std::io::Error::from_raw_os_error(libc::EACCES)),
        "io-error"
    );
    assert_eq!(
        io_reason(std::io::Error::from_raw_os_error(libc::ENOENT)),
        "root-missing"
    );
    assert_eq!(
        io_reason(std::io::Error::from_raw_os_error(libc::ELOOP)),
        "unsafe-or-unreadable"
    );
    let f = Fixture::new();
    let mut session = Session::default();
    f.cycle(&mut session, 0);
    session.step(ScanCategory::TaskFiles).unwrap();
    session.units[ScanCategory::TaskFiles].frames[0].node.device ^= 1;
    assert_eq!(
        session.guards(ScanCategory::TaskFiles),
        Err("device-changed")
    );
    let result = f.cycle(&mut session, 1000);
    assert_eq!(result.outcome, "failure");
    assert!(result.rows[2].reasons.contains(&"device-changed"));
    assert_eq!(result.rows[0].status, "complete");
}
#[test]
fn vanished_pinned_descendant_releases_only_its_frames_and_siblings_finish() {
    let f = Fixture::new();
    let nested = f.workspace.join("epics/vanished");
    fs::create_dir(&nested).unwrap();
    fs::write(nested.join("old"), b"interval sample").unwrap();
    fs::write(f.workspace.join("epics/survivor"), vec![2; 8192]).unwrap();
    let mut session = Session::default();
    f.cycle(&mut session, 0);
    session.step(ScanCategory::TaskFiles).unwrap();
    let parent = session.units[ScanCategory::TaskFiles].frames.pop().unwrap();
    session
        .visit(ScanCategory::TaskFiles, parent, "vanished".into())
        .unwrap();
    let fd = session.units[ScanCategory::TaskFiles]
        .frames
        .last()
        .unwrap()
        .fd();
    fs::remove_dir_all(&nested).unwrap();
    session.guards(ScanCategory::TaskFiles).unwrap();
    assert_eq!(session.units[ScanCategory::TaskFiles].frames.len(), 1);
    assert!(session.flags.churn_observed);
    assert_eq!(unsafe { libc::fcntl(fd, libc::F_GETFD) }, -1);
    let (done, _) = f.finish(&mut session, 7);
    assert_eq!(done.outcome, "success");
    assert!(done.rows[2].allocated_bytes.unwrap() >= 8192);
}
#[test]
fn vanished_descendant_at_eof_keeps_the_valid_parent_and_replacement_is_not_followed() {
    let f = Fixture::new();
    let nested = f.workspace.join("epics/empty");
    fs::create_dir(&nested).unwrap();
    let mut session = Session::default();
    f.cycle(&mut session, 0);
    session.step(ScanCategory::TaskFiles).unwrap();
    let parent = session.units[ScanCategory::TaskFiles].frames.pop().unwrap();
    session
        .visit(ScanCategory::TaskFiles, parent, "empty".into())
        .unwrap();
    let original = pin(&nested).unwrap();
    fs::remove_dir(&nested).unwrap();
    session.step(ScanCategory::TaskFiles).unwrap();
    assert_eq!(session.units[ScanCategory::TaskFiles].frames.len(), 1);
    assert!(session.flags.churn_observed);
    fs::create_dir(&nested).unwrap();
    let parent = session.units[ScanCategory::TaskFiles].frames.pop().unwrap();
    session
        .visit(ScanCategory::TaskFiles, parent, "empty".into())
        .unwrap();
    fs::rename(&nested, f.workspace.join("old-empty")).unwrap();
    fs::create_dir(&nested).unwrap();
    fs::write(nested.join("replacement"), vec![3; 32768]).unwrap();
    drop(original);
    let unsafe_fd = session.units[ScanCategory::TaskFiles]
        .frames
        .last()
        .unwrap()
        .fd();
    let sampled_before_guard = session.rows[2].allocated_bytes;
    session.guards(ScanCategory::TaskFiles).unwrap();
    assert_eq!(session.rows[2].allocated_bytes, sampled_before_guard);
    assert_eq!(unsafe { libc::fcntl(unsafe_fd, libc::F_GETFD) }, -1);
    assert_eq!(session.units[ScanCategory::TaskFiles].frames.len(), 1);
    assert!(session.rows[2].reasons.contains(&"unsafe-descendant"));
    let failed = f.cycle(&mut session, 1000);
    assert_eq!(failed.outcome, "failure");
    assert_eq!(failed.rows[0].status, "complete");
    assert!(failed.rows[2].reasons.contains(&"unsafe-descendant"));
}
