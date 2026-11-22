use super::*;
use crate::test_support::{env_guard, EnvVarGuard};

#[test]
fn missing_home_uses_account_home_and_unknown_home_stays_unresolved() {
    let _environment = env_guard();
    let _home = EnvVarGuard::set("HOME", "");
    let account = tempfile::tempdir().unwrap();
    let account_override = set_account_home_override(Some(account.path().to_path_buf()));
    assert_eq!(
        pivan_app_support_dir(),
        Some(account.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR))
    );
    drop(account_override);
    assert_eq!(pivan_app_support_dir(), None);
    assert_eq!(pivan_repositories_root(), None);
    assert_eq!(pivan_worktrees_root(), None);
}

#[test]
fn explicit_roots_do_not_require_a_home() {
    let _environment = env_guard();
    let _home = EnvVarGuard::set("HOME", "");
    let _repositories = EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", "/fixture/repositories");
    let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", "/fixture/worktrees");
    assert_eq!(
        pivan_repositories_root(),
        Some(PathBuf::from("/fixture/repositories"))
    );
    assert_eq!(
        pivan_worktrees_root(),
        Some(PathBuf::from("/fixture/worktrees"))
    );
}
