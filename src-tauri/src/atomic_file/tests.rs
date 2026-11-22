use super::*;
use std::os::unix::fs::PermissionsExt;

fn entries(directory: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(directory)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn replaces_content_privately_and_leaves_no_temporary_file() {
    let directory = tempfile::tempdir().unwrap();
    let directory = directory.path();
    let path = directory.join("state.json");
    replace(&path, b"first").unwrap();
    replace(&path, b"second").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"second");
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(entries(directory), ["state.json"]);
}

#[test]
fn failed_commit_keeps_the_destination_and_removes_the_temporary_file() {
    let directory = tempfile::tempdir().unwrap();
    let directory = directory.path();
    fs::create_dir_all(directory.join("destination")).unwrap();
    assert!(replace(&directory.join("destination"), b"new").is_err());
    assert!(directory.join("destination").is_dir());
    assert_eq!(entries(directory), ["destination"]);
    assert!(replace(&directory.join("missing/state.json"), b"new").is_err());
}
