use super::*;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::PathBuf;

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

fn assert_component_safe(path: &Path) {
    assert!(path.is_absolute());
    assert_eq!(path, path.canonicalize().unwrap());
    let mut current = PathBuf::new();
    for part in path.components() {
        assert!(!matches!(part, std::path::Component::ParentDir));
        current.push(part);
        assert!(!fs::symlink_metadata(&current)
            .unwrap()
            .file_type()
            .is_symlink());
    }
}

#[test]
fn pasted_and_dropped_images_share_payload_but_drop_requires_exact_size() {
    let bytes = b"png".as_slice();
    let expected = serde_json::json!({"type":"image", "data":"cG5n", "mimeType":"image/png"});
    assert_eq!(inline_image(bytes, "image/png", None).unwrap(), expected);
    assert_eq!(inline_image(bytes, "image/png", Some(3)).unwrap(), expected);
    for wrong_size in [2, 4] {
        assert_eq!(
            inline_image(bytes, "image/png", Some(wrong_size)).unwrap_err(),
            "Dropped image copy changed"
        );
    }
}

#[test]
fn generated_original_and_session_manifest_paths_are_component_safe() {
    let image = original();
    let owned = GuidedImages::prepare(&[reference(&image)]).unwrap();
    assert_component_safe(Path::new(&image.temp_path));
    assert_component_safe(Path::new(&owned.manifest()[0].temp_path));
    delete_temp_image_attachment(&image.temp_path).unwrap();
}

#[test]
#[cfg(unix)]
fn rejects_inside_root_and_escaping_ancestor_symlinks_without_mutating_targets() {
    let image = original();
    let root = Path::new(&image.temp_path).parent().unwrap();
    let fixture = tempfile::tempdir_in(root).unwrap();
    let inside = fixture.path().join("inside");
    fs::create_dir(&inside).unwrap();
    let outside = tempfile::tempdir().unwrap();
    for target in [&inside, outside.path()] {
        fs::write(target.join("source.png"), b"preserve target").unwrap();
        let alias = fixture.path().join("alias");
        std::os::unix::fs::symlink(target, &alias).unwrap();
        let input = PiRpcPromptImageInput {
            temp_path: alias.join("source.png").to_string_lossy().into(),
            mime_type: "image/png".into(),
        };
        assert!(
            GuidedImages::prepare(&[input]).is_err(),
            "ancestor link accepted"
        );
        assert_eq!(
            fs::read(target.join("source.png")).unwrap(),
            b"preserve target"
        );
        fs::remove_file(alias).unwrap();
    }
    delete_temp_image_attachment(&image.temp_path).unwrap();
}

#[test]
fn selected_base_alias_is_resolved_but_app_root_links_and_replacements_are_refused() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let fixture = tempfile::tempdir().unwrap();
    let base = fixture.path().canonicalize().unwrap();
    let alias = base.join("os-base-alias");
    symlink(&base, &alias).unwrap();
    let root = TempImageRoot::from_base(&alias).unwrap();
    let image = persist_image_in(
        &root,
        None,
        "image/png".into(),
        &decode_image_base64(PNG).unwrap(),
    )
    .unwrap();
    assert_component_safe(Path::new(&image.temp_path));
    assert_eq!(root.path, base.join("pivan-pi-rpc-image-attachments"));
    assert!(TempImageRoot::from_base(&base.join("missing")).is_err());
    let unavailable = base.join("not-a-directory");
    fs::write(&unavailable, b"preserve").unwrap();
    assert!(TempImageRoot::from_base(&unavailable).is_err());
    let moved = base.join("original-root");
    fs::rename(&root.path, &moved).unwrap();
    let foreign = tempfile::tempdir().unwrap();
    let foreign_file = foreign
        .path()
        .join(Path::new(&image.temp_path).file_name().unwrap());
    fs::write(&foreign_file, b"foreign target").unwrap();
    for target in [&moved, foreign.path()] {
        symlink(target, &root.path).unwrap();
        assert!(TempImageRoot::from_base(&base).is_err());
        assert!(root.create("refused.png").is_err());
        assert!(root.open_source(Path::new(&image.temp_path)).is_err());
        fs::remove_file(&root.path).unwrap();
        assert!(!target.join("refused.png").exists());
    }
    fs::create_dir(&root.path).unwrap();
    assert!(root.verify_current().is_err());
    root.unlink_owned(Path::new(&image.temp_path)).unwrap();
    assert!(!moved
        .join(Path::new(&image.temp_path).file_name().unwrap())
        .exists());
    assert_eq!(fs::read(&foreign_file).unwrap(), b"foreign target");
    fs::set_permissions(&root.path, fs::Permissions::from_mode(0o777)).unwrap();
    assert!(TempImageRoot::from_base(&base).is_err());
}

