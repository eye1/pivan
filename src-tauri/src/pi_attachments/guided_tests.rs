use super::*;
use sha2::{Digest, Sha256};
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
    // Deterministic fixture performs the prompt's retention recipe, not model execution
    // or the CLI resolver. Native staging/cleanup does not enforce task retention.
    for (task, id) in [("T0001-first", "T0001"), ("T0002-second", "T0002")] {
        let root = workspace.path().join("epics/E0001-demo").join(task);
        fs::create_dir_all(&root).unwrap();
        let scratch = workspace.path().join("tmp/E0001").join(id);
        let artifacts = workspace.path().join("artifacts/E0001").join(id);
        fs::create_dir_all(artifacts.join("input-images")).unwrap();
        fs::create_dir_all(scratch.join("screenshots")).unwrap();
        let smoke = scratch.join("screenshots/submitted-01.png");
        fs::write(&smoke, b"independent smoke capture").unwrap();
        let destination = artifacts.join("input-images/submitted-01.png");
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
        let retained = fs::read(&destination).unwrap();
        assert_eq!(retained.len() as u64, staged.byte_size);
        assert_eq!(Sha256::digest(&retained), Sha256::digest(&bytes));
        assert_eq!(retained, bytes);
        assert!(fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .is_err());
        // Same-byte collision is idempotent; different bytes must remain untouched.
        assert_eq!(fs::read(&destination).unwrap(), bytes);
        let collision = artifacts.join("input-images/submitted-02.png");
        fs::write(&collision, b"existing unrelated image").unwrap();
        assert!(fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&collision)
            .is_err());
        assert_ne!(fs::read(&collision).unwrap(), bytes);
        assert_eq!(fs::read(&collision).unwrap(), b"existing unrelated image");
        let relative = format!("../../../artifacts/E0001/{id}/input-images/submitted-01.png");
        for document in ["checklist.md", "tech-spec.md"] {
            fs::write(
                root.join(document),
                format!(
                    "[Submitted screenshot]({relative})\nRetained local-only artifacts; not protected by Git sync.\n"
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
    let payload = ordinary.prepare_prompt("", &inputs).unwrap();
    assert_eq!(payload["images"].as_array().unwrap().len(), 9);
    assert_eq!(ordinary.source_paths().len(), 9);
    assert_eq!(
        pivan_domain::pi_history::attachments::image_prompt_display_text(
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
        .prepare_prompt("first", &[reference(&original)])
        .unwrap();
    let second_payload = second
        .prepare_prompt("second", &[reference(&original)])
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
        .prepare_prompt("partial", &[reference(&original), missing])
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
    assert!(first.prepare_prompt("traversal", &[traversal]).is_err());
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
