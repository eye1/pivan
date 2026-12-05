use super::*;
use crate::test_support::{env_guard, IsolatedWorkspaceRootGuard};

fn make_workspace(root: &Path) {
    fs::create_dir_all(root.join("epics")).unwrap();
    fs::write(root.join("AGENTS.md"), "# Fixture\n").unwrap();
    fs::write(root.join("README.md"), "# Fixture\n").unwrap();
}

#[test]
fn selected_workspace_round_trip_and_session_values_are_isolated() {
    let _env = env_guard();
    let dir = tempfile::tempdir().unwrap();
    let first = dir.path().join("first workspace");
    let second = dir.path().join("second workspace");
    make_workspace(&first);
    make_workspace(&second);
    let home = dir.path().join("home");
    fs::create_dir(&home).unwrap();
    {
        let _roots = IsolatedWorkspaceRootGuard::set(&first, &home);
        let root = first.to_str().unwrap();
        assert!(!get(root).unwrap());
        assert_eq!(session_value(&first), "0");
        assert!(!state_path().unwrap().exists());
        assert!(set(root, true).unwrap());
        assert!(get(root).unwrap());
        assert_eq!(session_value(&first), "1");
        assert!(set(second.to_str().unwrap(), true).is_err());
    }
    {
        let _roots = IsolatedWorkspaceRootGuard::set(&second, &home);
        assert!(!get(second.to_str().unwrap()).unwrap());
        assert_eq!(session_value(&second), "0");
    }
    let _roots = IsolatedWorkspaceRootGuard::set(&first, &home);
    assert!(get(first.to_str().unwrap()).unwrap());
    assert!(!set(first.to_str().unwrap(), false).unwrap());
    assert_eq!(session_value(&first), "0");
}

#[test]
fn corrupt_state_is_not_overwritten_and_session_falls_back_off() {
    let _env = env_guard();
    let dir = tempfile::tempdir().unwrap();
    make_workspace(dir.path());
    let _roots = IsolatedWorkspaceRootGuard::set(dir.path(), dir.path());
    let path = state_path().unwrap();
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, "malformed").unwrap();
    let root = dir.path().to_str().unwrap();
    assert!(get(root).is_err());
    assert!(set(root, true).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), "malformed");
    assert_eq!(session_value(dir.path()), "0");
}
