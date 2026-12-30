use super::*;
use std::os::unix::fs::symlink;

fn save(
    root: &Path,
    identity: &Identity,
    generation: u64,
    epic: Option<&str>,
) -> Result<(), String> {
    super::save(root, identity, generation, Some(epic), None, None).map(|_| ())
}

fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let workspace = dir.path().join("workspace");
    let world = crate::test_support::task_world::TaskWorld::new(&workspace);
    world.epic("E0007-seven");
    world.epic("E0005-five");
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
fn next_save_succeeds_while_a_child_inherits_the_previous_writers_descriptor() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let (_dir, workspace, path, root) = fixture();
    let identity = Identity::read(&path, &workspace).unwrap();
    let second_save = crate::test_support::inherited_writer::check_while_child_holds_descriptors(
        || save(&root, &identity, 1, Some("E0007")).unwrap(),
        || save(&root, &identity, 2, Some("E0005")),
    );
    save(&root, &identity, 3, Some("E0005")).expect("save after the forked child exits");
    second_save.expect("save while the forked child still holds the descriptor");
}

#[test]
fn display_types_roundtrip_upgrade_and_absent_input_preserves_known_facts() {
    for display_type in [
        DisplayType::Epic,
        DisplayType::Creator,
        DisplayType::Task,
        DisplayType::Reviewer,
        DisplayType::Duty,
        DisplayType::Other,
    ] {
        let (_dir, workspace, path, root) = fixture();
        let identity = Identity::read(&path, &workspace).unwrap();
        fs::create_dir(&root).unwrap();
        let target = root.join(identity.filename());
        let legacy = serde_json::json!({"schemaVersion":2,"identity":identity,"generation":1,"epicId":"E0007"});
        fs::write(&target, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let old = read_from(&root, &path, &workspace).unwrap().unwrap();
        assert_eq!(old["epicId"], "E0007");
        assert!(old.get("displayType").is_none());
        super::save(&root, &identity, 2, None, Some(display_type), None).unwrap();
        let fact = read_from(&root, &path, &workspace).unwrap().unwrap();
        assert_eq!(fact["displayType"], serde_json::json!(display_type));
        assert_eq!(fact["epicId"], "E0007");
        assert_eq!(
            saved_display_type_from(&root, &path, &workspace),
            Some(display_type)
        );
        let written: Value = serde_json::from_slice(&fs::read(&target).unwrap()).unwrap();
        assert_eq!(written["schemaVersion"], 2);
        super::save(&root, &identity, 3, Some(None), None, None).unwrap();
        let cleared = read_from(&root, &path, &workspace).unwrap().unwrap();
        assert!(cleared["epicId"].is_null());
        assert_eq!(cleared["displayType"], fact["displayType"]);
        assert!(super::save(&root, &identity, 2, None, Some(DisplayType::Other), None).is_err());
        assert!(
            super::save(&root, &identity, 3, None, Some(DisplayType::Task), None).is_err()
                || display_type == DisplayType::Task
        );
        let before = fs::read(&target).unwrap();
        super::save(&root, &identity, 3, None, None, None).unwrap();
        assert_eq!(fs::read(&target).unwrap(), before);
        let disk: Value = serde_json::from_slice(&before).unwrap();
        assert_ne!(disk["schemaVersion"], 1);
    }
}

#[test]
fn invalid_type_and_schema_leave_original_bytes_untouched() {
    let (_dir, workspace, path, root) = fixture();
    let identity = Identity::read(&path, &workspace).unwrap();
    fs::create_dir(&root).unwrap();
    let target = root.join(identity.filename());
    for (schema, display_type) in [
        (2, serde_json::json!("admin")),
        (2, serde_json::json!(42)),
        (1, serde_json::json!("epic")),
        (99, serde_json::json!("epic")),
    ] {
        let bytes = serde_json::to_vec(&serde_json::json!({"schemaVersion":schema,"identity":identity,"generation":1,"epicId":"E0007","displayType":display_type})).unwrap();
        fs::write(&target, &bytes).unwrap();
        assert!(read_from(&root, &path, &workspace).is_err());
        assert!(super::save(&root, &identity, 10, None, Some(DisplayType::Epic), None).is_err());
        assert_eq!(fs::read(&target).unwrap(), bytes);
    }
}

#[test]
fn display_only_capture_and_invalidation_do_not_require_or_create_epic_context() {
    let mut live = LiveGrouping::default();
    live.display_type(Some(DisplayType::Other));
    assert!(live.desired.is_none());
    assert_eq!(live.display_type, Some(DisplayType::Other));
    live.invalidate();
    assert!(live.desired.is_none());
    assert!(live.display_type.is_none());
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
        vec![b' '; usize::try_from(LIMIT).unwrap() + 1],
        serde_json::to_vec(&Envelope {
            schema_version: 99,
            identity: identity.clone(),
            generation: 1,
            epic_id: Some("E0007".into()),
            display_type: None,
            brief_file: None,
            open_questions: None,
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

#[test]
fn picker_projection_uses_current_identity_and_not_role_name_or_catalog_metadata() {
    let (_dir, workspace, path, root) = fixture();
    let workspace = workspace.canonicalize().unwrap();
    let path = path.canonicalize().unwrap();
    let paths = HashSet::from([path.clone()]);
    let project = || picker_epics(&root, &workspace, &paths, &|| false).unwrap();
    assert!(project().is_empty());
    let identity = Identity::read(&path, &workspace).unwrap();
    super::save(
        &root,
        &identity,
        1,
        Some(Some("E0007")),
        Some(DisplayType::Other),
        None,
    )
    .unwrap();
    assert_eq!(project().get(&path).map(String::as_str), Some("E0007"));
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(b"{\"type\":\"session_info\",\"name\":\"arbitrary renamed label\"}\n")
        .unwrap();
    assert_eq!(project().get(&path).map(String::as_str), Some("E0007"));
    let inode = fs::metadata(&path).unwrap().ino();
    fs::write(
        &path,
        format!(
            "{}\n",
            serde_json::json!({"type":"session","id":"different-id","cwd":workspace})
        ),
    )
    .unwrap();
    assert_eq!(fs::metadata(&path).unwrap().ino(), inode);
    assert!(project().is_empty());
    fs::write(
        &path,
        format!(
            "{}\n",
            serde_json::json!({"type":"session","id":"same-id","cwd":workspace.parent()})
        ),
    )
    .unwrap();
    assert!(project().is_empty());
    assert!(picker_epics(&root, &workspace, &paths, &|| true).is_err());
}

#[test]
fn picker_projection_matches_selected_reader_and_optional_failures() {
    let (_dir, workspace, path, root) = fixture();
    let workspace = workspace.canonicalize().unwrap();
    let path = path.canonicalize().unwrap();
    let paths = HashSet::from([path.clone()]);
    let project = || picker_epics(&root, &workspace, &paths, &|| false).unwrap();
    let identity = Identity::read(&path, &workspace).unwrap();
    super::save(&root, &identity, 1, Some(Some("E0007")), None, None).unwrap();
    assert_eq!(project().get(&path).map(String::as_str), Some("E0007"));
    super::save(&root, &identity, 2, Some(Some("E0005")), None, None).unwrap();
    assert_eq!(project().get(&path).map(String::as_str), Some("E0005"));
    fs::write(root.join(identity.filename()), "corrupt").unwrap();
    assert!(project().is_empty());
    assert!(read_from(&root, &path, &workspace).is_err());
    let replacement = path.with_extension("replacement");
    fs::copy(&path, &replacement).unwrap();
    fs::rename(replacement, &path).unwrap();
    assert!(project().is_empty());
    assert!(
        picker_epics(&root, workspace.parent().unwrap(), &paths, &|| false)
            .unwrap()
            .is_empty()
    );
}
