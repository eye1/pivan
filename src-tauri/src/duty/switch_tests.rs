use super::*;

#[test]
fn off_by_default_and_each_switch_on_starts_a_new_window() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("duty-switches.json");
    let on = |workspace: &str| epics(&path, workspace).unwrap();
    assert!(on("/one").is_empty());
    save(&path, "/one", "E0005", true, 10).unwrap();
    save(&path, "/one", "E0005", true, 20).unwrap();
    assert_eq!(on("/one").get("E0005"), Some(&10));
    assert!(on("/two").is_empty());
    save(&path, "/one", "E0005", false, 30).unwrap();
    assert!(on("/one").is_empty());
    save(&path, "/one", "E0005", true, 40).unwrap();
    assert_eq!(on("/one").get("E0005"), Some(&40));
    fs::write(&path, "malformed").unwrap();
    assert!(epics(&path, "/one").is_err());
    assert!(save(&path, "/one", "E0005", true, 50).is_err());
}
