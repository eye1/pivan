use super::*;
use std::os::unix::fs::symlink;

fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let workspace = dir.path().join("workspace");
    fs::create_dir_all(workspace.join("epics/E0007-seven")).unwrap();
    fs::create_dir_all(workspace.join("epics/E0005-five")).unwrap();
    let path = dir.path().join("saved.jsonl");
    fs::write(
        &path,
        format!(
            "{}\n",
            serde_json::json!({"type":"session", "id":"same-id", "cwd":workspace})
        ),
    )
    .unwrap();
    let root = dir.path().join("metadata");
    (dir, workspace, path, root)
}

#[test]
fn fresh_reader_roundtrip_preserves_raw_history_and_arbitrary_name() {
    let (_dir, workspace, path, root) = fixture();
    let identity = Identity::read(&path, &workspace).unwrap();
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(b"{\"type\":\"session_info\",\"name\":\"CI widget\"}\n")
        .unwrap();
    let before = fs::read(&path).unwrap();
    save(&root, &identity, 10, Some("E0007")).unwrap();
    drop(identity);
    assert_eq!(
        read_from(&root, &path, &workspace).unwrap().unwrap()["epicId"],
        "E0007"
    );
    assert_eq!(fs::read(&path).unwrap(), before);
    let disk =
        fs::read_to_string(fs::read_dir(&root).unwrap().next().unwrap().unwrap().path()).unwrap();
    assert!(!disk.contains("taskPath"));
    assert!(!disk.contains("CI widget"));
}

#[test]
fn missing_foreign_duplicate_id_and_replaced_files_never_inherit() {
    let (dir, workspace, path, root) = fixture();
    assert!(read_from(&root, &path, &workspace).unwrap().is_none());
    let identity = Identity::read(&path, &workspace).unwrap();
    save(&root, &identity, 10, Some("E0007")).unwrap();
    let duplicate = dir.path().join("duplicate.jsonl");
    fs::copy(&path, &duplicate).unwrap();
    assert!(read_from(&root, &duplicate, &workspace).unwrap().is_none());
    assert!(read_from(&root, &path, dir.path()).is_err());
    let replacement = dir.path().join("replacement.jsonl");
    fs::copy(&path, &replacement).unwrap();
    fs::rename(replacement, &path).unwrap();
    assert!(identity.revalidate().is_err());
    assert!(read_from(&root, &path, &workspace).unwrap().is_none());
}

#[test]
fn changes_and_tombstones_are_ordered_against_stale_writers() {
    let (_dir, workspace, path, root) = fixture();
    let identity = Identity::read(&path, &workspace).unwrap();
    save(&root, &identity, 10, Some("E0007")).unwrap();
    save(&root, &identity, 11, Some("E0005")).unwrap();
    assert!(save(&root, &identity, 11, Some("E0007")).is_err());
    assert!(save(&root, &identity, 10, Some("E0007")).is_err());
    assert_eq!(
        read_from(&root, &path, &workspace).unwrap().unwrap()["epicId"],
        "E0005"
    );
    save(&root, &identity, 12, None).unwrap();
    assert!(save(&root, &identity, 11, Some("E0005")).is_err());
    assert!(read_from(&root, &path, &workspace).unwrap().unwrap()["epicId"].is_null());
}

#[test]
fn malformed_unsupported_oversized_and_io_errors_preserve_bytes() {
    let (_dir, workspace, path, root) = fixture();
    let identity = Identity::read(&path, &workspace).unwrap();
    fs::create_dir(&root).unwrap();
    let target = root.join(identity.filename());
    for bytes in [
        b"broken".to_vec(),
        vec![b' '; LIMIT as usize + 1],
        serde_json::to_vec(&Envelope {
            schema_version: 99,
            identity: identity.clone(),
            generation: 1,
            epic_id: Some("E0007".into()),
        })
        .unwrap(),
    ] {
        fs::write(&target, &bytes).unwrap();
        assert!(read_from(&root, &path, &workspace).is_err());
        assert!(save(&root, &identity, 10, Some("E0007")).is_err());
        assert_eq!(fs::read(&target).unwrap(), bytes);
    }
    fs::remove_file(&target).unwrap();
    fs::create_dir(&target).unwrap();
    assert!(read_from(&root, &path, &workspace).is_err());
    assert!(save(&root, &identity, 10, Some("E0007")).is_err());
    assert!(save(&path, &identity, 10, Some("E0007")).is_err());
}

#[test]
fn symlinked_roots_files_and_transcripts_are_refused() {
    let (dir, workspace, path, root) = fixture();
    let identity = Identity::read(&path, &workspace).unwrap();
    let alias = dir.path().join("alias.jsonl");
    symlink(&path, &alias).unwrap();
    assert!(Identity::read(&alias, &workspace).is_err());
    fs::create_dir(&root).unwrap();
    symlink(&path, root.join(identity.filename())).unwrap();
    assert!(load(&root, &identity).is_err());
    assert!(save(&root, &identity, 10, Some("E0007")).is_err());
    let alias_root = dir.path().join("alias-root");
    symlink(&root, &alias_root).unwrap();
    assert!(load(&alias_root, &identity).is_err());
}

#[test]
fn removed_or_unknown_epic_is_not_projected() {
    let (_dir, workspace, path, root) = fixture();
    let identity = Identity::read(&path, &workspace).unwrap();
    assert!(save(&root, &identity, 10, Some("E9999")).is_err());
    save(&root, &identity, 11, Some("E0007")).unwrap();
    fs::remove_dir(workspace.join("epics/E0007-seven")).unwrap();
    assert!(read_from(&root, &path, &workspace).unwrap().unwrap()["epicId"].is_null());
}

#[test]
fn no_task_resume_keeps_absence_while_switch_revokes_launch_capture() {
    let mut live = LiveGrouping::default();
    live.context(None, false);
    assert!(live.desired.is_none());
    live.context(Some("E0007".into()), true);
    assert_eq!(live.desired, Some(Some("E0007".into())));
    live.invalidate();
    assert!(live.desired.is_none());
    live.context(None, false);
    assert!(live.desired.is_none());
    live.context(None, true);
    assert_eq!(live.desired, Some(None));
}
