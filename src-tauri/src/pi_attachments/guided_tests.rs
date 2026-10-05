use super::*;
use std::io::Write;

// Synthetic one-pixel PNG, never private operator image content.
const PNG: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=";
fn original() -> PiRpcTempImageAttachment {
    create_temp_image_attachment(
        Some("../../not-a-destination.png".into()),
        "image/png".into(),
        PNG.into(),
    )
    .unwrap()
}
fn reference(image: &PiRpcTempImageAttachment) -> PiRpcPromptImageInput {
    PiRpcPromptImageInput {
        temp_path: image.temp_path.clone(),
        mime_type: image.mime_type.clone(),
    }
}

#[test]
fn creator_copies_survive_composer_cleanup_and_retained_inputs_survive_session_cleanup() {
    let original = original();
    let owned = GuidedImages::prepare(&[reference(&original)]).unwrap();
    let staged = owned.manifest()[0].clone();
    assert_ne!(original.temp_path, staged.temp_path);
    delete_temp_image_attachment(&original.temp_path).unwrap();
    let bytes = fs::read(&staged.temp_path).unwrap();
    assert_eq!(bytes, decode_image_base64(PNG).unwrap());
    assert_eq!(
        prompt_images_from_temp_files(&[reference(&staged)]).unwrap()[0]["data"],
        PNG
    );
    let workspace = tempfile::tempdir().unwrap();
    let mut destinations = Vec::new();
    // Deterministic fixture performs the prompt's retention recipe, not model execution.
    for task in ["T0001-first", "T0002-second"] {
        let root = workspace.path().join("epics/E0001-demo").join(task);
        fs::create_dir_all(root.join("content")).unwrap();
        let destination = root.join("content/screenshot-1.png");
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .unwrap();
        output.write_all(&bytes).unwrap();
        assert_eq!(fs::read(&destination).unwrap(), bytes);
        assert!(fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .is_err());
        fs::write(
            root.join("checklist.md"),
            "[Screenshot](content/screenshot-1.png)\n",
        )
        .unwrap();
        destinations.push(destination);
    }
    drop(owned);
    assert!(!Path::new(&staged.temp_path).exists());
    for destination in destinations {
        assert_eq!(fs::read(destination).unwrap(), bytes);
    }
}

#[test]
fn rejects_missing_empty_oversized_foreign_unsupported_and_symlink_sources_without_deletion() {
    let foreign = tempfile::tempdir().unwrap();
    let path = foreign.path().join("foreign.png");
    fs::write(&path, b"foreign").unwrap();
    let input = PiRpcPromptImageInput {
        temp_path: path.to_string_lossy().into(),
        mime_type: "image/png".into(),
    };
    assert!(GuidedImages::prepare(std::slice::from_ref(&input)).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"foreign");
    let image = original();
    let reference = reference(&image);
    let mut unsupported = reference.clone();
    unsupported.mime_type = "image/svg+xml".into();
    assert!(GuidedImages::prepare(&[unsupported]).is_err());
    fs::write(&image.temp_path, []).unwrap();
    assert!(GuidedImages::prepare(std::slice::from_ref(&reference)).is_err());
    fs::OpenOptions::new()
        .write(true)
        .open(&image.temp_path)
        .unwrap()
        .set_len(MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES as u64 + 1)
        .unwrap();
    assert!(GuidedImages::prepare(std::slice::from_ref(&reference)).is_err());
    fs::remove_file(&image.temp_path).unwrap();
    assert!(GuidedImages::prepare(std::slice::from_ref(&reference)).is_err());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&path, &image.temp_path).unwrap();
        assert!(GuidedImages::prepare(&[reference]).is_err());
        fs::remove_file(&image.temp_path).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"foreign");
    }
    assert!(GuidedImages::prepare(&[]).is_err());
    assert!(GuidedImages::prepare(&vec![input; 9]).is_err());
}

#[test]
fn session_cleanup_unlinks_replaced_source_symlink_without_following_it() {
    let image = original();
    let owned = GuidedImages::prepare(&[reference(&image)]).unwrap();
    let staged = owned.manifest()[0].temp_path.clone();
    #[cfg(unix)]
    {
        fs::remove_file(&staged).unwrap();
        std::os::unix::fs::symlink(&image.temp_path, &staged).unwrap();
    }
    drop(owned);
    assert!(!Path::new(&staged).exists());
    assert_eq!(
        fs::read(&image.temp_path).unwrap(),
        decode_image_base64(PNG).unwrap()
    );
    delete_temp_image_attachment(&image.temp_path).unwrap();
}