#[test]
fn exclusive_storage_and_final_links_preserve_existing_bytes() {
    let fixture = tempfile::tempdir().unwrap();
    let root = TempImageRoot::from_base(fixture.path()).unwrap();
    root.create("existing.png")
        .unwrap()
        .write_all(b"keep")
        .unwrap();
    assert!(root.create("existing.png").is_err());
    let foreign = fixture.path().join("foreign.png");
    fs::write(&foreign, b"foreign").unwrap();
    let linked = root.path.join("link.png");
    std::os::unix::fs::symlink(&foreign, &linked).unwrap();
    assert!(root.open_source(&linked).is_err());
    assert!(root.remove(&linked).is_err());
    assert!(root.create("link.png").is_err());
    assert_eq!(fs::read(&foreign).unwrap(), b"foreign");
    assert_eq!(fs::read(root.path.join("existing.png")).unwrap(), b"keep");
    assert!(root.create("../escape.png").is_err());
}

fn verify_retained_copy(source: &[u8], destination: &Path) -> Result<(), String> {
    let retained = fs::read(destination).map_err(|error| error.to_string())?;
    if retained.len() != source.len() || Sha256::digest(&retained) != Sha256::digest(source) {
        return Err("Retained size/SHA-256 mismatch".into());
    }
    Ok(())
}

#[test]
fn corrupt_retention_readback_is_refused_without_changing_source() {
    let image = original();
    let bytes = fs::read(&image.temp_path).unwrap();
    let fixture = tempfile::tempdir().unwrap();
    let copy = fixture.path().join("copy.png");
    fs::write(&copy, &bytes).unwrap();
    verify_retained_copy(&bytes, &copy).unwrap();
    let mut corrupt = bytes.clone();
    corrupt[0] ^= 1;
    fs::write(&copy, corrupt).unwrap();
    assert!(verify_retained_copy(&bytes, &copy).is_err());
    fs::write(&copy, b"short").unwrap();
    assert!(verify_retained_copy(&bytes, &copy).is_err());
    assert_eq!(fs::read(&image.temp_path).unwrap(), bytes);
    delete_temp_image_attachment(&image.temp_path).unwrap();
}

