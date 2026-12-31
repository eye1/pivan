use super::*;
use std::fs;

fn fresh(path: &Path, workspace: &str, now_ms: i64) -> i64 {
    Cutoffs::default().get(Some(path), workspace, now_ms)
}

#[test]
fn a_workspace_keeps_the_cut_off_of_its_first_use() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("support/duty.json");
    let cutoffs = Cutoffs::default();
    assert_eq!(cutoffs.get(Some(&path), "/one", 10), 10);
    assert_eq!(cutoffs.get(Some(&path), "/one", 20), 10);
    assert_eq!(cutoffs.get(Some(&path), "/two", 30), 30);
    assert_eq!(fresh(&path, "/one", 40), 10);
    assert_eq!(fresh(&path, "/two", 40), 30);
}

#[test]
fn a_saved_file_keeps_its_cut_offs_and_an_emptied_one_starts_from_now() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("duty.json");
    fs::write(&path, r#"{"schemaVersion":1,"on":true,"since":{"/one":5}}"#).unwrap();
    assert_eq!(fresh(&path, "/one", 10), 5);
    fs::write(&path, r#"{"schemaVersion":1,"on":false,"since":{}}"#).unwrap();
    assert_eq!(fresh(&path, "/one", 10), 10);
}

#[test]
fn a_damaged_file_is_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("duty.json");
    for text in ["", "malformed", r#"{"since":[]}"#] {
        fs::write(&path, text).unwrap();
        assert_eq!(fresh(&path, "/one", 10), 10, "{text}");
        assert_eq!(fresh(&path, "/one", 20), 10, "{text}");
    }
}

#[test]
fn a_cut_off_that_cannot_be_saved_holds_for_the_run() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("duty.json");
    let mode = |mode| fs::set_permissions(dir.path(), fs::Permissions::from_mode(mode)).unwrap();
    let cutoffs = Cutoffs::default();
    mode(0o500);
    let first = cutoffs.get(Some(&path), "/one", 10);
    let second = cutoffs.get(Some(&path), "/one", 20);
    mode(0o700);
    assert_eq!((first, second), (10, 10));
    assert!(!path.exists());
}
