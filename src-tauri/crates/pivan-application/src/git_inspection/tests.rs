use super::*;
use pivan_domain::git_inspection::fallback;
fn json(text: &str) -> serde_json::Value {
    serde_json::from_str(text).unwrap()
}

struct Observations {
    status: String,
    upstream: Option<String>,
    branch: Result<Option<String>, String>,
    head: Result<Option<Vec<u8>>, String>,
    invalid_path: bool,
    working: Option<Vec<u8>>,
}
impl Default for Observations {
    fn default() -> Self {
        Self {
            status: String::new(),
            upstream: None,
            branch: Ok(Some("main".into())),
            head: Ok(None),
            invalid_path: false,
            working: None,
        }
    }
}
impl GitStatusRead for Observations {
    fn branch_status(&self, _: &Path) -> Result<String, String> {
        Ok(self.status.clone())
    }
    fn branch(&self, _: &Path) -> Result<Option<String>, String> {
        self.branch.clone()
    }
    fn upstream(&self, _: &Path) -> Option<String> {
        self.upstream.clone()
    }
    fn ahead_behind(&self, _: &Path) -> Result<(Option<u32>, Option<u32>), String> {
        assert!(
            self.upstream.is_some(),
            "absent upstream must not query divergence"
        );
        Ok((Some(1), Some(2)))
    }
}
impl GitPaths for Observations {
    fn admit(&self, requested: &str) -> Result<PathBuf, String> {
        if self.invalid_path {
            Err("outside allowed roots".into())
        } else {
            Ok(PathBuf::from(requested))
        }
    }
    fn root(&self, _: &Path) -> Result<Option<PathBuf>, String> {
        assert!(!self.invalid_path, "rejected request must not reach Git");
        Ok(Some(PathBuf::from("/repo")))
    }
}
impl GitDiffRead for Observations {
    fn canonical_root(&self, root: PathBuf) -> PathBuf {
        root
    }
    fn head_bytes(&self, _: &Path, _: &Path, spec: &str) -> Result<Option<Vec<u8>>, String> {
        assert_eq!(spec, "HEAD:deleted.txt");
        self.head.clone()
    }
    fn regular_file(&self, _: &Path) -> bool {
        self.working.is_some()
    }
    fn directory(&self, _: &Path) -> bool {
        false
    }
    fn size(&self, _: &Path) -> u64 {
        self.working.as_ref().map_or(0, |bytes| bytes.len() as u64)
    }
    fn bytes(&self, _: &Path) -> Result<Vec<u8>, String> {
        self.working.clone().ok_or("missing".into())
    }
    fn origin(&self, _: &Path) -> Result<String, String> {
        Ok("git@github.com:owner/repo.git".into())
    }
    fn branch(&self, _: &Path) -> Result<Option<String>, String> {
        self.branch.clone()
    }
}
impl GitImageRead for Observations {
    fn working_image(&self, _: &Path) -> Result<Option<ImageBytes>, String> {
        Ok(self.working.clone().map(ImageBytes::Bytes))
    }
    fn head_image(&self, _: &Path, _: &Path) -> Result<ImageBytes, String> {
        assert!(
            self.working.is_none(),
            "existing image must not substitute HEAD"
        );
        Ok(match self.head.clone()? {
            Some(bytes) => ImageBytes::Bytes(bytes),
            None => ImageBytes::Fallback(fallback(
                "missing",
                "Image is missing from the working tree and HEAD.",
            )),
        })
    }
    fn render(&self, bytes: &[u8], source: &'static str) -> GitImagePreview {
        GitImagePreview::Image {
            source,
            mime: "image/png",
            data: String::from_utf8(bytes.to_vec()).unwrap(),
        }
    }
}
fn candidate(kind: GitRootKind) -> GitRepoCandidate {
    GitRepoCandidate {
        repo_root: PathBuf::from("/repo"),
        display_name: "repo".into(),
        root_kind: kind,
        repo_name: Some("repo".into()),
        worktree_name: None,
        display_prefix: None,
    }
}

