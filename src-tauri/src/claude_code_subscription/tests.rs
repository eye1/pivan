use super::*;
use std::os::unix::fs::PermissionsExt;
#[test]
fn storage_default_restart_unknown_fields_stale_save_and_malformed() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("choice.json");
    assert!(!read(&path).unwrap().enabled);
    assert!(!path.exists());
    fs::write(
        &path,
        r#"{"enabled":false,"revision":0,"other":{"keep":true}}"#,
    )
    .unwrap();
    let saved = save_at(&path, true, 0).unwrap();
    assert!(saved.enabled && read(&path).unwrap().enabled);
    assert_eq!(saved.unrelated["other"]["keep"], true);
    assert!(save_at(&path, false, 0).is_err());
    assert!(!save_at(&path, false, 1).unwrap().enabled);
    fs::write(&path, "broken").unwrap();
    assert!(save_at(&path, false, 2).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "broken");
    fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(directory.path().join("absent"), &path).unwrap();
    assert!(read(&path).is_err());
}
#[test]
fn presence_executable_override_spaces_permissions_and_absence() {
    let directory = tempfile::tempdir().unwrap();
    let binary = directory.path().join("Claude with spaces");
    fs::write(&binary, "not executed").unwrap();
    fs::set_permissions(&binary, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(
        presence_in(binary.to_str().unwrap(), "").0,
        Presence::Unknown
    );
    fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(
        presence_in(binary.to_str().unwrap(), "").0,
        Presence::Present
    );
    assert_eq!(
        presence_in("Claude with spaces", directory.path().to_str().unwrap()).0,
        Presence::Present
    );
    assert_eq!(
        presence_in("missing", directory.path().to_str().unwrap()).0,
        Presence::Missing
    );
    assert_eq!(
        presence_in("/missing/override", directory.path().to_str().unwrap()).0,
        Presence::Missing
    );
}
#[test]
fn timed_out_startup_cannot_overwrite_a_new_explicit_observation() {
    let cache = Arc::new(PresenceCache::new());
    let (release, held) = std::sync::mpsc::channel();
    cache
        .check(false, move || {
            held.recv().unwrap();
            (Presence::Missing, Some("old result".into()))
        })
        .unwrap();
    assert_eq!(cache.observation().unwrap().0, Presence::Unknown);
    cache.check(true, || (Presence::Present, None)).unwrap();
    assert_eq!(cache.observation().unwrap().0, Presence::Present);
    release.send(()).unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    while Arc::strong_count(&cache) > 1 {
        assert!(
            std::time::Instant::now() < deadline,
            "fixture observer did not settle"
        );
        std::thread::yield_now();
    }
    assert_eq!(cache.observation().unwrap().0, Presence::Present);
}

#[test]
fn shared_check_coalesces_and_does_not_probe_on_reads_or_positive_recheck() {
    let cache = Arc::new(PresenceCache::new());
    let (send, receive) = std::sync::mpsc::channel();
    cache
        .check(false, move || {
            receive.recv().unwrap();
            (Presence::Present, None)
        })
        .unwrap();
    cache.check(true, || panic!("overlapping probe")).unwrap();
    send.send(()).unwrap();
    assert_eq!(cache.observation().unwrap().0, Presence::Present);
    assert_eq!(cache.observation().unwrap().0, Presence::Present);
    assert!(cache.check(true, || panic!("positive recheck")).is_err());
}
