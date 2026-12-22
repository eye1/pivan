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
}

#[test]
fn observes_exact_history_and_fork_only_with_source_enabled() {
    let _env = env_guard();
    let world = World::new();
    let _context = world.context();
    let root = world.root_str();
    commit(&world.source, &world.source_file, embedded(OWNED), 2026);
    commit(&world.workspace, OWNED, embedded(OWNED), 2025);
    commit(&world.workspace, OWNED, LOCAL, 2021);
    let workspace_index = fs::read(world.workspace.join(".git/index")).unwrap();
    let source_index = fs::read(world.source.join(".git/index")).unwrap();
    let off = serde_json::to_value(observe(root).unwrap()).unwrap();
    assert_eq!(off["sourceAvailable"], false);
    assert!(off["sourceCheckout"].is_null());
    assert!(off["entries"][0]["facts"]["sourceHistory"].is_null());

    crate::workspace_source_available::set(root, true).unwrap();
    let observed = serde_json::to_value(observe(root).unwrap()).unwrap();
    assert_eq!(observed["sourceAvailable"], true);
    assert_eq!(
        observed["sourceCheckout"]["origin"],
        "https://github.com/fixture/different-fork-name"
    );
    let entry = &observed["entries"][0];
    let facts = &entry["facts"];
    assert_eq!(entry["path"], OWNED);
    assert_eq!(entry["workspaceSha256"], sha256(LOCAL));
    assert_eq!(
        facts["workspaceHistory"][0]["content"],
        facts["workspaceContent"]
    );
    assert_eq!(facts["workspaceHistory"][1]["content"], facts["appContent"]);
    assert_eq!(facts["sourceHistory"][0]["content"], facts["appContent"]);
    assert!(!observed.to_string().contains("Workspace-specific guidance"));
    assert_eq!(fs::read(world.workspace.join(OWNED)).unwrap(), LOCAL);
    assert_eq!(
        fs::read(world.source.join(&world.source_file)).unwrap(),
        embedded(OWNED)
    );
    assert_eq!(
        fs::read(world.workspace.join(".git/index")).unwrap(),
        workspace_index
    );
    assert_eq!(
        fs::read(world.source.join(".git/index")).unwrap(),
        source_index
    );
}

#[test]
fn distinguishing_missing_from_unverified_and_refusing_unsafe_paths() {
    let _env = env_guard();
    let world = World::new();
    let _context = world.context();
    let root = world.root_str();
    let path = world.workspace.join(OWNED);
    let missing = observe(root).unwrap();
    assert!(missing.entries[0].workspace_sha256.is_none());
    fs::write(&path, LOCAL).unwrap();
    let unknown = observe(root).unwrap();
    assert_eq!(
        unknown.entries[0].workspace_sha256.as_deref(),
        Some(sha256(LOCAL).as_str())
    );
    assert!(unknown.entries[0].facts.workspace_history.is_none());
    let foreign = world.root.join("foreign");
    fs::create_dir(&foreign).unwrap();
    {
        let _foreign_root = RuntimeWorkspaceRootGuard::set(&foreign);
        assert_eq!(observe(root).err().as_deref(), Some(STALE));
    }
    let target = foreign.join(OWNED);
    fs::write(&target, LOCAL).unwrap();
    fs::remove_file(&path).unwrap();
    symlink(&target, &path).unwrap();
    assert!(observe(root).is_err());
    assert_eq!(fs::read(&target).unwrap(), LOCAL);
}

#[test]
fn exact_payload_restores_fixture_and_matches_normal_recheck() {
    let _env = env_guard();
    let world = World::new();
    let _context = world.context();
    let root = world.root_str();
    let path = world.workspace.join(OWNED);
    fs::write(&path, LOCAL).unwrap();
    let observed = observe(root).unwrap();
    let entry = &observed.entries[0];
    let payload: BTreeMap<String, String> =
        serde_json::from_str(&app_template_payload().unwrap()).unwrap();
    assert_eq!(
        payload.keys().map(String::as_str).collect::<Vec<_>>(),
        [".gitignore", OWNED]
    );
    let new_bytes = STANDARD.decode(&payload[entry.path]).unwrap();
    assert_eq!(new_bytes, embedded(OWNED));
    assert_eq!(sha256(&new_bytes), entry.app_sha256);
    let backup = world.root.join("template-backup");
    fs::copy(&path, &backup).unwrap();
    fs::write(&path, &new_bytes).unwrap();
    assert_eq!(fs::read(backup).unwrap(), LOCAL);
    let checked = run_workspace_template_check(root).unwrap();
    assert!(checked.missing_required_files.is_empty());
    assert!(checked.changed_required_files.is_empty());
    assert_eq!(
        fs::read(world.workspace.join(".agents/skills/plugins.json")).unwrap(),
        b"mutable bytes"
    );
}
