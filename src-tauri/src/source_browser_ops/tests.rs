use super::*;
use pivan_domain::source_browser::SourceCheckout;
use pivan_domain::workspace::files::MAX_PREVIEW_FILE_SIZE;
use tempfile::TempDir;

fn catalog(repos: &Path, trees: &Path) -> Result<Vec<SourceCheckout>, String> {
    source_browser::catalog(&NativeSource, repos, trees)
}

fn checkout_root(repos: &Path, trees: &Path, requested: &str) -> Result<PathBuf, String> {
    source_browser::checkout_root(&NativeSource, repos, trees, requested)
}

struct Fixture {
    _temp: TempDir,
    repos: PathBuf,
    trees: PathBuf,
    checkout: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let repos = root.join("configured repos");
        let trees = root.join("configured worktrees");
        let checkout = repos.join("sample");
        fs::create_dir_all(checkout.join(".git")).unwrap();
        fs::create_dir_all(trees.join("sample/task/.git")).unwrap();
        fs::write(checkout.join("file.txt"), "before").unwrap();
        Self {
            _temp: temp,
            repos,
            trees,
            checkout,
        }
    }
    fn run(&self, request: SourceRequest) -> Result<serde_json::Value, String> {
        execute_with_roots(request, &self.repos, &self.trees)
    }
    fn id(&self) -> String {
        self.checkout.to_string_lossy().to_string()
    }
    fn path(&self, child: &str) -> String {
        self.checkout.join(child).to_string_lossy().to_string()
    }
}

#[test]
fn source_story_revalidates_identity_and_preserves_unrelated_bytes() {
    let f = Fixture::new();
    let protected = f.trees.join("sample/task/protected.txt");
    fs::write(&protected, "protected").unwrap();
    f.run(SourceRequest::Write {
        checkout: f.id(),
        path: f.path("file.txt"),
        content: "edited".into(),
    })
    .unwrap();
    assert_eq!(fs::read_to_string(&protected).unwrap(), "protected");
    assert_eq!(
        f.run(SourceRequest::Read {
            checkout: f.id(),
            path: f.path("file.txt"),
            image: false,
        })
        .unwrap(),
        "edited"
    );
    // Every invocation re-observes identity; a former catalog entry grants no lease.
    fs::remove_dir(f.checkout.join(".git")).unwrap();
    assert_eq!(
        f.run(SourceRequest::Write {
            checkout: f.id(),
            path: f.path("file.txt"),
            content: "bad".into(),
        })
        .unwrap_err(),
        "Source checkout is missing, aliased, or not a Git checkout"
    );
    assert_eq!(
        fs::read_to_string(f.checkout.join("file.txt")).unwrap(),
        "edited"
    );
    assert_eq!(fs::read_to_string(&protected).unwrap(), "protected");
}

#[cfg(unix)]
#[test]
fn worktree_group_alias_cannot_grant_checkout_authority() {
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    symlink(f.trees.join("sample"), f.trees.join("alias")).unwrap();
    let checkout = f.trees.join("alias/task").to_string_lossy().to_string();
    assert_eq!(
        f.run(SourceRequest::Create {
            checkout: checkout.clone(),
            path: checkout,
            name: "bad.txt".into(),
            directory: false,
        })
        .unwrap_err(),
        "Source checkout is missing, aliased, or not a Git checkout"
    );
    assert!(!f.trees.join("sample/task/bad.txt").exists());
    assert_eq!(catalog(&f.repos, &f.trees).unwrap().len(), 2);
}

#[test]
fn catalog_is_shallow_grouped_and_tolerates_missing_roots() {
    let f = Fixture::new();
    fs::create_dir_all(f.checkout.join("nested/not-a-checkout")).unwrap();
    let entries = catalog(&f.repos, &f.trees).unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].kind, "primary");
    assert_eq!(entries[1].kind, "worktree");
    assert_eq!(entries[0].repository, entries[1].repository);
    assert!(catalog(&f.repos.join("missing"), &f.trees.join("missing"))
        .unwrap()
        .is_empty());
    assert!(checkout_root(&f.repos, &f.trees, &f.path("nested")).is_err());
}

