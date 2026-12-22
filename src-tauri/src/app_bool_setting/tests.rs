use super::*;

#[test]
fn a_missing_setting_uses_its_own_default_and_a_save_survives_a_new_read() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("settings/boolean.json");
    let label = "test setting";
    assert!(!read(&path, label, false).unwrap());
    assert!(read(&path, label, true).unwrap());
    save(&path, label, true).unwrap();
    assert!(read(&path, label, false).unwrap());
    save(&path, label, false).unwrap();
    assert!(!read(&path, label, true).unwrap());
}

#[test]
fn saves_do_not_overwrite_unreadable_or_linked_settings() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("boolean.json");
    let label = "test setting";
    for invalid in ["1", "true                 "] {
        fs::write(&file, invalid).unwrap();
        assert!(read(&file, label, false).is_err());
        assert!(save(&file, label, true).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), invalid);
    }
    let link = root.path().join("symlink.json");
    std::os::unix::fs::symlink(&file, &link).unwrap();
    assert!(read(&link, label, false).is_err());
    assert!(save(&link, label, true).is_err());
    assert!(link.is_symlink());
}
