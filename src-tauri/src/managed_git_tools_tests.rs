use super::*;
use crate::test_support::{env_guard, EnvVarGuard, HomeGuard};
use std::path::Path;

// Explicit function guards also identify this separate file as test-only to
// the repository's production-source guardrail scanner.
#[cfg(test)]
fn executable(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

#[cfg(test)]
fn fake_git(path: &Path, version: &str, label: &str) {
    executable(path, &format!(
        "if [ \"$1\" = --version ]; then echo 'git version {version}'; else printf '{label}|%s\\n' \"$1\"; fi"
    ));
}

#[cfg(test)]
#[test]
fn native_selection_cache_tracks_managed_repair_and_shared_source_replacement() {
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _home = HomeGuard::set(&root);
    let managed = root.join("managed");
    let _managed = EnvVarGuard::set("PIVAN_MANAGED_GIT_TOOLS_ROOT", &managed);
    let _path = EnvVarGuard::set(
        "PATH",
        format!(
            "{}:{}:/usr/bin:/bin",
            root.join("old").display(),
            root.join("fallback").display()
        ),
    );
    fake_git(&root.join("old/git"), "2.24.3", "old-must-not-run");
    fake_git(&root.join("fallback/git"), "2.56.0", "fallback");
    let backing = root.join("brew/git");
    fake_git(&backing, "2.55.0", "managed");
    let entry = managed.join("bin/git");
    executable(
        &entry,
        &format!(
            "# Pivan Git/gh adapter\n# Pivan Git/gh source: {}\nexit 99",
            serde_json::json!({"source":backing, "version":"2.55.0"})
        ),
    );

    let selected = select("git").unwrap();
    assert_eq!(selected.origin, "managed", "{selected:?}");
    assert_eq!(selected.version, "2.55.0");
    let diagnostic = select_for_diagnostics("git").unwrap();
    assert_eq!(diagnostic.path, selected.path);
    assert_eq!(diagnostic.origin, "managed");
    assert!(selected.diagnostic().contains("git >= 2.55.0"));
    let output = command("git").arg("argument with spaces").output().unwrap();
    assert!(output.status.success());
    assert_eq!(
        String::from_utf8_lossy(&output.stdout),
        "managed|argument with spaces\n"
    );

    fake_git(&backing, "2.43.0", "old-must-not-run");
    let selected = select("git").unwrap();
    assert_eq!(selected.origin, "fallback");
    let diagnostic = select_for_diagnostics("git").unwrap();
    assert_eq!(diagnostic.origin, "fallback");
    assert_eq!(diagnostic.path, selected.path);
    assert!(selected.reason.contains("2.43.0 below minimum"));
    // A new managed source must invalidate fallback cache without waiting for TTL.
    let repaired = root.join("brew/repaired-git");
    fake_git(&repaired, "2.55.0", "repaired");
    executable(
        &entry,
        &format!(
            "# Pivan Git/gh adapter\n# Pivan Git/gh source: {}\nexit 99",
            serde_json::json!({"source":repaired, "version":"2.55.0"})
        ),
    );
    let selected = select("git").unwrap();
    assert_eq!(selected.origin, "managed", "{selected:?}");
    let output = Command::new("/bin/bash")
        .args(["-c", "git 'nested argument'"])
        .env("PATH", child_path(&std::env::var("PATH").unwrap()).unwrap())
        .env_remove("BASH_ENV")
        .output()
        .unwrap();
    assert!(output.status.success());
    assert!(String::from_utf8_lossy(&output.stdout).starts_with("repaired|nested argument\n"));
}

#[cfg(test)]
#[test]
fn missing_selected_python_fails_without_ambient_fallback() {
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _home = HomeGuard::set(&root);
    let _selected = EnvVarGuard::set("PIVAN_HARNESS_PYTHON", root.join("missing-python"));
    let _path = EnvVarGuard::set("PATH", "/usr/bin:/bin");

    let error = select("git").unwrap_err();
    assert!(error.contains("Selected Pivan-managed Python"), "{error}");
    assert!(error.contains("repair Install Pivan.pkg"), "{error}");
}

#[cfg(test)]
#[test]
fn native_gh_child_git_and_shell_context_use_the_same_adapter_without_reordering_node() {
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _home = HomeGuard::set(&root);
    let _managed = EnvVarGuard::set("PIVAN_MANAGED_GIT_TOOLS_ROOT", root.join("absent"));
    let path = format!(
        "{}:{}:/usr/bin:/bin",
        root.join("old").display(),
        root.join("new").display()
    );
    let _path = EnvVarGuard::set("PATH", &path);
    fake_git(&root.join("old/git"), "2.24.3", "old-must-not-run");
    fake_git(&root.join("new/git"), "2.55.0", "selected-git");
    executable(&root.join("old/node"), "echo original-node");
    executable(&root.join("new/gh"), "if [ \"$1\" = --version ]; then echo 'gh version 2.98.0'; else git 'from gh'; node --version; fi");
    let diagnostic = select_for_diagnostics("gh").unwrap();
    assert_eq!(diagnostic.origin, "fallback");
    assert_eq!(diagnostic.path, root.join("new/gh").to_string_lossy());
    let mut gh = command("gh");
    assert_eq!(
        gh.get_program(),
        root.join("new/gh"),
        "selection diagnostic: {:?}",
        select("gh")
    );
    let output = gh.arg("local-fixture").output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(
        String::from_utf8_lossy(&output.stdout),
        "selected-git|from gh\noriginal-node\n"
    );
    let context = root.join("BASH_ENV");
    fs::write(&context, shell_context().unwrap()).unwrap();
    let output = Command::new("/bin/bash")
        .args(["-c", "git 'from Bash'; node --version"])
        .env("BASH_ENV", context)
        .env("PATH", path)
        .output()
        .unwrap();
    assert!(output.status.success());
    assert_eq!(
        String::from_utf8_lossy(&output.stdout),
        "selected-git|from Bash\noriginal-node\n"
    );
}
