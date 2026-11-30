use super::*;
use base64::Engine;
use pivan_domain::git_inspection::GitImagePreview;

fn assert_image(value: ComparisonContent, bytes: &[u8], expected_source: &str) {
    assert!(value.original.is_none() && value.modified.is_none() && value.notice.is_none());
    match value.preview.unwrap() {
        GitImagePreview::Image { source, mime, data } => {
            assert_eq!(source, expected_source);
            assert_eq!(mime, "image/png");
            assert_eq!(
                base64::engine::general_purpose::STANDARD
                    .decode(data)
                    .unwrap(),
                bytes
            );
        }
        other => panic!("Expected image, got {other:?}"),
    }
}

#[test]
fn every_scope_uses_its_own_new_side_or_deleted_old_side() {
    for scope in ["branch", "staged", "unstaged", "untracked"] {
        for status in ["A", "M", "D"] {
            // Untracked has only a new side; modified/deleted are not Git states.
            if scope == "untracked" && status != "A" {
                continue;
            }
            let dir = fixture();
            let root = dir.path();
            let path = "image space [literal].PNG";
            let before = png(2);
            let after = png(3);
            let disk = png(4);
            if status != "A" {
                std::fs::write(root.join(path), &before).unwrap();
            }
            run(root, &["add", "."]);
            run(root, &["commit", "--allow-empty", "-m", "before image"]);
            run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
            if status == "D" {
                std::fs::remove_file(root.join(path)).unwrap();
            } else {
                std::fs::write(root.join(path), &after).unwrap();
            }
            if scope == "unstaged" && status == "A" {
                run(root, &["add", "-N", "--", path]);
            }
            if scope == "staged" || scope == "branch" {
                run(root, &["add", "."]);
                if scope == "branch" {
                    run(root, &["commit", "-m", "after image"]);
                }
                // Do not accidentally show a working file in staged/branch comparisons.
                std::fs::write(root.join(path), &disk).unwrap();
            }
            seed(root, Ok(None));
            let comparison = observe(&reader(root), root.to_str().unwrap(), "main", false).unwrap();
            let entry = comparison
                .local_entries
                .iter()
                .chain(&comparison.branch_entries)
                .find(|e| e.scope == scope && e.path == path)
                .unwrap();
            let expected = if status == "D" { &before } else { &after };
            let source = match (scope, status) {
                ("branch", "D") => "merge-base",
                ("branch", _) => "feature-head",
                ("staged", "D") => "head",
                ("staged", _) => "index",
                ("unstaged", "D") => "deleted-index",
                _ => "working-tree",
            };
            let value = content(&reader(root), &comparison, entry).unwrap();
            assert_image(value, expected, source);
            if scope == "branch" {
                let cache = CONTENT
                    .get_or_init(|| Mutex::new(VecDeque::new()))
                    .lock()
                    .unwrap();
                assert!(!cache
                    .iter()
                    .any(|(key, _)| key.contains(root.to_str().unwrap())));
                drop(cache);
                let mut stale = comparison.clone();
                stale.head = "f".repeat(40);
                assert!(content(&reader(root), &stale, entry).is_err());
                run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
                assert!(content(&reader(root), &comparison, entry).is_err());
            } else {
                run(root, &["add", "."]);
                run(
                    root,
                    &["commit", "--allow-empty", "-m", "move feature identity"],
                );
                assert!(content(&reader(root), &comparison, entry).is_err());
            }
        }
    }
}

#[test]
fn image_failures_are_previews_not_diff_errors_in_each_scope() {
    for scope in ["branch", "staged", "unstaged", "untracked"] {
        let dir = fixture();
        let root = dir.path();
        // For unstaged, keep the baseline tracked before replacing its bytes.
        for path in ["oversize.png", "corrupt.png", "link.png"] {
            if scope == "unstaged" {
                std::fs::write(root.join(path), png(2)).unwrap();
            }
        }
        if scope == "unstaged" {
            run(root, &["add", "."]);
            run(root, &["commit", "-m", "tracked images"]);
        }
        let large = std::fs::File::create(root.join("oversize.png")).unwrap();
        large.set_len(crate::git_image::MAX_BYTES + 1).unwrap();
        std::fs::write(root.join("corrupt.png"), b"not an image").unwrap();
        #[cfg(unix)]
        {
            let _ = std::fs::remove_file(root.join("link.png"));
            std::os::unix::fs::symlink("missing-target", root.join("link.png")).unwrap();
        }
        if scope == "staged" || scope == "branch" {
            run(root, &["add", "."]);
            if scope == "branch" {
                run(root, &["commit", "-m", "invalid images"]);
            }
        }
        seed(root, Ok(None));
        let comparison = observe(&reader(root), root.to_str().unwrap(), "main", false).unwrap();
        for (path, reason) in [
            ("oversize.png", "too-large"),
            ("corrupt.png", "invalid"),
            ("link.png", "unreadable"),
        ] {
            let entry = comparison
                .local_entries
                .iter()
                .chain(&comparison.branch_entries)
                .find(|e| e.scope == scope && e.path == path)
                .unwrap();
            let value = content(&reader(root), &comparison, entry).unwrap();
            assert!(value.notice.is_none(), "{scope}: {value:?}");
            assert!(
                matches!(value.preview.as_ref(), Some(GitImagePreview::Fallback { reason: actual, .. }) if *actual == reason),
                "{scope}: {value:?}"
            );
        }
    }
}

#[test]
fn working_missing_nonregular_escape_and_large_valid_raster_are_bounded() {
    let dir = fixture();
    let root = dir.path();
    let mut bytes = png(3);
    // Valid PNG with trailing data, above the text limit but below image limit.
    bytes.resize(BYTE_LIMIT + 100, 0);
    std::fs::write(root.join("large-valid.png"), &bytes).unwrap();
    let comparison = observe_part(
        &reader(root),
        root.to_str().unwrap(),
        "main",
        false,
        "local",
    )
    .unwrap();
    let entry = comparison
        .local_entries
        .iter()
        .find(|e| e.path == "large-valid.png")
        .unwrap();
    assert_image(
        content(&reader(root), &comparison, entry).unwrap(),
        &bytes,
        "working-tree",
    );
    for (file, reason) in [
        (root.join("missing.png"), "missing"),
        (root.to_path_buf(), "unreadable"),
    ] {
        let value = image::content(root, &file, &comparison, entry).unwrap();
        assert!(
            matches!(value.preview, Some(GitImagePreview::Fallback { reason: actual, .. }) if actual == reason)
        );
    }
    let escape = ComparisonEntry {
        path: "../outside.png".into(),
        ..entry.clone()
    };
    assert!(content(&reader(root), &comparison, &escape).is_err());
}
