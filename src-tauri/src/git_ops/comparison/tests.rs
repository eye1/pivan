use super::*;

mod images;

fn run(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_AUTHOR_NAME", "Fixture")
        .env("GIT_AUTHOR_EMAIL", "fixture@example.invalid")
        .env("GIT_COMMITTER_NAME", "Fixture")
        .env("GIT_COMMITTER_EMAIL", "fixture@example.invalid")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}
fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    run(root, &["init", "-b", "main"]);
    std::fs::write(root.join("file.txt"), "base\n").unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "base"]);
    run(
        root,
        &[
            "remote",
            "add",
            "origin",
            "https://github.com/fixture/comparison.git",
        ],
    );
    run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    run(root, &["checkout", "-b", "feature"]);
    std::fs::write(root.join("committed.txt"), "feature\n").unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "feature"]);
    seed(root, Ok(None));
    dir
}
fn seed(root: &Path, fact: Result<Option<(String, String, String)>, String>) {
    seed_outcome(root, fact.map(ProviderTarget::Published));
}
fn seed_outcome(root: &Path, fact: Result<ProviderTarget, String>) {
    let key = format!(
        "{}:fixture/comparison:feature:{}",
        root.canonicalize().unwrap().display(),
        run(root, &["rev-parse", "HEAD"])
    );
    let mut cache = TARGETS
        .get_or_init(|| Mutex::new(VecDeque::new()))
        .lock()
        .unwrap();
    cache.retain(|(previous, _)| previous != &key);
    cache.push_back((key, fact));
}
fn reader(root: &Path) -> NativeDiff<'_> {
    NativeDiff {
        workspace: root,
        worktrees: None,
    }
}
fn snapshot(root: &Path) -> (String, String, Vec<u8>, Vec<u8>) {
    (
        run(root, &["show-ref"]),
        run(root, &["rev-parse", "HEAD"]),
        std::fs::read(root.join(".git/index")).unwrap(),
        std::fs::read(root.join("file.txt")).unwrap(),
    )
}
fn png(width: u32) -> Vec<u8> {
    let mut bytes = std::io::Cursor::new(Vec::new());
    ::image::DynamicImage::new_rgb8(width, 2)
        .write_to(&mut bytes, ::image::ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}

#[test]
fn modified_png_comparison_previews_working_side() {
    let dir = fixture();
    let root = dir.path();
    std::fs::write(root.join("image.png"), png(2)).unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "image"]);
    std::fs::write(root.join("image.png"), png(3)).unwrap();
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
        .find(|entry| entry.path == "image.png")
        .unwrap();
    let value = content(&reader(root), &comparison, entry).unwrap();
    assert_eq!(value.notice, None);
    assert!(matches!(
        value.preview,
        Some(pivan_domain::git_inspection::GitImagePreview::Image {
            source: "working-tree",
            ..
        })
    ));
}

