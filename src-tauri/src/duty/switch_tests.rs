use super::*;
use std::fs;

#[test]
fn on_by_default_with_a_cut_off_per_workspace_that_only_off_and_on_renews() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("duty.json");
    let at = |workspace: &str| since(&path, workspace).unwrap();
    assert!(on(&path).unwrap());
    assert_eq!(at("/one"), None);
    assert!(open(&path, "/one", 10).unwrap());
    assert!(open(&path, "/one", 20).unwrap());
    assert!(open(&path, "/two", 30).unwrap());
    set(&path, true, Some("/one"), 40).unwrap();
    assert_eq!((at("/one"), at("/two")), (Some(10), Some(30)));

    set(&path, false, Some("/one"), 50).unwrap();
    assert!(!open(&path, "/one", 60).unwrap());
    assert_eq!((on(&path).unwrap(), at("/one")), (false, None));
    set(&path, true, Some("/one"), 70).unwrap();
    assert_eq!((at("/one"), at("/two")), (Some(70), None));
}

#[test]
fn an_unreadable_setting_is_refused_and_left_as_it_is() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("duty.json");
    for text in [
        "",
        "malformed",
        r#"{"schemaVersion":2,"on":true,"since":{}}"#,
    ] {
        fs::write(&path, text).unwrap();
        assert!(on(&path).is_err());
        assert!(open(&path, "/one", 10).is_err());
        assert!(set(&path, false, None, 20).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), text);
    }
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(on(&path).is_err());
}

#[test]
fn a_failed_save_leaves_no_cut_off() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("duty.json");
    let mode = |mode| fs::set_permissions(dir.path(), fs::Permissions::from_mode(mode)).unwrap();
    mode(0o500);
    let opened = open(&path, "/one", 10);
    let found = since(&path, "/one");
    mode(0o700);
    assert!(opened.is_err());
    assert_eq!(found, Ok(None));
}
