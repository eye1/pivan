use super::*;
use std::os::unix::fs::PermissionsExt;
#[test]
fn storage_default_restart_unknown_fields_stale_save_and_malformed() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("choice.json");
    let present = || Ok(Presence::Present);
    assert!(!read(&path).unwrap().enabled);
    assert!(!path.exists());
    fs::write(
        &path,
        r#"{"enabled":false,"revision":0,"other":{"keep":true}}"#,
    )
    .unwrap();
    let saved = save_at(&path, switches(true, false), 0, present).unwrap();
    assert!(saved.enabled && read(&path).unwrap().enabled);
    assert_eq!(saved.unrelated["other"]["keep"], true);
    assert!(save_at(&path, switches(false, false), 0, present).is_err());
    assert!(
        !save_at(&path, switches(false, false), 1, present)
            .unwrap()
            .enabled
    );
    fs::write(&path, "broken").unwrap();
    assert!(save_at(&path, switches(false, false), 2, present).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "broken");
    fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(directory.path().join("absent"), &path).unwrap();
    assert!(read(&path).is_err());
}
fn switches(enabled: bool, web_search: bool) -> Switches {
    Switches {
        enabled,
        web_search,
    }
}
#[test]
fn old_settings_load_without_search_and_each_switch_saves_alone() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("choice.json");
    let present = || Ok(Presence::Present);
    let missing = || Ok(Presence::Missing);
    fs::write(&path, r#"{"enabled":true,"revision":4}"#).unwrap();
    let old = read(&path).unwrap();
    assert!(old.enabled && !old.web_search);
    let both = save_at(&path, switches(true, true), 4, present).unwrap();
    assert!(both.enabled && both.web_search);
    let search_only = save_at(&path, switches(false, true), 5, missing).unwrap();
    assert!(!search_only.enabled && search_only.web_search);
    assert!(save_at(&path, switches(true, true), 6, missing).is_err());
    let off = save_at(&path, switches(false, false), 6, missing).unwrap();
    assert!(!off.enabled && !off.web_search);
    assert!(save_at(&path, switches(false, true), 7, missing).is_err());
    let stored = read(&path).unwrap();
    assert!(!stored.web_search && stored.revision == 7);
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