#[test]
fn creator_copies_survive_composer_cleanup_and_task_evidence_survives_session_cleanup() {
    let original = original();
    let owned = GuidedImages::prepare(&[reference(&original)]).unwrap();
    let staged = owned.manifest()[0].clone();
    assert_ne!(original.temp_path, staged.temp_path);
    delete_temp_image_attachment(&original.temp_path).unwrap();
    assert_component_safe(Path::new(&staged.temp_path));
    let bytes = fs::read(&staged.temp_path).unwrap();
    assert_eq!(bytes, decode_image_base64(PNG).unwrap());
    assert_eq!(
        prompt_images_from_temp_files(&[reference(&staged)]).unwrap()[0]["data"],
        PNG
    );
    let workspace = tempfile::tempdir().unwrap();
    let mut destinations = Vec::new();
    for (task, id) in [("T0001-first", "T0001"), ("T0002-second", "T0002")] {
        let root = workspace.path().join("epics/E0001-demo").join(task);
        fs::create_dir_all(&root).unwrap();
        let scratch = workspace
            .path()
            .join("scratch.noindex/E0001")
            .join(id)
            .join("evidence");
        fs::create_dir_all(scratch.join("input-images")).unwrap();
        fs::create_dir_all(scratch.join("screenshots")).unwrap();
        let smoke = scratch.join("screenshots/submitted-01.png");
        fs::write(&smoke, b"independent smoke capture").unwrap();
        let destination = scratch.join("input-images/submitted-01.png");
        assert!(destination
            .parent()
            .unwrap()
            .canonicalize()
            .unwrap()
            .starts_with(workspace.path().canonicalize().unwrap()));
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .unwrap();
        output.write_all(&bytes).unwrap();
        verify_retained_copy(&bytes, &destination).unwrap();
        let retained = fs::read(&destination).unwrap();
        assert_eq!(retained.len() as u64, staged.byte_size);
        assert_eq!(Sha256::digest(&retained), Sha256::digest(&bytes));
        assert_eq!(retained, bytes);
        assert!(fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .is_err());
        assert_eq!(fs::read(&destination).unwrap(), bytes);
        let collision = scratch.join("input-images/submitted-02.png");
        fs::write(&collision, b"existing unrelated image").unwrap();
        assert!(fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&collision)
            .is_err());
        assert_ne!(fs::read(&collision).unwrap(), bytes);
        assert_eq!(fs::read(&collision).unwrap(), b"existing unrelated image");
        let relative =
            format!("../../../scratch.noindex/E0001/{id}/evidence/input-images/submitted-01.png");
        for document in ["checklist.md", "tech-spec.md"] {
            fs::write(
                root.join(document),
                format!(
                    "[Submitted screenshot]({relative})\nLocal-only task evidence; links expire with configured scratch cleanup.\n"
                ),
            )
            .unwrap();
            assert_eq!(
                root.join(&relative).canonicalize().unwrap(),
                destination.canonicalize().unwrap()
            );
        }
        assert!(!root.join("content").exists());
        assert_eq!(fs::read(&smoke).unwrap(), b"independent smoke capture");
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
fn ordinary_chat_preserves_its_existing_image_count_semantics_without_relaxing_guided_limit() {
    let image = original();
    let inputs = vec![reference(&image); 9];
    assert!(GuidedImages::prepare(&inputs).is_err());
    let mut ordinary = PromptImages::default();
    let payload = ordinary.prepare_prompt("", &inputs, None).unwrap();
    assert_eq!(payload["images"].as_array().unwrap().len(), 9);
    assert_eq!(ordinary.source_paths().len(), 9);
    assert_eq!(
        pivan_domain::pi_history::prompt_context::operator_prompt_display_text(
            payload["message"].as_str().unwrap()
        )
        .as_deref(),
        Some("9 images attached")
    );
    drop(ordinary);
    delete_temp_image_attachment(&image.temp_path).unwrap();
}

#[test]
fn ordinary_batches_are_isolated_and_failed_preparation_preserves_older_sources() {
    let original = original();
    let mut first = PromptImages::default();
    let mut second = PromptImages::default();
    let first_payload = first
        .prepare_prompt("first", &[reference(&original)], None)
        .unwrap();
    let second_payload = second
        .prepare_prompt("second", &[reference(&original)], None)
        .unwrap();
    let first_sources = first.source_paths();
    let second_sources = second.source_paths();
    assert_ne!(first_sources, second_sources);
    assert!(!first_payload["message"]
        .as_str()
        .unwrap()
        .contains(&second_sources[0]));
    assert!(!second_payload["message"]
        .as_str()
        .unwrap()
        .contains(&first_sources[0]));
    let missing = PiRpcPromptImageInput {
        temp_path: format!("{}.missing", original.temp_path),
        mime_type: "image/png".into(),
    };
    assert!(first
        .prepare_prompt("partial", &[reference(&original), missing], None)
        .is_err());
    assert_eq!(first.source_paths(), first_sources);
    let traversal = PiRpcPromptImageInput {
        temp_path: format!(
            "{}/../{}/{}",
            Path::new(&original.temp_path).parent().unwrap().display(),
            Path::new(&original.temp_path)
                .parent()
                .unwrap()
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
            Path::new(&original.temp_path)
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
        ),
        mime_type: "image/png".into(),
    };
    assert!(first
        .prepare_prompt("traversal", &[traversal], None)
        .is_err());
    drop(first);
    assert!(!Path::new(&first_sources[0]).exists());
    assert!(Path::new(&second_sources[0]).exists());
    drop(second);
    assert!(!Path::new(&second_sources[0]).exists());
    delete_temp_image_attachment(&original.temp_path).unwrap();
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

#[test]
fn drop_source_error_classification_separates_macos_permission_missing_and_link_failures() {
    use std::io::{Error, ErrorKind};

    for opening_leaf in [false, true] {
        let macos_denied = drop_storage::classify_source_error(
            &Error::from_raw_os_error(libc::EPERM),
            opening_leaf,
        );
        assert_eq!(
            macos_denied,
            "access denied by macOS — allow Pivan in System Settings > Privacy & Security > Files and Folders"
        );
        assert!(!macos_denied.contains("Pi image attachment"));
        assert!(!macos_denied.contains("os error"));

        let posix_denied = drop_storage::classify_source_error(
            &Error::from_raw_os_error(libc::EACCES),
            opening_leaf,
        );
        assert_eq!(
            posix_denied,
            "permission denied — check file permissions or allow Pivan in System Settings > Privacy & Security > Files and Folders"
        );
        assert!(!posix_denied.contains("Pi image attachment"));

        let kind_denied = drop_storage::classify_source_error(
            &Error::new(
                ErrorKind::PermissionDenied,
                "/Users/secret/Downloads/report.pdf",
            ),
            opening_leaf,
        );
        assert!(kind_denied.contains("Privacy & Security > Files and Folders"));
        assert!(!kind_denied.contains("/Users/secret"));
        assert!(!kind_denied.contains("Pi image attachment"));

        for missing in [
            Error::from_raw_os_error(libc::ENOENT),
            Error::from_raw_os_error(libc::ENOTDIR),
            Error::new(ErrorKind::NotFound, "/Users/secret/missing.pdf"),
        ] {
            let reason = drop_storage::classify_source_error(&missing, opening_leaf);
            assert_eq!(reason, "file could not be found");
            assert!(!reason.contains("/Users/secret"));
        }

        assert_eq!(
            drop_storage::classify_source_error(
                &Error::from_raw_os_error(libc::EISDIR),
                opening_leaf
            ),
            "only regular files are supported (no folders or links)"
        );
        assert_eq!(
            drop_storage::classify_source_error(&Error::from_raw_os_error(libc::EIO), opening_leaf),
            "could not read file"
        );
    }

    assert_eq!(
        drop_storage::classify_source_error(&Error::from_raw_os_error(libc::ELOOP), true),
        "only regular files are supported (no folders or links)"
    );
    #[cfg(target_os = "macos")]
    assert_eq!(
        drop_storage::classify_source_error(&Error::from_raw_os_error(libc::EFTYPE), true),
        "only regular files are supported (no folders or links)"
    );
    assert_eq!(
        drop_storage::classify_source_error(&Error::from_raw_os_error(libc::ELOOP), false),
        "could not resolve file path (symbolic link loop)"
    );
}

#[test]
fn chat_drop_temp_root_errors_use_generic_wording_while_image_root_keeps_contract() {
    let fixture = tempfile::tempdir().unwrap();
    let missing_base = fixture.path().join("missing-temp-base");
    let drop_err = match drop_storage::chat_drop_root_in(&missing_base) {
        Ok(_) => panic!("expected missing base failure"),
        Err(error) => error,
    };
    assert_eq!(drop_err, "Temporary attachment storage is unavailable.");
    assert!(!drop_err.contains("Pi image attachment"));
    assert!(!drop_err.contains(fixture.path().to_str().unwrap()));

    let image_err = match TempImageRoot::from_base(&missing_base) {
        Ok(_) => panic!("expected missing image base failure"),
        Err(error) => error,
    };
    assert!(image_err.starts_with("Pi image attachment storage unavailable:"));
}