#[test]
fn recorded_qualified_base_resolves_real_unpublished_comparison() {
    let dir = fixture();
    let root = dir.path();
    seed_outcome(
        root,
        bind_provider(
            br#"{"data":{"repository":{"ref":null}}}"#,
            "fixture/comparison",
            "feature",
            &run(root, &["rev-parse", "HEAD"]),
        ),
    );
    let before = snapshot(root);
    let comparison = observe(&reader(root), root.to_str().unwrap(), "origin/main", false).unwrap();
    assert_eq!(comparison.branch_error, None);
    assert_eq!(
        comparison.target.as_ref().unwrap().reference,
        "refs/remotes/origin/main"
    );
    assert_eq!(comparison.branch_entries[0].path, "committed.txt");
    let value = content(&reader(root), &comparison, &comparison.branch_entries[0]).unwrap();
    assert_eq!(value.original.as_deref(), Some(""));
    assert_eq!(value.modified.as_deref(), Some("feature\n"));
    assert_eq!(before, snapshot(root));
}
#[test]
fn recorded_bases_bind_remote_and_provider_fallback_without_guessing() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    let head = run(root, &["rev-parse", "HEAD"]);
    let facts = serde_json::json!({"data":{"repository":{"ref":{"target":{
        "oid": head, "associatedPullRequests":{"pageInfo":{"hasNextPage":false},
        "nodes":[{"state":"MERGED"},{"state":"CLOSED"}]}
    }}}}});
    seed_outcome(
        root,
        bind_provider(
            &serde_json::to_vec(&facts).unwrap(),
            "fixture/comparison",
            "feature",
            &head,
        ),
    );
    let get = |base: &str| observe(&reader, root.to_str().unwrap(), base, false).unwrap();
    let merged = get("origin/main");
    assert_eq!(
        merged.target.as_ref().unwrap().reference,
        "refs/remotes/origin/main"
    );
    assert_eq!(
        merged.target.as_ref().unwrap().source,
        "Recorded base (no open PR)"
    );
    assert_eq!(merged.branch_entries[0].path, "committed.txt");
    assert_eq!(
        content(&reader, &merged, &merged.branch_entries[0])
            .unwrap()
            .modified
            .as_deref(),
        Some("feature\n")
    );
    assert!(get("main").target.is_some());
    run(
        root,
        &[
            "update-ref",
            "refs/remotes/origin/release/2026",
            "origin/main",
        ],
    );
    assert!(get("release/2026").target.is_some());
    assert!(get("origin/release/2026").target.is_some());
    run(
        root,
        &[
            "remote",
            "add",
            "second",
            "https://github.com/fixture/comparison.git",
        ],
    );
    run(
        root,
        &["update-ref", "refs/remotes/second/main", "origin/main"],
    );
    assert!(get("main").branch_error.is_some());
    assert_eq!(
        get("second/main").target.unwrap().reference,
        "refs/remotes/second/main"
    );
    run(
        root,
        &[
            "remote",
            "add",
            "wrong",
            "https://github.com/other/repo.git",
        ],
    );
    run(
        root,
        &["update-ref", "refs/remotes/wrong/main", "origin/main"],
    );
    assert!(get("wrong/main").branch_error.is_some());
    run(root, &["branch", "missing", "HEAD"]);
    assert!(get("origin/missing").branch_error.is_some());
    run(
        root,
        &[
            "update-ref",
            "refs/remotes/origin/origin/main",
            "origin/main",
        ],
    );
    assert!(get("origin/main").branch_error.is_some());
    assert!(get("").branch_error.is_some());
    assert!(get("origin/../main").branch_error.is_some());
    seed(
        root,
        Ok(Some((
            "fixture/comparison".into(),
            "origin/main".into(),
            "PR #7".into(),
        ))),
    );
    assert_eq!(
        get("ignored").target.unwrap().reference,
        "refs/remotes/origin/origin/main"
    );
    seed(root, Err("Provider unavailable".into()));
    std::fs::write(root.join("file.txt"), "local\n").unwrap();
    let unavailable = get("origin/main");
    assert!(unavailable
        .branch_error
        .unwrap()
        .contains("Provider unavailable"));
    assert_eq!(unavailable.local_entries.len(), 1);
}
#[test]
fn qualified_base_can_prove_valid_empty() {
    let dir = fixture();
    let root = dir.path();
    run(root, &["reset", "--hard", "origin/main"]);
    seed(root, Ok(None));
    let comparison = observe(&reader(root), root.to_str().unwrap(), "origin/main", false).unwrap();
    assert!(comparison.target.is_some());
    assert!(comparison.branch_error.is_none());
    assert!(comparison.branch_entries.is_empty());
}
#[test]
fn unpublished_local_base_is_not_no_pr_and_keeps_metadata_and_nonmutation_bounds() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    run(root, &["reset", "--hard", "origin/main"]);
    std::fs::write(root.join("file.txt"), "local edit\n").unwrap();
    let absent = || {
        bind_provider(
            br#"{"data":{"repository":{"ref":null}}}"#,
            "fixture/comparison",
            "feature",
            &run(root, &["rev-parse", "HEAD"]),
        )
    };
    seed_outcome(root, absent());
    let before = snapshot(root);
    let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert!(comparison.branch_entries.is_empty());
    assert_eq!(comparison.local_entries.len(), 1);
    let target = comparison.target.unwrap();
    assert_eq!(target.source, "Recorded base · unpublished branch");
    assert!(!target.confirmed);
    assert!(comparison.metadata_paths.contains(
        &root
            .canonicalize()
            .unwrap()
            .join(".git/index")
            .display()
            .to_string()
    ));
    assert_eq!(before, snapshot(root));
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "local implementation"]);
    seed_outcome(root, absent());
    let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert_eq!(comparison.branch_entries.len(), 1);
    run(
        root,
        &[
            "remote",
            "add",
            "duplicate",
            "https://github.com/fixture/comparison.git",
        ],
    );
    run(root, &["update-ref", "refs/remotes/duplicate/main", "HEAD"]);
    assert!(observe(&reader, root.to_str().unwrap(), "main", false)
        .unwrap()
        .branch_error
        .unwrap()
        .contains("ambiguous"));
}
#[test]
fn stale_stat_diff_preserves_physical_index_and_intentional_writes() {
    use std::os::unix::fs::MetadataExt;
    let dir = fixture();
    let root = dir.path();
    run(root, &["config", "diff.autoRefreshIndex", "true"]);
    let index = root.join(".git/index");
    let before = snapshot(root);
    let metadata = std::fs::metadata(&index).unwrap();
    let file = std::fs::File::open(root.join("file.txt")).unwrap();
    let stale = file.metadata().unwrap().modified().unwrap() - Duration::from_secs(2);
    file.set_times(std::fs::FileTimes::new().set_modified(stale))
        .unwrap();
    assert!(git(root, &["diff", "--", "file.txt"]).unwrap().is_empty());
    let after = std::fs::metadata(&index).unwrap();
    assert_eq!(
        (metadata.ino(), metadata.mtime(), metadata.mtime_nsec()),
        (after.ino(), after.mtime(), after.mtime_nsec())
    );
    assert_eq!(before, snapshot(root));
    std::fs::write(root.join("file.txt"), "intentional\n").unwrap();
    run(root, &["add", "file.txt"]);
    assert_ne!(before.2, std::fs::read(&index).unwrap());
    std::fs::write(root.join(".git/index.lock"), "held").unwrap();
    let refused = crate::managed_git_tools::command("git")
        .arg("-C")
        .arg(root)
        .args(["add", "file.txt"])
        .output()
        .unwrap();
    assert!(!refused.status.success());
    assert_eq!(
        std::fs::read(root.join(".git/index.lock")).unwrap(),
        b"held"
    );
}
#[test]
fn comparison_topology_staging_cache_and_nonmutation_story() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    run(root, &["checkout", "main"]);
    std::fs::write(root.join("target-only.txt"), "target\n").unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "target only"]);
    run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    run(root, &["checkout", "feature"]);
    let before = snapshot(root);
    let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert!(comparison.branch_error.is_none());
    assert_eq!(comparison.branch_entries.len(), 1);
    assert_eq!(comparison.branch_entries[0].path, "committed.txt");
    assert!(comparison.local_entries.is_empty());
    let first = content(&reader, &comparison, &comparison.branch_entries[0]).unwrap();
    assert_eq!(first.original.as_deref(), Some(""));
    assert_eq!(first.modified.as_deref(), Some("feature\n"));
    let reused = content(&reader, &comparison, &comparison.branch_entries[0]).unwrap();
    assert_eq!(first.modified, reused.modified);
    assert_eq!(before, snapshot(root));
    std::fs::write(root.join("file.txt"), "staged\n").unwrap();
    run(root, &["add", "file.txt"]);
    std::fs::write(root.join("file.txt"), "base\n").unwrap();
    std::fs::write(root.join("new file.txt"), "new\n").unwrap();
    let before = snapshot(root);
    let local = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert_eq!(local.local_entries.len(), 3);
    let staged = local
        .local_entries
        .iter()
        .find(|e| e.scope == "staged")
        .unwrap();
    let unstaged = local
        .local_entries
        .iter()
        .find(|e| e.scope == "unstaged")
        .unwrap();
    let result = content(&reader, &local, staged).unwrap();
    assert_eq!(result.original.as_deref(), Some("base\n"));
    assert_eq!(result.modified.as_deref(), Some("staged\n"));
    let result = content(&reader, &local, unstaged).unwrap();
    assert_eq!(result.original.as_deref(), Some("staged\n"));
    assert_eq!(result.modified.as_deref(), Some("base\n"));
    assert_eq!(before, snapshot(root));
    run(root, &["restore", "--staged", "file.txt"]);
    run(root, &["merge", "origin/main", "--no-edit"]);
    seed(root, Ok(None));
    let merged = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert_ne!(comparison.head, merged.head);
    assert_eq!(merged.branch_entries.len(), 1);
    assert!(content(&reader, &comparison, &comparison.branch_entries[0]).is_err());
}
#[test]
fn rename_binary_limits_rebase_and_unrelated_history() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    let original_head = run(root, &["rev-parse", "HEAD"]);
    run(root, &["checkout", "main"]);
    std::fs::write(root.join("target-only.txt"), "target").unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "advance target"]);
    run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    run(root, &["checkout", "feature"]);
    run(root, &["rebase", "origin/main"]);
    assert_ne!(original_head, run(root, &["rev-parse", "HEAD"]));
    run(root, &["mv", "file.txt", "renamed.txt"]);
    std::fs::write(root.join("binary.dat"), b"a\0b").unwrap();
    std::fs::write(root.join("large.txt"), vec![b'x'; BYTE_LIMIT + 1]).unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "rename and binary"]);
    seed(root, Ok(None));
    let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert!(!comparison
        .branch_entries
        .iter()
        .any(|e| e.path == "target-only.txt"));
    let rename = comparison
        .branch_entries
        .iter()
        .find(|e| e.path == "renamed.txt")
        .unwrap();
    assert_eq!(rename.old_path.as_deref(), Some("file.txt"));
    let rendered = content(&reader, &comparison, rename).unwrap();
    assert_eq!(rendered.original, rendered.modified);
    for path in ["binary.dat", "large.txt"] {
        let entry = comparison
            .branch_entries
            .iter()
            .find(|e| e.path == path)
            .unwrap();
        let rendered = content(&reader, &comparison, entry).unwrap();
        if path == "binary.dat" {
            assert!(matches!(
                rendered.preview,
                Some(pivan_domain::git_inspection::GitImagePreview::Fallback {
                    reason: "unsupported",
                    ..
                })
            ));
            assert!(rendered.notice.is_none());
        } else {
            assert!(rendered.notice.is_some());
        }
        assert!(rendered.modified.is_none());
    }
    run(root, &["checkout", "--orphan", "unrelated"]);
    run(root, &["commit", "--allow-empty", "-m", "unrelated root"]);
    run(
        root,
        &["update-ref", "refs/remotes/origin/unrelated", "HEAD"],
    );
    run(root, &["checkout", "feature"]);
    let unavailable = observe(&reader, root.to_str().unwrap(), "unrelated", false).unwrap();
    assert!(unavailable
        .branch_error
        .unwrap()
        .contains("Merge-base unavailable"));
    let escape = ComparisonEntry {
        path: "../escape".into(),
        ..rename.clone()
    };
    assert!(content(&reader, &comparison, &escape).is_err());
}
#[test]
fn local_parts_and_selected_path_checks_preserve_bytes_without_provider_dependency() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    std::fs::write(root.join("file.txt"), "same length one\n").unwrap();
    seed(root, Err("Provider unavailable".into()));
    let local = observe_part(&reader, root.to_str().unwrap(), "main", false, "local").unwrap();
    assert!(local.target.is_none());
    assert_eq!(
        local.branch_error.as_deref(),
        Some("Branch validation pending")
    );
    let entry = local
        .local_entries
        .iter()
        .find(|e| e.path == "file.txt")
        .unwrap();
    PROCESS_COUNT.with(|count| count.set(0));
    let first = content(&reader, &local, entry).unwrap();
    assert_eq!(first.modified.as_deref(), Some("same length one\n"));
    assert_eq!(
        PROCESS_COUNT.with(|count| count.get()),
        4,
        "one identity + selected diff + blob + final identity (root admission independent)"
    );
    std::fs::write(root.join("file.txt"), "same length two\n").unwrap();
    let second = content(&reader, &local, entry).unwrap();
    assert_eq!(second.modified.as_deref(), Some("same length two\n"));
    let branch = observe_part(&reader, root.to_str().unwrap(), "main", false, "branch").unwrap();
    assert!(branch.local_entries.is_empty());
    assert_eq!(branch.branch_error.as_deref(), Some("Provider unavailable"));
    run(root, &["mv", "file.txt", "renamed [literal].txt"]);
    let next = observe_part(&reader, root.to_str().unwrap(), "main", false, "local").unwrap();
    for entry in &next.local_entries {
        assert!(selected_local_entry(root, entry).unwrap());
    }
    assert!(content(&reader, &local, entry).is_err());
    assert!(observe_part(&reader, root.to_str().unwrap(), "main", false, "unknown").is_err());
}
#[test]
fn immutable_aba_reuses_only_native_pinned_proof_with_fresh_ref_and_path_checks() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    std::fs::write(root.join("second.txt"), "other feature\n").unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "second file"]);
    seed(root, Ok(None));
    let observation = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    let a = &observation.branch_entries[0];
    let b = &observation.branch_entries[1];
    let first = content(&reader, &observation, a).unwrap();
    content(&reader, &observation, b).unwrap();
    PROCESS_COUNT.with(|count| count.set(0));
    let returned = content(&reader, &observation, a).unwrap();
    assert_eq!(first.original, returned.original);
    assert_eq!(first.modified, returned.modified);
    assert_eq!(
        PROCESS_COUNT.with(|count| count.get()),
        5,
        "cached bytes/proof still require fresh identities, ref syntax and before/after target ref"
    );
    let mut forged = observation.clone();
    forged.target.as_mut().unwrap().merge_base = observation.head.clone();
    assert!(content(&reader, &forged, a).unwrap().notice.is_some());
    let mut escape = a.clone();
    escape.path = "../escape".into();
    assert!(content(&reader, &observation, &escape).is_err());
    run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    assert!(content(&reader, &observation, a).is_err());
}
#[test]
fn native_retention_caps_bytes_and_bypasses_oversized_pairs_without_losing_reads() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    for name in ["large-a.txt", "large-b.txt", "large-c.txt"] {
        std::fs::write(root.join(name), vec![b'x'; 200_000]).unwrap();
    }
    std::fs::write(root.join("oversized.txt"), vec![b'z'; 300_000]).unwrap();
    run(root, &["add", "."]);
    run(root, &["commit", "-m", "bounded content"]);
    seed(root, Ok(None));
    let observation = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    for entry in observation
        .branch_entries
        .iter()
        .filter(|e| e.path.starts_with("large-"))
    {
        assert_eq!(
            content(&reader, &observation, entry)
                .unwrap()
                .modified
                .unwrap()
                .len(),
            200_000
        );
    }
    let retained = || {
        CONTENT
            .get()
            .unwrap()
            .lock()
            .unwrap()
            .iter()
            .filter(|(key, _)| key.contains(root.to_str().unwrap()))
            .count()
    };
    assert_eq!(retained(), 2);
    let entry = observation
        .branch_entries
        .iter()
        .find(|e| e.path == "oversized.txt")
        .unwrap();
    assert_eq!(
        content(&reader, &observation, entry)
            .unwrap()
            .modified
            .unwrap()
            .len(),
        300_000
    );
    assert_eq!(retained(), 2, "oversize bypass must not evict useful pairs");
}
#[test]
fn batched_remote_identity_honors_git_url_rewrites_and_ambiguity() {
    let dir = fixture();
    let root = dir.path();
    run(
        root,
        &[
            "config",
            "url.https://github.com/.insteadOf",
            "fixture-prefix:",
        ],
    );
    run(
        root,
        &[
            "remote",
            "set-url",
            "origin",
            "fixture-prefix:fixture/comparison.git",
        ],
    );
    assert_eq!(
        repositories(root).unwrap(),
        vec![("origin".into(), "fixture/comparison".into())]
    );
    let comparison = observe(&reader(root), root.to_str().unwrap(), "main", false).unwrap();
    assert!(comparison.branch_error.is_none());
    run(
        root,
        &[
            "remote",
            "add",
            "other",
            "https://github.com/fixture/comparison.git",
        ],
    );
    run(root, &["update-ref", "refs/remotes/other/main", "HEAD"]);
    assert!(
        observe(&reader(root), root.to_str().unwrap(), "main", false)
            .unwrap()
            .branch_error
            .unwrap()
            .contains("ambiguous")
    );
}
#[test]
fn missing_target_detached_unborn_and_admission_remain_honest() {
    let dir = fixture();
    let root = dir.path();
    let reader = reader(root);
    let result = observe(&reader, root.to_str().unwrap(), "missing", false).unwrap();
    assert!(result.target.is_none());
    assert!(result.branch_error.is_some());
    seed(root, Err("Provider unavailable".into()));
    let result = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert!(result
        .branch_error
        .unwrap()
        .contains("Provider unavailable"));
    run(root, &["checkout", "--detach"]);
    let result = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
    assert!(result.branch_error.unwrap().contains("Detached"));
    let outside = tempfile::tempdir().unwrap();
    assert!(observe(&reader, outside.path().to_str().unwrap(), "main", false).is_err());
    let unborn = tempfile::tempdir().unwrap();
    run(unborn.path(), &["init", "-b", "main"]);
    std::fs::write(unborn.path().join("new.txt"), "new").unwrap();
    let result = observe(
        &self::reader(unborn.path()),
        unborn.path().to_str().unwrap(),
        "main",
        false,
    )
    .unwrap();
    assert!(result.branch_error.is_some());
    assert_eq!(result.local_entries.len(), 1);
}
