use super::*;
use crate::pi_rpc_ops::launch_origin::LaunchOrigin;
use crate::pi_rpc_ops::session_launch::NativeStartup;
use crate::pi_rpc_ops::PiRpcShellContextInput;
use crate::test_support::task_world::TaskWorld;
use crate::test_support::{env_guard, EnvVarGuard, IsolatedWorkspaceRootGuard};
use pivan_application::pi_live::{self, Startup};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::test::{mock_builder, mock_context, noop_assets};

const DETACHED: &str = "0123456789abcdef0123456789abcdef01234567\n";

struct Fixture {
    _temp: tempfile::TempDir,
    workspace: PathBuf,
    task: PathBuf,
    repos: PathBuf,
    git: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let workspace = root.join("workspace");
        let task =
            TaskWorld::new(&workspace).task("E0005-fixture", "T2391-checkout", "🟡 Not started");
        let repos = root.join("shared repos");
        let git = repos.join("example/.git");
        fs::create_dir_all(&git).unwrap();
        fs::write(task.join("kanban.json"), "{}").unwrap();
        fs::write(
            task.parent().unwrap().join("repos.json"),
            r#"{"repositories":[{"name":"example","base":"main"}]}"#,
        )
        .unwrap();
        let fixture = Self {
            _temp: temp,
            workspace,
            task,
            repos,
            git,
        };
        fixture.head("ref: refs/heads/main\n");
        fixture
    }

    fn head(&self, head: &str) {
        fs::write(self.git.join("HEAD"), head).unwrap();
    }

    fn allocations(&self, repositories: Value) {
        fs::write(
            self.task.join("kanban.json"),
            json!({"repositories": repositories}).to_string(),
        )
        .unwrap();
    }

    fn check(&self) -> Option<String> {
        refusal(&self.workspace, &self.task, &self.repos)
    }
}

#[test]
fn on_base_allows_but_detached_and_off_base_give_exact_repair_context() {
    let f = Fixture::new();
    assert!(f.check().is_none());
    for (head, reason) in [
        (DETACHED, "is detached at 0123456789ab"),
        ("ref: refs/heads/wrong\n", "is on branch 'wrong'"),
    ] {
        f.head(head);
        let refusal = f.check().unwrap();
        for expected in [
            "T2391",
            "example",
            f.git.parent().unwrap().to_str().unwrap(),
            reason,
            "on 'main'",
            "No worker was spawned",
            "' status",
            "' switch -- 'main'",
        ] {
            assert!(refusal.contains(expected), "{refusal}");
        }
        assert_eq!(fs::read_to_string(f.git.join("HEAD")).unwrap(), head);
    }
}

#[test]
fn refuses_every_operation_without_touching_it() {
    let f = Fixture::new();
    for marker in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "REBASE_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
        "BISECT_LOG",
    ] {
        let path = f.git.join(marker);
        if ["rebase-merge", "rebase-apply", "sequencer"].contains(&marker) {
            fs::create_dir(&path).unwrap();
            assert!(f.check().unwrap().contains(marker));
            fs::remove_dir(path).unwrap();
        } else {
            fs::write(&path, "preserve marker").unwrap();
            assert!(f.check().unwrap().contains(marker));
            assert_eq!(fs::read_to_string(&path).unwrap(), "preserve marker");
            fs::remove_file(path).unwrap();
        }
    }
    assert!(f.check().is_none());
}

#[test]
fn a_single_repository_takes_its_recorded_base_even_with_multiple_allocations() {
    let f = Fixture::new();
    f.allocations(json!([
        {"name":"example","baseBranch":"origin/release/stable","featureBranch":"one"},
        {"name":"example","baseBranch":"release/stable","featureBranch":"two"}
    ]));
    assert!(f.check().unwrap().contains("switch -- 'release/stable'"));
    f.head("ref: refs/heads/release/stable\n");
    assert!(f.check().is_none());
    f.allocations(json!([{"name":"example","baseBranch":null}]));
    assert!(f.check().unwrap().contains("switch -- 'main'"));
}

