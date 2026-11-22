use super::*;
use tempfile::tempdir;

#[test]
fn fresh_marker_precedes_selection_and_survives_restart() {
    let home = tempdir().unwrap();
    let path = home.path().join("preferences.json");
    initialize_at(&path, None).unwrap();
    initialize_at(&path, Some(home.path().to_path_buf())).unwrap();
    assert!(read(&path).unwrap().workspaces.is_empty());
}

#[test]
fn legacy_migration_is_idempotent_and_explicit_choices_win() {
    let home = tempdir().unwrap();
    let path = home.path().join("preferences.json");
    let key = home
        .path()
        .canonicalize()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    initialize_at(&path, Some(home.path().to_path_buf())).unwrap();
    let mut saved = read(&path).unwrap();
    assert_eq!(saved.workspaces.get(&key), Some(&true));
    saved.workspaces.insert(key.clone(), false);
    saved.workspaces.insert(format!("{key}/other"), true);
    write(&path, &saved).unwrap();
    initialize_at(&path, Some(home.path().to_path_buf())).unwrap();
    let restored = read(&path).unwrap();
    assert_eq!(restored.workspaces.get(&key), Some(&false));
    assert_eq!(
        restored.workspaces.get(&format!("{key}/other")),
        Some(&true)
    );
    assert_eq!(restored.workspaces.get("/different/other"), None);
}

#[test]
fn malformed_or_unwritable_storage_is_not_replaced_or_acknowledged() {
    let home = tempdir().unwrap();
    let path = home.path().join("preferences.json");
    fs::write(&path, "malformed").unwrap();
    assert!(initialize_at(&path, Some(home.path().to_path_buf())).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "malformed");
    assert!(initialize_at(&path.join("child"), None).is_err());
}
