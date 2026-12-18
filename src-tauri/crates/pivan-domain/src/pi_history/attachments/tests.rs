use super::*;

#[test]
fn model_context_roundtrips_human_history_without_treating_prose_as_metadata() {
    let image = PiRpcTempImageAttachment {
        id: "generated-id".into(),
        name: Some("ignored clipboard name".into()),
        mime_type: "image/png".into(),
        byte_size: 68,
        temp_path: "/exact/source with spaces/quoted-\"image.png".into(),
    };
    let human = "Keep my instructions and\nnewlines exactly.";
    let model = prompt_with_image_sources(human, std::slice::from_ref(&image)).unwrap();
    assert_eq!(
        attachment_prompt_display_text(&model).as_deref(),
        Some(human)
    );
    assert!(model.contains("sourcePath"));
    assert!(!model.contains("ignored clipboard name"));
    assert!(attachment_prompt_display_text(human).is_none());
    assert!(
        attachment_prompt_display_text(&format!("{human}{SOURCE_CONTEXT_HEADER}not JSON"))
            .is_none()
    );
    assert!(attachment_prompt_display_text(&format!("{model}additional authored text")).is_none());
    assert_eq!(prompt_with_image_sources(human, &[]).unwrap(), human);
    let nine_images = prompt_with_image_sources("", &vec![image.clone(); 9]).unwrap();
    assert_eq!(
        attachment_prompt_display_text(&nine_images).as_deref(),
        Some("9 images attached")
    );
    let image_only = prompt_with_image_sources("", &[image.clone(), image]).unwrap();
    assert_eq!(
        attachment_prompt_display_text(&image_only).as_deref(),
        Some("2 images attached")
    );
}

#[test]
fn drop_source_path_normalization_and_refusal_copy_stay_concise_and_path_safe() {
    use std::path::{Path, PathBuf};

    assert_eq!(
        normalize_drop_source_path(Path::new(
            "/Users/eye1/Downloads/Self-Evolving_Software.pdf"
        )),
        Ok(PathBuf::from(
            "/Users/eye1/Downloads/Self-Evolving_Software.pdf"
        ))
    );
    assert_eq!(
        normalize_drop_source_path(Path::new("/tmp/folder-alias/")),
        Ok(PathBuf::from("/tmp/folder-alias"))
    );
    for invalid in ["", "relative.pdf", "/tmp/../secret.pdf", "/tmp/./note.txt"] {
        assert_eq!(
            normalize_drop_source_path(Path::new(invalid)),
            Err(DropSourceErrorKind::InvalidPath)
        );
    }
    assert_eq!(
        normalize_drop_source_path(Path::new("/")),
        Err(DropSourceErrorKind::NonRegular)
    );

    assert_eq!(
        dropped_file_extension(Path::new("/tmp/report.pdf"), None),
        "pdf"
    );
    assert_eq!(
        dropped_file_extension(Path::new("/tmp/ disguised.pdf"), Some("image/webp")),
        "webp"
    );
    assert_eq!(
        dropped_file_extension(Path::new("/tmp/no-ext"), None),
        "file"
    );
    assert_eq!(
        dropped_file_extension(Path::new("/tmp/bad.ext_with_underscore"), None),
        "file"
    );

    for kind in [
        DropSourceErrorKind::MacosAccessDenied,
        DropSourceErrorKind::PermissionDenied,
        DropSourceErrorKind::NonRegular,
        DropSourceErrorKind::AncestorSymlinkLoop,
        DropSourceErrorKind::NotFound,
        DropSourceErrorKind::PathTooLong,
        DropSourceErrorKind::InvalidPath,
        DropSourceErrorKind::ReadFailed,
        DropSourceErrorKind::Oversized,
        DropSourceErrorKind::ChangedDuringPreparation,
        DropSourceErrorKind::TempStorageFull,
        DropSourceErrorKind::TempStorageUnavailable,
    ] {
        let reason = kind.refusal_reason();
        assert!(!reason.is_empty());
        assert!(!reason.ends_with('.'));
        assert!(!reason.contains("Pi image attachment"));
        assert!(!reason.contains("os error"));
    }
    assert!(DropSourceErrorKind::MacosAccessDenied
        .refusal_reason()
        .contains("Privacy & Security > Files and Folders"));
    assert!(DropSourceErrorKind::PermissionDenied
        .refusal_reason()
        .contains("Privacy & Security > Files and Folders"));
}
