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

const SCOPES: [&str; 4] = ["branch", "staged", "unstaged", "untracked"];

fn entries(comparison: &GitComparison) -> impl Iterator<Item = &ComparisonEntry> {
    comparison
        .local_entries
        .iter()
        .chain(&comparison.branch_entries)
}

#[test]
fn every_scope_uses_its_own_new_side_or_deleted_old_side() {
    let dir = fixture();
    let root = dir.path();
    let before = png(2);
    let after = png(3);
    let disk = png(4);
    let path = |scope: &str, status: &str| format!("{scope} {status} [literal].PNG");
    for scope in &SCOPES[..3] {
        for status in ["M", "D"] {
            std::fs::write(root.join(path(scope, status)), &before).unwrap();
        }
    }
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "before images"]);
    let base = run(root, &["rev-parse", "HEAD"]);
    run(root, &["update-ref", "refs/remotes/origin/main", &base]);
    for scope in SCOPES {
        std::fs::write(root.join(path(scope, "A")), &after).unwrap();
        if scope != "untracked" {
            std::fs::write(root.join(path(scope, "M")), &after).unwrap();
            std::fs::remove_file(root.join(path(scope, "D"))).unwrap();
        }
        match scope {
            "branch" | "staged" => {
                run(root, &["add", "-A"]);
                if scope == "branch" {
                    run(root, &["commit", "-m", "branch images"]);
                }
            }
            "unstaged" => {
                run(
                    root,
                    &["--literal-pathspecs", "add", "-N", "--", &path(scope, "A")],
                );
            }
            _ => {}
        }
    }
    for scope in &SCOPES[..2] {
        for status in ["A", "M", "D"] {
            std::fs::write(root.join(path(scope, status)), &disk).unwrap();
        }
    }
    seed(root, Ok(None));
    let reader = reader(root);
    let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    let mut checked = Vec::new();
    for scope in SCOPES {
        for status in ["A", "M", "D"] {
            if scope == "untracked" && status != "A" {
                continue;
            }
            let path = path(scope, status);
            let entry = entries(&comparison)
                .find(|e| e.scope == scope && e.path == path)
                .unwrap_or_else(|| panic!("missing {scope} {path}"));
            let expected = if status == "D" { &before } else { &after };
            let source = match (scope, status) {
                ("branch", "D") => "merge-base",
                ("branch", _) => "feature-head",
                ("staged", "D") => "head",
                ("staged", _) => "index",
                ("unstaged", "D") => "deleted-index",
                _ => "working-tree",
            };
            let value = if status == "A" || (scope == "unstaged" && status == "M") {
                content(&reader, &comparison, entry)
            } else {
                image::content(root, &root.join(&path), &comparison, entry)
            };
            assert_image(value.unwrap(), expected, source);
            if status == "A" {
                checked.push(entry);
            }
        }
    }
    assert!(!CONTENT
        .get_or_init(|| Mutex::new(VecDeque::new()))
        .lock()
        .unwrap()
        .iter()
        .any(|(key, _)| key.contains(&comparison.root)));
    let mut stale = comparison.clone();
    stale.head = "f".repeat(40);
    for entry in checked.iter().filter(|e| e.scope == "branch") {
        assert!(content(&reader, &stale, entry).is_err());
    }
    run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    for entry in checked.iter().filter(|e| e.scope == "branch") {
        assert!(content(&reader, &comparison, entry).is_err());
    }
    run(root, &["update-ref", "refs/remotes/origin/main", &base]);
    run(
        root,
        &["commit", "--allow-empty", "-m", "move feature identity"],
    );
    for entry in checked.iter().filter(|e| e.scope != "branch") {
        assert!(content(&reader, &comparison, entry).is_err());
    }
}

#[test]
fn image_failures_are_previews_not_diff_errors_in_each_scope() {
    let dir = fixture();
    let root = dir.path();
    let invalid = [
        ("oversize", "too-large"),
        ("corrupt", "invalid"),
        ("link", "unreadable"),
    ];
    let path = |scope, kind| root.join(format!("{scope}-{kind}.png"));
    for (kind, _) in invalid {
        std::fs::write(path("unstaged", kind), png(2)).unwrap();
    }
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "tracked images"]);
    for scope in SCOPES {
        std::fs::File::create(path(scope, "oversize"))
            .unwrap()
            .set_len(crate::git_image::MAX_BYTES + 1)
            .unwrap();
        std::fs::write(path(scope, "corrupt"), b"not an image").unwrap();
        let link = path(scope, "link");
        if scope == "unstaged" {
            std::fs::remove_file(&link).unwrap();
        }
        std::os::unix::fs::symlink("missing-target", &link).unwrap();
        if scope == "branch" || scope == "staged" {
            run(root, &["add", "."]);
            if scope == "branch" {
                run(root, &["commit", "-m", "invalid images"]);
            }
        }
    }
    seed(root, Ok(None));
    let reader = reader(root);
    let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    for scope in SCOPES {
        for (kind, reason) in invalid {
            let file = format!("{scope}-{kind}.png");
            let entry = entries(&comparison)
                .find(|e| e.scope == scope && e.path == file)
                .unwrap_or_else(|| panic!("missing {file}"));
            let value = if kind == "link" {
                content(&reader, &comparison, entry)
            } else {
                image::content(root, &root.join(&file), &comparison, entry)
            }
            .unwrap();
            assert!(value.notice.is_none(), "{file}: {value:?}");
            assert!(
                matches!(value.preview.as_ref(), Some(GitImagePreview::Fallback { reason: actual, .. }) if *actual == reason),
                "{file}: {value:?}"
            );
        }
    }
}

#[test]
fn working_missing_nonregular_escape_and_large_valid_raster_are_bounded() {
    let dir = fixture();
    let root = dir.path();
    let mut bytes = png(3);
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