#[test]
fn unknown_repository_or_base_and_unavailable_checkout_let_setup_own_the_diagnostic() {
    let f = Fixture::new();
    f.head(DETACHED);
    for repositories in [
        json!([{"name":"example"},{"name":"other"}]),
        json!([{"name":"example","baseBranch":"origin/main"},{"name":"example","baseBranch":"other"}]),
        json!([{"name":"missing","baseBranch":"main"}]),
        json!([{"name":"pivan-workspace","baseBranch":"main"}]),
    ] {
        f.allocations(repositories);
        assert!(f.check().is_none());
    }
    f.allocations(json!([]));
    let catalog = f.task.parent().unwrap().join("repos.json");
    for contents in [
        r#"{"repositories":[]}"#,
        r#"{"repositories":[{"name":"example","base":"main"},{"name":"other","base":"main"}]}"#,
        "not JSON",
    ] {
        fs::write(&catalog, contents).unwrap();
        assert!(f.check().is_none());
    }
    f.allocations(json!([{"name":"example","baseBranch":"main"}]));
    fs::remove_file(f.git.join("HEAD")).unwrap();
    assert!(f.check().is_none());
    fs::create_dir(f.git.join("HEAD")).unwrap();
    assert!(f.check().is_none());
    fs::remove_dir(f.git.join("HEAD")).unwrap();
    f.head("not a Git HEAD\n");
    assert!(f.check().is_none());
}

#[test]
fn shared_primary_uses_the_canonical_harness_repository_segment() {
    let f = Fixture::new();
    f.allocations(json!([{"name":"Two  Spaces.git","baseBranch":"origin/main"}]));
    let git = f.repos.join("two-spaces-dbcf9aef/.git");
    fs::create_dir_all(&git).unwrap();
    fs::write(git.join("HEAD"), DETACHED).unwrap();
    assert!(f.check().unwrap().contains("two-spaces-dbcf9aef"));
}

#[test]
fn real_native_admission_refuses_worker_origins_before_prepare_but_not_ordinary_sessions() {
    let _env = env_guard();
    let f = Fixture::new();
    let _workspace =
        IsolatedWorkspaceRootGuard::set(&f.workspace, &f.workspace.join("fixture-home"));
    let _repos = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", &f.repos);
    f.head(DETACHED);
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let claim = crate::task_start::StartClaim {
        session_id: "caller".into(),
        request_id: "request".into(),
    };
    let startup = |origin, role| NativeStartup {
        session_id: "fixture-worker",
        session_prompt: None,
        hold_for_model: false,
        display_type: None,
        creator_epic_id: None,
        session_file_path: None,
        fresh_conversation: false,
        task_guidance_role: role,
        role: pivan_domain::session_idle::Role::Implementation,
        origin,
        shell_context: Some(PiRpcShellContextInput {
            task_path: Some(f.task.to_str().unwrap().into()),
            ..Default::default()
        }),
        app_handle: app.handle().clone(),
        state: Arc::new(Mutex::new(HashMap::new())),
        numeric_id: 1,
        workspace_root: f.workspace.clone(),
        ownership: None,
        duty: None,
    };
    for (origin, role) in [
        (LaunchOrigin::Ordinary, Some("task-worker")),
        (LaunchOrigin::TaskStart(&claim), None),
        (LaunchOrigin::Successor("successor"), None),
        (LaunchOrigin::Repair("repair"), None),
    ] {
        let error = pi_live::start(&mut startup(origin, role)).unwrap_err();
        let rejection: Value =
            serde_json::from_str(error.strip_prefix("PIVAN_PRESPAWN_REJECTED:").unwrap()).unwrap();
        assert_eq!(rejection["sessionId"], "fixture-worker");
        assert!(rejection["message"]
            .as_str()
            .unwrap()
            .contains("No worker was spawned for T2391"));
    }
    assert!(startup(LaunchOrigin::Ordinary, None).admit().is_ok());
    assert!(
        startup(LaunchOrigin::Creator(&claim), Some("guided-create"))
            .admit()
            .is_ok()
    );
    f.head("ref: refs/heads/main\n");
    assert!(startup(LaunchOrigin::Ordinary, Some("task-worker"))
        .admit()
        .is_ok());
}
