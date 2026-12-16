use super::{list, read};
use std::path::Path;
fn fixture(root: &Path) -> (String, std::path::PathBuf) {
    let task = root.join("epics/E0005-Ü space/T1180-test");
    std::fs::create_dir_all(&task).unwrap();
    std::fs::write(task.join("checklist.md"), "task").unwrap();
    (
        task.display().to_string(),
        root.join("scratch.noindex/E0005/T1180/screenshots"),
    )
}
#[test]
fn isolation_empty_invalid_changed_and_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let workspace = root.to_str().unwrap();
    let (task, folder) = fixture(root);
    assert!(list(root, workspace, &task).unwrap().is_empty());
    std::fs::create_dir_all(&folder).unwrap();
    image::RgbaImage::new(2, 2)
        .save(folder.join("Ü image.png"))
        .unwrap();
    std::fs::write(folder.join(".partial.png"), "partial").unwrap();
    std::fs::write(folder.join("evil.svg"), "svg").unwrap();
    let items = list(root, workspace, &task).unwrap();
    assert_eq!(items.len(), 1);
    assert!(
        read(root, workspace, &task, &items[0].name, &items[0].version)
            .unwrap()
            .starts_with("data:image/png")
    );
    assert!(read(root, workspace, &task, "../Ü image.png", &items[0].version).is_err());
    assert!(list(root, "/foreign", &task).is_err());
    assert!(list(root, workspace, &task.replace("T1180-test", "T1181-test")).is_err());
    std::fs::write(folder.join("Ü image.png"), "corrupt").unwrap();
    assert!(read(root, workspace, &task, &items[0].name, &items[0].version).is_err());
    let corrupt = list(root, workspace, &task).unwrap();
    assert!(read(
        root,
        workspace,
        &task,
        &corrupt[0].name,
        &corrupt[0].version
    )
    .unwrap_err()
    .contains("format"));
    std::fs::remove_file(folder.join("Ü image.png")).unwrap();
    assert!(read(root, workspace, &task, &items[0].name, &items[0].version).is_err());
    assert!(list(root, workspace, &task).unwrap().is_empty());
}
#[test]
fn categorized_and_legacy_names_are_distinct_confined_and_bounded() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let workspace = root.to_str().unwrap();
    let (task, legacy) = fixture(root);
    let evidence = legacy.parent().unwrap().join("evidence/screenshots");
    for folder in [&legacy, &evidence] {
        std::fs::create_dir_all(folder).unwrap();
        image::RgbaImage::new(2, 2)
            .save(folder.join("same.png"))
            .unwrap();
    }
    let items = list(root, workspace, &task).unwrap();
    assert_eq!(items.len(), 2);
    assert!(items.iter().any(|item| item.name == "same.png"));
    assert!(items
        .iter()
        .any(|item| item.name == "evidence/screenshots/same.png"));
    for item in &items {
        assert!(read(root, workspace, &task, &item.name, &item.version).is_ok());
    }
    for name in [
        "evidence/screenshots/../same.png",
        "disposable/screenshots/same.png",
        "evidence/screenshots/sub/same.png",
    ] {
        assert!(read(root, workspace, &task, name, &items[0].version).is_err());
    }
    for n in 0..511 {
        std::fs::write(evidence.join(format!("{n}.txt")), "").unwrap();
    }
    assert!(list(root, workspace, &task)
        .unwrap_err()
        .contains("combined 512"));
    std::fs::remove_dir_all(evidence.parent().unwrap()).unwrap();
    std::os::unix::fs::symlink(root, legacy.parent().unwrap().join("evidence")).unwrap();
    assert!(list(root, workspace, &task).is_err());
}

#[test]
fn raster_formats_partial_and_dimension_bounds() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let workspace = root.to_str().unwrap();
    let (task, folder) = fixture(root);
    std::fs::create_dir_all(&folder).unwrap();
    for extension in ["png", "gif", "webp"] {
        image::RgbaImage::new(2, 2)
            .save(folder.join(format!("proof.{extension}")))
            .unwrap();
    }
    image::RgbImage::new(2, 2)
        .save(folder.join("proof.jpg"))
        .unwrap();
    for item in list(root, workspace, &task).unwrap() {
        assert!(read(root, workspace, &task, &item.name, &item.version).is_ok());
    }
    std::fs::write(folder.join("partial.png"), b"\x89PNG\r\n\x1a\n").unwrap();
    let partial = list(root, workspace, &task)
        .unwrap()
        .into_iter()
        .find(|item| item.name == "partial.png")
        .unwrap();
    assert!(
        read(root, workspace, &task, &partial.name, &partial.version)
            .unwrap_err()
            .contains("Invalid screenshot")
    );
    image::RgbaImage::new(8193, 1)
        .save(folder.join("wide.png"))
        .unwrap();
    let wide = list(root, workspace, &task)
        .unwrap()
        .into_iter()
        .find(|item| item.name == "wide.png")
        .unwrap();
    assert!(read(root, workspace, &task, &wide.name, &wide.version).is_err());
}

#[test]
fn repeated_task_ids_are_confined_to_epic_and_checklist_is_no_follow() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let workspace = root.to_str().unwrap();
    let (task, folder) = fixture(root);
    std::fs::create_dir_all(&folder).unwrap();
    image::RgbaImage::new(2, 2)
        .save(folder.join("first.png"))
        .unwrap();
    let other = root.join("epics/E0006-other/T1180-test");
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(other.join("checklist.md"), "task").unwrap();
    assert!(list(root, workspace, other.to_str().unwrap())
        .unwrap()
        .is_empty());
    let checklist = Path::new(&task).join("checklist.md");
    std::fs::remove_file(&checklist).unwrap();
    std::os::unix::fs::symlink(other.join("checklist.md"), checklist).unwrap();
    assert!(list(root, workspace, &task).is_err());
    assert!(list(root, workspace, &format!("{task}/../T1180-test")).is_err());
}

#[test]
fn rejects_symlinks_and_limits() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let workspace = root.to_str().unwrap();
    let (task, folder) = fixture(root);
    std::fs::create_dir_all(&folder).unwrap();
    std::os::unix::fs::symlink(root.join("secret.png"), folder.join("escape.png")).unwrap();
    assert!(list(root, workspace, &task).is_err());
    std::fs::remove_file(folder.join("escape.png")).unwrap();
    let large = std::fs::File::create(folder.join("large.png")).unwrap();
    large.set_len(16 * 1024 * 1024 + 1).unwrap();
    let items = list(root, workspace, &task).unwrap();
    assert!(
        read(root, workspace, &task, &items[0].name, &items[0].version)
            .unwrap_err()
            .contains("16-MiB")
    );
    for n in 0..512 {
        std::fs::write(folder.join(format!("{n}.txt")), "").unwrap();
    }
    assert!(list(root, workspace, &task).unwrap_err().contains("512"));
    std::fs::remove_dir_all(&folder).unwrap();
    std::os::unix::fs::symlink(root, &folder).unwrap();
    assert!(list(root, workspace, &task).is_err());
}
#[test]
fn modified_time_before_the_epoch_reports_zero() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let workspace = root.to_str().unwrap();
    let (task, folder) = fixture(root);
    std::fs::create_dir_all(&folder).unwrap();
    let path = folder.join("old.png");
    image::RgbaImage::new(2, 2).save(&path).unwrap();
    let before_epoch = std::time::UNIX_EPOCH
        .checked_sub(std::time::Duration::from_secs(86_400))
        .unwrap();
    std::fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(before_epoch)
        .unwrap();
    let items = list(root, workspace, &task).unwrap();
    assert_eq!(items[0].modified_ms, 0);
}
