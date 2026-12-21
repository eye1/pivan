use super::*;
use crate::test_support::{env_guard, EnvVarGuard, HomeGuard};
use crate::workspace_ops::{
    template_drift::run_workspace_template_check, RuntimeWorkspaceRootGuard,
};
use std::fs;
use std::os::unix::fs::symlink;
use std::process::Command;

const OWNED: &str = "AGENTS.md";
const LOCAL: &[u8] = b"# Workspace-specific guidance\n";

fn embedded(path: &str) -> &'static [u8] {
    required_template_files()
        .find(|file| file.path == path)
        .unwrap()
        .bytes
}

fn git(dir: &Path, args: &[&str], date: &str) -> String {
    let output = Command::new("/usr/bin/git")
        .current_dir(dir)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_AUTHOR_DATE", date)
        .env("GIT_COMMITTER_DATE", date)
        .args([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().into()
}

fn commit(dir: &Path, path: &str, bytes: &[u8], year: u32) {
    fs::write(dir.join(path), bytes).unwrap();
    git(dir, &["add", "--", path], "2020-01-01T12:00:00Z");
    git(
        dir,
        &["commit", "-m", "Fixture path revision"],
        &format!("{year}-01-01T12:00:00Z"),
    );
}

struct World {
    root: PathBuf,
    workspace: PathBuf,
    source: PathBuf,
    source_file: String,
    _tmp: tempfile::TempDir,
}

impl World {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let workspace = root.join("workspace");
        let source = root.join("repos/pivan");
        let source_file = git::scaffold_path(OWNED);
        fs::create_dir_all(workspace.join("epics")).unwrap();
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        fs::create_dir_all(source.join(&source_file).parent().unwrap()).unwrap();
        fs::write(workspace.join("README.md"), b"Workspace fixture\n").unwrap();
        fs::write(workspace.join(".gitignore"), embedded(".gitignore")).unwrap();
        fs::write(
            workspace.join(".agents/skills/plugins.json"),
            b"mutable bytes",
        )
        .unwrap();
        for repo in [&workspace, &source] {
            git(repo, &["init", "-q"], "2020-01-01T12:00:00Z");
        }
        git(
            &source,
            &[
                "remote",
                "add",
                "origin",
                "git@github.com:fixture/different-fork-name.git",
            ],
            "2020-01-01T12:00:00Z",
        );
        git(
            &source,
            &[
                "remote",
                "add",
                "upstream",
                "https://github.com/eye1/pivan.git",
            ],
            "2020-01-01T12:00:00Z",
        );
        Self {
            root,
            workspace,
            source,
            source_file,
            _tmp: tmp,
        }
    }

    fn root_str(&self) -> &str {
        self.workspace.to_str().unwrap()
    }

    fn context(&self) -> (HomeGuard, EnvVarGuard, RuntimeWorkspaceRootGuard) {
        let home = self.root.join("home");
        fs::create_dir_all(&home).unwrap();
        (
            HomeGuard::set(&home),
            EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", self.root.join("repos")),
            RuntimeWorkspaceRootGuard::set(&self.workspace),
        )
    }

    fn bytes(&self) -> Vec<u8> {
        fs::read(self.workspace.join(OWNED)).unwrap()
    }
}

#[test]
fn prepares_exact_patch_for_committed_workspace_change_without_mutating_checkouts() {
    let _env = env_guard();
    let world = World::new();
    let _context = world.context();
    let root = world.root_str();
    commit(&world.source, &world.source_file, embedded(OWNED), 2026);
    commit(&world.workspace, OWNED, embedded(OWNED), 2025);
    commit(&world.workspace, OWNED, LOCAL, 2021);
    let remote_off = preview(root).unwrap();
    assert!(remote_off.entries[0].patch_base.is_none());
    assert!(remote_off.entries[0].facts.source_history.is_none());
    assert!(remote_off.entries[0].facts.workspace_history.is_some());
    assert!(confirm(root, &remote_off.id, OWNED, Effect::Patch).is_err());
    crate::workspace_source_available::set(root, true).unwrap();
    let reviewed = preview(root).unwrap();
    let entry = &reviewed.entries[0];
    let facts = serde_json::to_value(&entry.facts).unwrap();
    assert_eq!(
        facts["workspaceHistory"][0]["content"],
        facts["workspaceContent"]
    );
    assert_eq!(facts["workspaceHistory"][1]["content"], facts["appContent"]);
    assert_eq!(facts["sourceHistory"][0]["content"], facts["appContent"]);
    assert_eq!(
        facts["workspaceHistory"][0]["commit"],
        git(
            &world.workspace,
            &["rev-parse", "HEAD"],
            "2020-01-01T12:00:00Z"
        )
    );
    assert!(!facts.to_string().contains("Workspace-specific guidance"));
    assert!(entry.patch_base.is_some());
    assert_eq!(world.bytes(), LOCAL);
    let source_index = fs::read(world.source.join(".git/index")).unwrap();
    let workspace_index = fs::read(world.workspace.join(".git/index")).unwrap();
    let Outcome::Patch { patch, base } = confirm(root, &reviewed.id, OWNED, Effect::Patch).unwrap()
    else {
        panic!("expected a patch")
    };
    assert_eq!(base.path, world.source_file);
    assert_eq!(
        base.origin,
        "https://github.com/fixture/different-fork-name"
    );
    assert_eq!(
        base.commit,
        git(
            &world.source,
            &["rev-parse", "HEAD"],
            "2020-01-01T12:00:00Z"
        )
    );
    assert_eq!(
        fs::read(world.source.join(&world.source_file)).unwrap(),
        embedded(OWNED)
    );
    assert_eq!(world.bytes(), LOCAL);
    assert_eq!(
        fs::read(world.source.join(".git/index")).unwrap(),
        source_index
    );
    assert_eq!(
        fs::read(world.workspace.join(".git/index")).unwrap(),
        workspace_index
    );
    let patch_file = world.root.join("review.patch");
    fs::write(&patch_file, patch).unwrap();
    let paths = git(
        &world.source,
        &["apply", "--numstat", patch_file.to_str().unwrap()],
        "2020-01-01T12:00:00Z",
    );
    assert_eq!(paths.lines().count(), 1);
    assert_eq!(paths.rsplit('\t').next(), Some(world.source_file.as_str()));
    git(
        &world.source,
        &["apply", "--check", patch_file.to_str().unwrap()],
        "2020-01-01T12:00:00Z",
    );
    assert!(confirm(root, &reviewed.id, OWNED, Effect::Patch).is_err());
    assert!(run_workspace_template_check(root)
        .unwrap()
        .changed_required_files
        .contains(&OWNED.to_string()));
}

#[test]
fn source_history_supports_reviewed_restore_and_preserves_original_and_mutable_files() {
    let _env = env_guard();
    let world = World::new();
    let _context = world.context();
    let root = world.root_str();
    commit(&world.workspace, OWNED, LOCAL, 2026);
    commit(&world.source, &world.source_file, LOCAL, 2025);
    commit(&world.source, &world.source_file, embedded(OWNED), 2020);
    crate::workspace_source_available::set(root, true).unwrap();
    let reviewed = preview(root).unwrap();
    let facts = serde_json::to_value(&reviewed.entries[0].facts).unwrap();
    assert_eq!(
        facts["sourceHistory"][1]["content"],
        facts["workspaceContent"]
    );
    assert_ne!(
        facts["sourceHistory"][0]["content"],
        facts["workspaceContent"]
    );
    assert_eq!(world.bytes(), LOCAL);
    let Outcome::Restore {
        backup: Some(backup),
        error: None,
        ..
    } = confirm(root, &reviewed.id, OWNED, Effect::Restore).unwrap()
    else {
        panic!("expected replacement and recovery copy")
    };
    assert_eq!(world.bytes(), embedded(OWNED));
    assert_eq!(fs::read(world.workspace.join(backup)).unwrap(), LOCAL);
    assert_eq!(
        fs::read(world.workspace.join(".agents/skills/plugins.json")).unwrap(),
        b"mutable bytes"
    );
    assert_eq!(
        fs::read(world.workspace.join("README.md")).unwrap(),
        b"Workspace fixture\n"
    );
    assert!(run_workspace_template_check(root)
        .unwrap()
        .changed_required_files
        .is_empty());
}

#[test]
fn stale_inputs_and_unsafe_paths_refuse_without_overwrite() {
    let _env = env_guard();
    let world = World::new();
    let _context = world.context();
    let root = world.root_str();
    commit(&world.source, &world.source_file, embedded(OWNED), 2020);
    commit(&world.workspace, OWNED, embedded(OWNED), 2020);
    commit(&world.workspace, OWNED, LOCAL, 2021);
    crate::workspace_source_available::set(root, true).unwrap();
    let review = preview(root).unwrap();
    let foreign = world.root.join("foreign");
    fs::create_dir(&foreign).unwrap();
    {
        let _foreign_root = RuntimeWorkspaceRootGuard::set(&foreign);
        assert!(confirm(root, &review.id, OWNED, Effect::Patch).is_err());
    }
    assert_eq!(
        confirm(root, &review.id, OWNED, Effect::Restore)
            .err()
            .as_deref(),
        Some(STALE)
    );
    let review = preview(root).unwrap();
    assert!(confirm(root, &review.id, "../AGENTS.md", Effect::Restore).is_err());
    crate::workspace_source_available::set(root, false).unwrap();
    assert!(confirm(root, &review.id, OWNED, Effect::Patch).is_err());
    crate::workspace_source_available::set(root, true).unwrap();
    let review = preview(root).unwrap();
    commit(
        &world.source,
        &world.source_file,
        b"# Later source, not running app\n",
        2023,
    );
    assert!(confirm(root, &review.id, OWNED, Effect::Patch).is_err());
    let review = preview(root).unwrap();
    let entry = &review.entries[0];
    assert!(entry.patch_base.is_none());
    assert_ne!(entry.facts.source_content, Some(entry.facts.app_content));
    fs::write(world.workspace.join(OWNED), b"unreviewed edit").unwrap();
    assert!(confirm(root, &review.id, OWNED, Effect::Restore).is_err());
    assert_eq!(world.bytes(), b"unreviewed edit");
    fs::remove_file(world.workspace.join(OWNED)).unwrap();
    fs::write(foreign.join(OWNED), LOCAL).unwrap();
    symlink(foreign.join(OWNED), world.workspace.join(OWNED)).unwrap();
    assert!(preview(root).is_err());
    assert_eq!(fs::read(foreign.join(OWNED)).unwrap(), LOCAL);
    fs::remove_file(world.workspace.join(OWNED)).unwrap();
    fs::create_dir(world.workspace.join(OWNED)).unwrap();
    assert!(preview(root).is_err());
}

#[test]
fn missing_restore_is_exclusive_and_leaves_other_drift_for_recheck() {
    let _env = env_guard();
    let world = World::new();
    let _context = world.context();
    let root = world.root_str();
    fs::write(world.workspace.join(".gitignore"), b"other drift").unwrap();
    let reviewed = preview(root).unwrap();
    let missing = reviewed
        .entries
        .iter()
        .find(|entry| entry.path == OWNED)
        .unwrap();
    assert!(missing.missing);
    assert!(missing.facts.workspace_content.is_none());
    assert!(missing.patch_base.is_none());
    assert!(!world.workspace.join(OWNED).exists());
    fs::write(world.workspace.join(OWNED), LOCAL).unwrap();
    assert!(confirm(root, &reviewed.id, OWNED, Effect::Restore).is_err());
    assert_eq!(world.bytes(), LOCAL);
    fs::remove_file(world.workspace.join(OWNED)).unwrap();
    let review = preview(root).unwrap();
    let Outcome::Restore {
        backup: None,
        error: None,
        ..
    } = confirm(root, &review.id, OWNED, Effect::Restore).unwrap()
    else {
        panic!("expected exclusive creation")
    };
    let report = run_workspace_template_check(root).unwrap();
    assert!(report.missing_required_files.is_empty());
    assert_eq!(report.changed_required_files, [".gitignore"]);
    assert_eq!(world.bytes(), embedded(OWNED));
}
