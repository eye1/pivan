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
fn directory_missing_observes_only_safe_configured_targets() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let f = Fixture::new();
    let observe = |path: &Path| {
        f.run(
            serde_json::from_value(serde_json::json!({
                "operation": "directoryMissing", "checkout": path.to_string_lossy()
            }))
            .unwrap(),
        )
    };
    assert_eq!(observe(&f.checkout).unwrap(), false);
    assert_eq!(observe(&f.repos.join("absent")).unwrap(), true);
    assert_eq!(observe(&f.trees.join("absent/task")).unwrap(), true);
    assert!(observe(&f.repos.join("../foreign")).is_err());
    assert!(observe(&f.checkout.join("nested")).is_err());
    assert!(observe(&f._temp.path().join("foreign")).is_err());
    let file = f.repos.join("file");
    fs::write(&file, "not a directory").unwrap();
    assert!(observe(&file).is_err());
    let alias = f.repos.join("alias");
    symlink(f.repos.join("absent"), &alias).unwrap();
    assert!(observe(&alias).is_err());
    let group = f.trees.join("alias-group");
    symlink(&f.repos, &group).unwrap();
    assert!(observe(&group.join("absent")).is_err());
    let denied = f.trees.join("denied");
    fs::create_dir(&denied).unwrap();
    fs::set_permissions(&denied, fs::Permissions::from_mode(0o000)).unwrap();
    let result = observe(&denied.join("task"));
    fs::set_permissions(&denied, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(result.is_err());
}

#[test]
fn workspace_absence_is_selected_root_bound_and_rejects_unsafe_ancestors() {
    use crate::test_support::{env_guard, IsolatedWorkspaceRootGuard};
    use std::os::unix::fs::symlink;
    let _env = env_guard();
    let f = Fixture::new();
    let root = f._temp.path().canonicalize().unwrap();
    fs::create_dir(root.join("epics")).unwrap();
    fs::create_dir_all(root.join(".agents/skills")).unwrap();
    fs::write(root.join("README.md"), "fixture").unwrap();
    fs::write(root.join("AGENTS.md"), "fixture").unwrap();
    let _workspace = IsolatedWorkspaceRootGuard::set(&root, &root);
    let observe = |path: &Path| {
        crate::workspace_ops::workspace_directory_missing(
            root.to_string_lossy().into(),
            path.to_string_lossy().into(),
        )
    };
    assert!(observe(&root.join("artifacts/E0001/T0001")).unwrap());
    let empty = root.join("empty");
    fs::create_dir(&empty).unwrap();
    assert!(!observe(&empty).unwrap());
    let alias = root.join("alias");
    symlink(root.join("missing"), &alias).unwrap();
    assert!(observe(&alias.join("child")).is_err());
    fs::write(root.join("file"), "file").unwrap();
    assert!(observe(&root.join("file/child")).is_err());
    assert!(observe(&root.join("../foreign")).is_err());
    assert!(crate::workspace_ops::workspace_directory_missing(
        "/different".into(),
        empty.to_string_lossy().into()
    )
    .is_err());
}

