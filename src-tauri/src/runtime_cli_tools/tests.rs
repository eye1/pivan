use super::*;
use std::os::unix::fs::PermissionsExt;

#[test]
fn managed_selection_preserves_origin_and_rejection() {
    for origin in ["managed", "fallback"] {
        let selected = crate::managed_git_tools::Selection {
            tool: "git".into(),
            minimum: "2.55.0".into(),
            path: "/tool path/git".into(),
            version: "2.55.0".into(),
            origin: origin.into(),
            reason: "compatible".into(),
            repair: "".into(),
        };
        let result = managed_row("git", Ok(selected));
        assert_eq!(result.source, origin);
        assert_eq!(result.component.path.as_deref(), Some("/tool path/git"));
        assert_eq!(result.component.status, "available");
    }
    let rejected = managed_row("gh", Err("no compatible candidate".into()));
    assert_eq!(rejected.component.status, "unavailable");
    assert!(rejected.component.reason.unwrap().contains("no compatible"));
    assert!(rejected.component.path.is_none());
}

#[test]
fn exact_python_path_does_not_fall_back() {
    let dir = tempfile::tempdir().unwrap();
    let python = dir.path().join("managed Python ü");
    for (version, status) in [
        ("Python 3.12.9", "available"),
        ("Python 3.13.0", "unsupported"),
        ("broken", "unsupported"),
    ] {
        std::fs::write(&python, format!("#!/bin/sh\nprintf '%s' '{version}'\n")).unwrap();
        std::fs::set_permissions(&python, std::fs::Permissions::from_mode(0o755)).unwrap();
        let result = probe_version(
            Some(python.to_string_lossy().into()),
            pivan_domain::readiness::python_version_is_supported,
        );
        assert_eq!(result.status, status);
        assert_eq!(result.path.as_deref(), python.to_str());
    }
    std::fs::remove_file(&python).unwrap();
    assert_eq!(
        probe_version(
            Some(python.to_string_lossy().into()),
            pivan_domain::readiness::python_version_is_supported
        )
        .status,
        "unavailable"
    );
    assert_eq!(
        probe_version(None, pivan_domain::readiness::python_version_is_supported).status,
        "unavailable"
    );
}

#[test]
fn pi_version_probe_requires_semver() {
    assert!(version_is_semver("1.8.0-rc.1"));
    assert!(!version_is_semver("not a version"));
}
