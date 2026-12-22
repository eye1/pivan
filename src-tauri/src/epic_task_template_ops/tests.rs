use super::*;
use crate::test_support::task_world::TaskWorld;

const VALID: &str =
    "---\nname: Fixture\ndescription: Use literal guidance\n---\nRead {{epicId}}.\n";
const KINDS: [(EpicTemplateKind, &str, &str); 2] = [
    (EpicTemplateKind::Task, "task-templates", "epic"),
    (
        EpicTemplateKind::Assistant,
        "assistant-templates",
        "assistant",
    ),
];

fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let epic = TaskWorld::new(&root).epic("E0005-pivan");
    fs::write(epic.join("epic.md"), "# Epic").unwrap();
    (temp, root, epic)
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
    let (_temp, root, _) = fixture();
    for (kind, _, _) in KINDS {
        let empty = discover(&root, "fixture", "E0005", kind).unwrap();
        assert!(empty.templates.is_empty());
        assert!(empty.diagnostics.is_empty());
        for id in ["../escape", "E0006", "E0005-pivan", "Eééé"] {
            assert!(discover(&root, "fixture", id, kind).is_err());
        }
    }
}

#[test]
fn bounded_sorted_catalog_keeps_valid_entries_and_diagnostics() {
    for (kind, name, prefix) in KINDS {
        let (_temp, root, epic) = fixture();
        let folder = epic.join(name);
        fs::create_dir(&folder).unwrap();
        for name in ["z.md", "coordinator.md", "a.md"] {
            fs::write(folder.join(name), VALID).unwrap();
        }
        fs::write(folder.join("bad.md"), "bad").unwrap();
        fs::write(folder.join("utf8.md"), [0xff]).unwrap();
        fs::write(
            folder.join("large.md"),
            vec![b'x'; usize::try_from(MAX_TEMPLATE_BYTES).unwrap() + 1],
        )
        .unwrap();
        fs::write(folder.join("unsafe name.md"), VALID).unwrap();
        fs::write(folder.join("ignored.txt"), VALID).unwrap();
        fs::create_dir(folder.join("directory.md")).unwrap();
        let catalog = discover(&root, "fixture", "E0005", kind).unwrap();
        assert_eq!(
            catalog
                .templates
                .iter()
                .map(|v| v.id.as_str())
                .collect::<Vec<_>>(),
            ["a", "coordinator", "z"].map(|stem| format!("{prefix}:E0005:{stem}"))
        );
        assert_eq!(catalog.diagnostics.len(), 5);
        assert!(catalog
            .templates
            .iter()
            .all(|v| v.workspace_root == "fixture"
                && v.epic_id == "E0005"
                && v.guidance == "Read {{epicId}}."));
        for n in 0..MAX_TEMPLATE_ENTRIES {
            fs::write(folder.join(format!("ignored-{n}")), "").unwrap();
        }
        assert!(discover(&root, "fixture", "E0005", kind)
            .unwrap_err()
            .contains("exceeds"));
    }
}

#[cfg(unix)]
#[test]
fn directory_permissions_are_errors_not_empty_catalogs() {
    use std::os::unix::fs::PermissionsExt;
    for (kind, name, _) in KINDS {
        let (_temp, root, epic) = fixture();
        let folder = epic.join(name);
        fs::create_dir(&folder).unwrap();
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o000)).unwrap();
        let result = discover(&root, "fixture", "E0005", kind);
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
        if unsafe { libc::geteuid() } != 0 {
            assert!(result.unwrap_err().contains("Cannot list"));
        }
    }
}

#[cfg(unix)]
#[test]
fn rejects_symlink_files_folders_and_epics() {
    use std::os::unix::fs::symlink;
    for (kind, name, _) in KINDS {
        let (_temp, root, epic) = fixture();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.md"), VALID).unwrap();
        let folder = epic.join(name);
        symlink(outside.path(), &folder).unwrap();
        assert!(discover(&root, "fixture", "E0005", kind).is_err());
        fs::remove_file(&folder).unwrap();
        fs::create_dir(&folder).unwrap();
        symlink(outside.path().join("secret.md"), folder.join("escape.md")).unwrap();
        let result = discover(&root, "fixture", "E0005", kind).unwrap();
        assert!(result.templates.is_empty());
        assert_eq!(result.diagnostics.len(), 1);
        symlink(outside.path(), root.join("epics/E0006-external")).unwrap();
        assert!(discover(&root, "fixture", "E0006", kind).is_err());
        fs::rename(root.join("epics"), root.join("real-epics")).unwrap();
        symlink(root.join("real-epics"), root.join("epics")).unwrap();
        assert!(discover(&root, "fixture", "E0005", kind).is_err());
    }
}