#[test]
fn status_wire_and_inventory_failure_semantics() {
    let mut observations = Observations::default();
    let mut root = candidate(GitRootKind::HarnessControl);
    let status = inspect_candidate(&observations, &root, true)
        .unwrap()
        .unwrap();
    assert_eq!(
        serde_json::to_value(status).unwrap(),
        json(
            r#"{
            "repoRoot":"/repo", "displayName":"repo", "rootKind":"harness-control", "rootKindLabel":"Harness control root",
            "repoName":"repo", "worktreeName":null, "branch":"main", "upstream":null, "aheadBy":null, "behindBy":null, "files":[]
        }"#
        )
    );
    assert!(inspect_candidate(&observations, &root, false)
        .unwrap()
        .is_none());
    observations.upstream = Some("origin/main".into());
    assert!(inspect_candidate(&observations, &root, false)
        .unwrap()
        .is_some());
    root.root_kind = GitRootKind::CanonicalClone;
    assert!(inspect_candidate(&observations, &root, false)
        .unwrap()
        .is_none());
    observations.branch = Err("Git unavailable".into());
    assert_eq!(
        inspect_candidate(&observations, &root, true).unwrap_err(),
        "Git status unavailable for /repo: Git unavailable"
    );
    assert!(inspect_candidate(&observations, &root, false)
        .unwrap()
        .is_none());
}

#[test]
fn head_missing_binary_failure_and_admission_outcomes() {
    let mut observations = Observations::default();
    assert_eq!(read_head(&observations, "/repo/deleted.txt").unwrap(), None);
    observations.head = Ok(Some(b"before\n".to_vec()));
    assert_eq!(
        read_head(&observations, "/repo/deleted.txt").unwrap(),
        Some("before\n".into())
    );
    assert_eq!(
        read_working_tree(&observations, "/repo/deleted.txt", 10).unwrap_err(),
        "Not a file: /repo/deleted.txt"
    );
    for bytes in [vec![0], vec![255]] {
        observations.head = Ok(Some(bytes));
        assert_eq!(
            read_head(&observations, "/repo/deleted.txt").unwrap_err(),
            "Unsupported binary Git preview"
        );
    }
    observations.head = Err("Git unavailable".into());
    assert_eq!(
        read_head(&observations, "/repo/deleted.txt").unwrap_err(),
        "Git unavailable"
    );
    observations.invalid_path = true;
    assert_eq!(
        read_head(&observations, "../escape").unwrap_err(),
        "outside allowed roots"
    );
    assert_eq!(
        read_image(&observations, "../escape").unwrap_err(),
        "outside allowed roots"
    );
    assert_eq!(
        github_url(&observations, "../escape").unwrap_err(),
        "outside allowed roots"
    );
}

#[test]
fn working_limits_detached_url_and_image_wire() {
    let mut observations = Observations {
        working: Some(b"abc".to_vec()),
        branch: Ok(None),
        ..Default::default()
    };
    assert_eq!(
        read_working_tree(&observations, "/repo/file", 3).unwrap(),
        "abc"
    );
    assert_eq!(
        read_working_tree(&observations, "/repo/file", 2).unwrap_err(),
        "File too large to open (0 MB)"
    );
    assert_eq!(
        github_url(&observations, "/repo/file").unwrap(),
        Some("https://github.com/owner/repo/blob/main/file".into())
    );
    assert_eq!(
        serde_json::to_value(read_image(&observations, "/repo/file").unwrap()).unwrap(),
        json(r#"{"kind":"image", "source":"working-tree", "mime":"image/png", "data":"abc"}"#)
    );
    observations.working = None;
    observations.head = Ok(Some(b"old".to_vec()));
    assert_eq!(
        serde_json::to_value(read_image(&observations, "/repo/file").unwrap()).unwrap(),
        json(r#"{"kind":"image", "source":"head", "mime":"image/png", "data":"old"}"#)
    );
    observations.head = Ok(None);
    assert_eq!(
        serde_json::to_value(read_image(&observations, "/repo/file").unwrap()).unwrap(),
        json(
            r#"{"kind":"fallback", "reason":"missing", "message":"Image is missing from the working tree and HEAD."}"#
        )
    );
}

#[test]
fn merged_branch_status_replaces_separate_queries_except_when_unborn() {
    let mut observations = Observations {
        status: "## main...origin/main [ahead 3]\n M src/a.ts\n?? new.txt\n".into(),
        branch: Err("separate query must not run".into()),
        ..Observations::default()
    };
    let root = candidate(GitRootKind::HarnessControl);
    let status = inspect_candidate(&observations, &root, true)
        .unwrap()
        .unwrap();
    assert_eq!(
        (
            status.branch.as_deref(),
            status.upstream.as_deref(),
            status.ahead_by,
            status.behind_by,
            status.files.len()
        ),
        (Some("main"), Some("origin/main"), Some(3), Some(0), 2)
    );
    observations.status = "## No commits yet on main\n?? new.txt\n".into();
    assert_eq!(
        inspect_candidate(&observations, &root, true).unwrap_err(),
        "Git status unavailable for /repo: separate query must not run"
    );
    observations.branch = Ok(None);
    let unborn = inspect_candidate(&observations, &root, true)
        .unwrap()
        .unwrap();
    assert_eq!((unborn.branch, unborn.files.len()), (None, 1));
}
