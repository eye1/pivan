use super::*;
const VALID: &str = "---\nname: Release\ndescription: Plan a release\n---\nRead repos.json; selection is not release consent.\n";
fn fixture() -> (tempfile::TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir_all(root.join("epics/E0005-pivan")).unwrap();
    fs::write(root.join("epics/E0005-pivan/epic.md"), "# Epic").unwrap();
    (temp, root)
}
#[test]
fn exact_workspace_pilot_is_valid_guidance_not_release_consent() {
    let pilot = include_str!("../../../src/__tests__/fixtures/full-release.md");
    let (name, _, body) = parse_template(pilot).unwrap();
    assert_eq!(name, "Full release of Pivan");
    assert!(body.contains("repos.json"));
    assert!(body.contains("docs/release-notes.md"));
    assert!(body.contains("not release execution"));
}

#[test]
fn missing_folder_and_invalid_epic() {
    let (_temp, root) = fixture();
    assert!(discover(&root, "fixture", "E0005")
        .unwrap()
        .templates
        .is_empty());
    for id in ["../escape", "E0006", "E0005-pivan", "Eééé"] {
        assert!(discover(&root, "fixture", id).is_err());
    }
}
#[test]
fn bounded_sorted_catalog_keeps_valid_entries_and_diagnostics() {
    let (_temp, root) = fixture();
    let folder = root.join("epics/E0005-pivan/task-templates");
    fs::create_dir(&folder).unwrap();
    for name in ["z.md", "general.md", "a.md"] {
        fs::write(folder.join(name), VALID).unwrap();
    }
    fs::write(folder.join("bad.md"), "bad").unwrap();
    fs::write(folder.join("utf8.md"), [0xff]).unwrap();
    fs::write(
        folder.join("large.md"),
        vec![b'x'; MAX_TEMPLATE_BYTES as usize + 1],
    )
    .unwrap();
    fs::write(folder.join("unsafe name.md"), VALID).unwrap();
    fs::write(folder.join("ignored.txt"), VALID).unwrap();
    fs::create_dir(folder.join("directory.md")).unwrap();
    let catalog = discover(&root, "fixture", "E0005").unwrap();
    assert_eq!(
        catalog
            .templates
            .iter()
            .map(|v| v.id.as_str())
            .collect::<Vec<_>>(),
        ["epic:E0005:a", "epic:E0005:general", "epic:E0005:z"]
    );
    assert_eq!(catalog.diagnostics.len(), 5);
    assert!(catalog
        .templates
        .iter()
        .all(|v| v.workspace_root == "fixture" && v.epic_id == "E0005"));
    for n in 0..MAX_TEMPLATE_ENTRIES {
        fs::write(folder.join(format!("ignored-{n}")), "").unwrap();
    }
    assert!(discover(&root, "fixture", "E0005")
        .unwrap_err()
        .contains("exceeds"));
}
#[cfg(unix)]
#[test]
fn directory_permissions_are_errors_not_empty_catalogs() {
    use std::os::unix::fs::PermissionsExt;
    let (_temp, root) = fixture();
    let folder = root.join("epics/E0005-pivan/task-templates");
    fs::create_dir(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o000)).unwrap();
    let result = discover(&root, "fixture", "E0005");
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
    // Root can intentionally bypass DAC permissions in container CI.
    if unsafe { libc::geteuid() } != 0 {
        assert!(result.unwrap_err().contains("Cannot list"));
    }
}

#[cfg(unix)]
#[test]
fn rejects_symlink_files_folders_and_epics() {
    use std::os::unix::fs::symlink;
    let (_temp, root) = fixture();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("secret.md"), VALID).unwrap();
    let folder = root.join("epics/E0005-pivan/task-templates");
    symlink(outside.path(), &folder).unwrap();
    assert!(discover(&root, "fixture", "E0005").is_err());
    fs::remove_file(&folder).unwrap();
    fs::create_dir(&folder).unwrap();
    symlink(outside.path().join("secret.md"), folder.join("escape.md")).unwrap();
    let result = discover(&root, "fixture", "E0005").unwrap();
    assert!(result.templates.is_empty());
    assert_eq!(result.diagnostics.len(), 1);
    symlink(outside.path(), root.join("epics/E0006-external")).unwrap();
    assert!(discover(&root, "fixture", "E0006").is_err());
    fs::rename(root.join("epics"), root.join("real-epics")).unwrap();
    symlink(root.join("real-epics"), root.join("epics")).unwrap();
    assert!(discover(&root, "fixture", "E0005").is_err());
}
