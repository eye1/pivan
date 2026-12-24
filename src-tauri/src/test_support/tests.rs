use super::{relaunch_for_env_isolation, EnvVarGuard};
use std::ffi::OsStr;

#[test]
#[should_panic(expected = "use relaunch_for_env_isolation()")]
fn path_write_requires_an_isolated_test_process() {
    let _path = EnvVarGuard::set("PATH", "/fixture/bin");
}

#[test]
fn isolated_path_write_is_restored_on_drop() {
    if relaunch_for_env_isolation() {
        return;
    }
    let original = std::env::var_os("PATH");
    {
        let _path = EnvVarGuard::set("PATH", "/fixture/bin");
        assert_eq!(
            std::env::var_os("PATH").as_deref(),
            Some(OsStr::new("/fixture/bin"))
        );
    }
    assert_eq!(std::env::var_os("PATH"), original);
}