#[test]
fn worktree_transport_rejects_primary_stale_workspace_and_unknown_fields() {
    use crate::test_support::{env_guard, EnvVarGuard, IsolatedWorkspaceRootGuard};
    use std::os::unix::fs::PermissionsExt;
    let _env = env_guard();
    let f = Fixture::new();
    let root = f._temp.path().canonicalize().unwrap();
    fs::create_dir(root.join("epics")).unwrap();
    fs::create_dir_all(root.join(".agents/skills")).unwrap();
    fs::write(root.join("README.md"), "fixture").unwrap();
    fs::write(root.join("AGENTS.md"), "fixture").unwrap();
    let _workspace = IsolatedWorkspaceRootGuard::set(&root, &root);
    let _repos = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", &f.repos);
    let _trees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", &f.trees);
    fs::create_dir(root.join(".test-bin")).unwrap();
    let helper = root.join(".test-bin/pivan-harness");
    fs::write(&helper, r#"#!/usr/bin/env python3
import json, pathlib, sys
q = json.loads(sys.stdin.readline())
pathlib.Path(q['workspace'], 'request.json').write_text(json.dumps(q))
r = dict(state='refused', workspace=q['workspace'], checkout=q['payload']['checkout'], repository='sample', branch='task', reason='live participant', token='')
effects = ['destructive-worktree-only-removal'] if q['operation'] == 'source-worktree.remove-destructive' else []
print(json.dumps(dict(version=1, id=q['id'], operation=q['operation'], ok=True, result=r, effects=effects, error=None)))
"#).unwrap();
    fs::set_permissions(&helper, fs::Permissions::from_mode(0o755)).unwrap();
    let request = |workspace: &str, checkout: &str| {
        serde_json::from_value::<WorktreeRequest>(serde_json::json!({
            "workspace": workspace, "checkout": checkout, "operation": "inspect"
        }))
        .unwrap()
    };
    let refusal = worktree(request(root.to_str().unwrap(), &f.id())).unwrap_err();
    assert!(refusal.contains("Primary"), "{refusal}");
    let checkout = f.trees.join("sample/task");
    assert!(
        worktree(request("/stale-workspace", checkout.to_str().unwrap()))
            .unwrap_err()
            .contains("different")
    );
    assert!(!root.join("request.json").exists());
    let result = worktree(request(root.to_str().unwrap(), checkout.to_str().unwrap())).unwrap();
    assert_eq!(result["state"], "refused");
    let wire: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(root.join("request.json")).unwrap()).unwrap();
    assert_eq!(wire["operation"], "source-worktree.inspect");
    assert_eq!(wire["payload"]["parentPid"], std::process::id().to_string());
    assert!(
        serde_json::from_value::<WorktreeRequest>(serde_json::json!({
            "workspace": root, "checkout": checkout, "operation": "remove", "force": true
        }))
        .is_err()
    );
    let destructive = |operation: &str, confirmation: serde_json::Value| {
        serde_json::from_value::<WorktreeRequest>(serde_json::json!({
            "workspace": root, "checkout": checkout, "operation": operation,
            "expected": "a".repeat(64), "confirmation": confirmation
        }))
    };
    assert!(destructive("removeDestructive", serde_json::json!("yes")).is_err());
    assert!(worktree(destructive("removeDestructive", serde_json::Value::Null).unwrap()).is_err());
    assert!(worktree(
        destructive("inspectDestructive", serde_json::json!("discard-worktree")).unwrap()
    )
    .is_err());
    let confirmed =
        destructive("removeDestructive", serde_json::json!("discard-worktree")).unwrap();
    assert_eq!(worktree(confirmed).unwrap()["state"], "refused");
    let wire: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(root.join("request.json")).unwrap()).unwrap();
    assert_eq!(wire["operation"], "source-worktree.remove-destructive");
    assert_eq!(wire["payload"]["confirmation"], "discard-worktree");
    assert_eq!(wire["payload"]["expected"], "a".repeat(64));
    assert!(checkout.exists());
    assert_eq!(
        fs::read_to_string(f.checkout.join("file.txt")).unwrap(),
        "before"
    );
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
fn primary_catalog_and_browsing_do_not_depend_on_worktree_presence() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let repos = root.join("configured repos");
    let trees = root.join("configured worktrees");
    let primary = repos.join("primary-only");
    let init = |path: &Path| {
        fs::create_dir_all(path).unwrap();
        assert!(Command::new("git")
            .args(["init", "--quiet"])
            .arg(path)
            .status()
            .unwrap()
            .success());
    };
    init(&primary);
    fs::write(primary.join("note.txt"), "primary contents").unwrap();
    fs::create_dir(primary.join("child")).unwrap();
    fs::write(primary.join("child/nested.txt"), "not an immediate child").unwrap();
    fs::create_dir_all(repos.join("not-git/nested/.git")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&primary, repos.join("alias")).unwrap();
    let expected = SourceCheckout {
        path: primary.to_string_lossy().into_owned(),
        repository: "primary-only".into(),
        name: "primary-only".into(),
        kind: "primary",
    };
    // Absent, empty, unrelated-only and mixed worktree roots all retain the primary.
    for state in [
        "absent",
        "empty",
        "unrelated",
        "mixed",
        "final-worktree-gone",
    ] {
        match state {
            "empty" => fs::create_dir(&trees).unwrap(),
            "unrelated" => init(&trees.join("other/task")),
            "mixed" => init(&trees.join("primary-only/task")),
            "final-worktree-gone" => {
                // Only this disposable fixture's identity disappears; no managed removal.
                fs::remove_dir_all(trees.join("primary-only/task/.git")).unwrap();
            }
            _ => {}
        }
        let entries = catalog(&repos, &trees).unwrap();
        assert_eq!(
            entries.iter().filter(|c| c.kind == "primary").count(),
            1,
            "{state}"
        );
        assert_eq!(
            serde_json::to_value(&entries[0]).unwrap(),
            serde_json::to_value(&expected).unwrap(),
            "{state}"
        );
        assert_eq!(
            entries.len(),
            if state == "mixed" {
                3
            } else if trees.join("other/task").exists() {
                2
            } else {
                1
            },
            "{state}"
        );
        let listing = execute_with_roots(
            SourceRequest::List {
                checkout: expected.path.clone(),
                path: expected.path.clone(),
            },
            &repos,
            &trees,
        )
        .unwrap();
        assert!(
            listing
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["name"] == "note.txt"),
            "{state}"
        );
        assert!(
            !listing
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["name"] == "nested.txt"),
            "{state}"
        );
        assert_eq!(
            execute_with_roots(
                SourceRequest::Read {
                    checkout: expected.path.clone(),
                    path: primary.join("note.txt").to_string_lossy().into_owned(),
                    image: false,
                },
                &repos,
                &trees
            )
            .unwrap(),
            "primary contents",
            "{state}"
        );
        for rejected in [
            repos.join("not-git"),
            repos.join("not-git/nested"),
            repos.join("alias"),
            repos.join("missing"),
        ] {
            assert!(
                checkout_root(&repos, &trees, rejected.to_str().unwrap()).is_err(),
                "{state}: {rejected:?}"
            );
        }
    }
    fs::remove_dir_all(primary.join(".git")).unwrap();
    assert!(catalog(&repos, &trees)
        .unwrap()
        .iter()
        .all(|c| c.kind != "primary"));
    assert!(execute_with_roots(
        SourceRequest::Read {
            checkout: expected.path,
            path: primary.join("note.txt").to_string_lossy().into_owned(),
            image: false,
        },
        &repos,
        &trees
    )
    .is_err());
    assert_eq!(
        fs::read_to_string(primary.join("note.txt")).unwrap(),
        "primary contents"
    );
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
