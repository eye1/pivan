use super::NativeControlSettings;
use pivan_application::pi_history::settings::SettingsStore;
use std::fs;

#[test]
fn failed_settings_replace_leaves_no_temporary_file() {
    let home = tempfile::tempdir().unwrap();
    let directory = home.path().join("directory-settings.json");
    fs::create_dir(&directory).unwrap();
    assert!(NativeControlSettings(directory.clone())
        .write("{}")
        .is_err());
    assert!(directory.is_dir());
    assert_eq!(fs::read_dir(home.path()).unwrap().count(), 1);
}
