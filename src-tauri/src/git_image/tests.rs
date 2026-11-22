use super::*;

fn fixture(format: ImageFormat) -> Vec<u8> {
    let mut output = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(3, 2)
        .write_to(&mut output, format)
        .unwrap();
    output.into_inner()
}

fn git(repo: &Path, args: &[&str]) {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn assert_image(
    preview: GitImagePreview,
    bytes: &[u8],
    format: ImageFormat,
    expected_source: &str,
) {
    match preview {
        GitImagePreview::Image { source, mime, data } => {
            assert_eq!(source, expected_source);
            assert_eq!(mime, format.to_mime_type());
            assert_eq!(
                base64::engine::general_purpose::STANDARD
                    .decode(data)
                    .unwrap(),
                bytes
            );
        }
        other => panic!("Expected image: {other:?}"),
    }
}

#[test]
fn raster_formats_saved_and_deleted_head_preserve_exact_bytes() {
    let root = tempfile::tempdir().unwrap();
    git(root.path(), &["init"]);
    for (format, extension) in [
        (ImageFormat::Png, "PNG"),
        (ImageFormat::Jpeg, "jpeg"),
        (ImageFormat::Gif, "gif"),
        (ImageFormat::WebP, "webp"),
        (ImageFormat::Bmp, "bmp"),
    ] {
        let path = root
            .path()
            .join(format!("image space ' punctuation.{extension}"));
        let bytes = fixture(format);
        fs::write(&path, &bytes).unwrap();
        let load = || read_from_roots(root.path(), None, path.to_str().unwrap()).unwrap();
        assert_image(load(), &bytes, format, "working-tree");
        git(root.path(), &["add", "."]);
        git(
            root.path(),
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-m",
                "image",
            ],
        );
        fs::write(&path, b"<svg>not a raster</svg>").unwrap();
        assert!(matches!(
            load(),
            GitImagePreview::Fallback {
                reason: "invalid",
                ..
            }
        ));
        fs::remove_file(&path).unwrap();
        let head = fs::read(root.path().join(".git/HEAD")).unwrap();
        let index = fs::read(root.path().join(".git/index")).unwrap();
        assert_image(load(), &bytes, format, "head");
        assert_eq!(fs::read(root.path().join(".git/HEAD")).unwrap(), head);
        assert_eq!(fs::read(root.path().join(".git/index")).unwrap(), index);
        assert!(!path.exists());
    }
}

#[test]
fn missing_unborn_corrupt_and_limits_are_explicit() {
    let root = tempfile::tempdir().unwrap();
    git(root.path(), &["init"]);
    let path = root.path().join("absent.png");
    assert!(matches!(
        read_from_roots(root.path(), None, path.to_str().unwrap()).unwrap(),
        GitImagePreview::Fallback {
            reason: "missing",
            ..
        }
    ));
    for bytes in [
        Vec::new(),
        b"<svg/>".to_vec(),
        fixture(ImageFormat::Png)[..24].to_vec(),
    ] {
        assert!(matches!(
            validate_image(&bytes, "working-tree"),
            GitImagePreview::Fallback {
                reason: "invalid",
                ..
            }
        ));
    }
    let file = File::create(&path).unwrap();
    file.set_len(MAX_BYTES + 1).unwrap();
    assert!(matches!(
        read_from_roots(root.path(), None, path.to_str().unwrap()).unwrap(),
        GitImagePreview::Fallback {
            reason: "too-large",
            ..
        }
    ));
    let mut huge = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(MAX_DIMENSION + 1, 1)
        .write_to(&mut huge, ImageFormat::Png)
        .unwrap();
    assert!(matches!(
        validate_image(huge.get_ref(), "working-tree"),
        GitImagePreview::Fallback {
            reason: "too-large",
            ..
        }
    ));
    assert_eq!(
        bounded_read(Cursor::new(vec![0; 100]), 10).unwrap().len(),
        11
    );
}

#[test]
fn authorized_worktree_and_outside_traversal() {
    let workspace = tempfile::tempdir().unwrap();
    let worktrees = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    git(worktrees.path(), &["init"]);
    let path = worktrees.path().join("image.png");
    let bytes = fixture(ImageFormat::Png);
    fs::write(&path, &bytes).unwrap();
    assert_image(
        read_from_roots(
            workspace.path(),
            Some(worktrees.path()),
            path.to_str().unwrap(),
        )
        .unwrap(),
        &bytes,
        ImageFormat::Png,
        "working-tree",
    );
    assert!(read_from_roots(workspace.path(), None, path.to_str().unwrap()).is_err());
    assert!(read_from_roots(workspace.path(), None, "../absent.png").is_err());
    #[cfg(unix)]
    {
        let target = outside.path().join("outside.png");
        fs::write(&target, &bytes).unwrap();
        let link = worktrees.path().join("link.png");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(read_from_roots(
            workspace.path(),
            Some(worktrees.path()),
            link.to_str().unwrap()
        )
        .is_err());
        fs::remove_file(target).unwrap();
        assert!(matches!(
            read_from_roots(
                workspace.path(),
                Some(worktrees.path()),
                link.to_str().unwrap()
            )
            .unwrap(),
            GitImagePreview::Fallback {
                reason: "unreadable",
                ..
            }
        ));
    }
}
