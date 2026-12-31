use super::test_support::{protected_account_home, PROTECTED_HOME_OVERRIDE};
use super::*;
use crate::test_support::{env_guard, relaunch_for_env_isolation, EnvVarGuard};

#[test]
fn the_os_account_home_is_protected_without_a_fixture_override() {
    let home = protected_account_home().expect("Unix account home must resolve");
    let fixture = super::test_support::isolate_app_support_home(home.to_path_buf()).unwrap();
    assert_ne!(fixture, home);
    assert!(!super::test_support::outside_protected_support(
        &home
            .join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join("repositories")
    ));
}

#[test]
fn writing_duty_does_not_touch_the_protected_home() {
    if relaunch_for_env_isolation() {
        return;
    }
    let home = tempfile::tempdir().unwrap();
    PROTECTED_HOME_OVERRIDE.with(|slot| slot.set(home.path().to_path_buf()).unwrap());
    let _home = EnvVarGuard::set("HOME", home.path());

    crate::duty::cutoff("/fixture/workspace");

    assert!(!home.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR).exists());
    assert!(pivan_app_support_dir().unwrap().join("duty.json").is_file());
}

#[test]
fn inherited_roots_inside_the_protected_home_are_ignored_without_an_env_guard() {
    if relaunch_for_env_isolation() {
        return;
    }
    let protected_home = tempfile::tempdir().unwrap();
    let fixture_home = tempfile::tempdir().unwrap();
    PROTECTED_HOME_OVERRIDE.with(|slot| slot.set(protected_home.path().to_path_buf()).unwrap());
    let _home = EnvVarGuard::set("HOME", fixture_home.path());
    let protected_support = protected_home.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR);
    let _repositories =
        EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", protected_support.join("repos"));
    let _worktrees = EnvVarGuard::set("PIVAN_WORKTREE_ROOT", protected_support.join("trees"));

    let fixture_support = fixture_home.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR);
    assert_eq!(
        (pivan_repositories_root(), pivan_worktrees_root()),
        (
            Some(fixture_support.join(PIVAN_REPOSITORIES_DIR_NAME)),
            Some(fixture_support.join(PIVAN_WORKTREES_DIR_NAME)),
        )
    );
}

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