#[test]
fn operations_preserve_child_parity_and_protect_lifecycle() {
    let f = Fixture::new();
    let child = f.path("new.md");
    assert_eq!(
        f.run(SourceRequest::Create {
            checkout: f.id(),
            path: f.id(),
            name: "new.md".into(),
            directory: false
        })
        .unwrap(),
        child
    );
    assert!(f
        .run(SourceRequest::Create {
            checkout: f.id(),
            path: f.id(),
            name: "new.md".into(),
            directory: false
        })
        .is_err());
    f.run(SourceRequest::Write {
        checkout: f.id(),
        path: child.clone(),
        content: "saved".into(),
    })
    .unwrap();
    assert_eq!(
        f.run(SourceRequest::Read {
            checkout: f.id(),
            path: child.clone(),
            image: false
        })
        .unwrap(),
        "saved"
    );
    assert!(
        f.run(SourceRequest::List {
            checkout: f.id(),
            path: f.id()
        })
        .unwrap()
        .as_array()
        .unwrap()
        .len()
            >= 3
    );
    f.run(SourceRequest::Delete {
        checkout: f.id(),
        path: child,
    })
    .unwrap();
    for path in [
        f.id(),
        f.repos.to_string_lossy().to_string(),
        f.trees.to_string_lossy().to_string(),
        f.path("missing"),
        f.path("../sample/file.txt"),
    ] {
        assert!(
            f.run(SourceRequest::Delete {
                checkout: f.id(),
                path: path.clone()
            })
            .is_err(),
            "{path}"
        );
    }
    for name in ["../escape", "a/b", "..", ""] {
        assert!(f
            .run(SourceRequest::Create {
                checkout: f.id(),
                path: f.id(),
                name: name.into(),
                directory: false
            })
            .is_err());
    }
    assert!(f
        .run(SourceRequest::Create {
            checkout: f.id(),
            path: f.path("missing"),
            name: "file".into(),
            directory: false
        })
        .is_err());
}

#[test]
fn reads_reject_outside_missing_prefix_collision_and_oversized_files() {
    let f = Fixture::new();
    for path in [
        f.path("../sample/file.txt"),
        f.path("missing"),
        format!("{}-other/file.txt", f.id()),
        f.repos.join("private.txt").to_string_lossy().to_string(),
    ] {
        assert!(f
            .run(SourceRequest::Read {
                checkout: f.id(),
                path,
                image: false
            })
            .is_err());
    }
    fs::write(
        f.checkout.join("big.txt"),
        vec![b'x'; MAX_PREVIEW_FILE_SIZE as usize + 1],
    )
    .unwrap();
    assert!(f
        .run(SourceRequest::Read {
            checkout: f.id(),
            path: f.path("big.txt"),
            image: false
        })
        .is_err());
    let tree = f.trees.join("sample/task").to_string_lossy().to_string();
    fs::write(Path::new(&tree).join("read.txt"), "worktree").unwrap();
    assert_eq!(
        f.run(SourceRequest::Read {
            checkout: tree.clone(),
            path: format!("{tree}/read.txt"),
            image: false
        })
        .unwrap(),
        "worktree"
    );
}

#[cfg(unix)]
#[test]
fn symlink_and_alias_requests_never_escape_or_delete_targets() {
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    let outside = f.trees.join("sample/task");
    fs::write(outside.join("safe.txt"), "safe").unwrap();
    symlink(&outside, f.checkout.join("escape")).unwrap();
    symlink(&f.checkout, f.repos.join("alias")).unwrap();
    for path in [f.path("escape"), f.path("escape/safe.txt")] {
        assert!(f
            .run(SourceRequest::Delete {
                checkout: f.id(),
                path: path.clone()
            })
            .is_err());
        assert!(f
            .run(SourceRequest::Read {
                checkout: f.id(),
                path: path.clone(),
                image: false
            })
            .is_err());
        assert!(f
            .run(SourceRequest::Write {
                checkout: f.id(),
                path: path.clone(),
                content: "bad".into()
            })
            .is_err());
        assert!(f
            .run(SourceRequest::Create {
                checkout: f.id(),
                path: path.clone(),
                name: "bad".into(),
                directory: false
            })
            .is_err());
        assert!(f
            .run(SourceRequest::Open {
                checkout: f.id(),
                path
            })
            .is_err());
    }
    assert!(checkout_root(&f.repos, &f.trees, &f.repos.join("alias").to_string_lossy()).is_err());
    assert_eq!(
        fs::read_to_string(outside.join("safe.txt")).unwrap(),
        "safe"
    );
    assert_eq!(catalog(&f.repos, &f.trees).unwrap().len(), 2);
}
