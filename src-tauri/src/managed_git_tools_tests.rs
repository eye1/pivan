use super::*;
use crate::test_support::{env_guard, EnvVarGuard, HomeGuard};
use std::path::Path;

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

#[test]
fn adapters_reuse_app_owned_path_and_repair_changed_wrappers() {
    use std::os::unix::fs::PermissionsExt;

    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let home = temporary.path().canonicalize().unwrap();
    let _support = crate::app_paths::set_account_home_override(Some(home.clone()));
    let path = adapters().unwrap();
    assert!(path.starts_with(
        home.join(crate::app_paths::PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join("runtime/git-tools")
    ));
    let git = path.join("git");
    let gh = path.join("gh");
    let original = fs::read(&git).unwrap();
    let other = fs::read(&gh).unwrap();
    fs::write(&git, b"tampered").unwrap();
    fs::remove_file(&gh).unwrap();
    assert_eq!(path, adapters().unwrap());
    assert_eq!(fs::read(&git).unwrap(), original);
    assert_eq!(fs::read(&gh).unwrap(), other);
    assert_eq!(
        fs::metadata(git).unwrap().permissions().mode() & 0o777,
        0o755
    );
}

#[cfg(test)]
#[test]
fn native_selection_cache_tracks_managed_repair_and_shared_source_replacement() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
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

#[test]
fn app_git_launches_one_isolated_python_and_rejects_unsupported_managed_version() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let (python, _) = python().unwrap();
    let python = quote(&python);
    let _home = HomeGuard::set(&root);
    let store = root.join(".diagnostics");
    let _store = EnvVarGuard::set("PIVAN_STATE_LOG_DIR", &store);
    let _managed = EnvVarGuard::set("PIVAN_MANAGED_GIT_TOOLS_ROOT", root.join("absent"));
    let log = root.join("launches");
    let _log = EnvVarGuard::set("PYTHON_LAUNCH_LOG", &log);
    let interpreter = root.join("python shim's directory/python3");
    let _interpreter = EnvVarGuard::set("PIVAN_HARNESS_PYTHON", &interpreter);
    let git = root.join("bin/git");
    let git_log = root.join("git-launches");
    let _git_log = EnvVarGuard::set("GIT_LAUNCH_LOG", &git_log);
    let _path = EnvVarGuard::set(
        "PATH",
        format!("{}:/usr/bin:/bin", git.parent().unwrap().display()),
    );
    executable(
        &git,
        r#"printf '%s\n' "$1" >> "$GIT_LAUNCH_LOG"
if [ "$1" = --version ]; then echo 'git version 2.55.0'; exit; fi
printf '%s\n' "$1"; printf 'fixture error\n' >&2; exit 23"#,
    );
    let adapter = adapters().unwrap().join("git");
    let simulate = |version| {
        executable(
            &interpreter,
            &format!(
                r#"printf '%s %s\n' "$1" "$2" >> "$PYTHON_LAUNCH_LOG"
shift 2
exec {python} -I -B -c 'import runpy, sys; sys.version_info = {version}; sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0], run_name="__main__")' "$@""#
            ),
        );
    };
    simulate("(3, 11, 0)");
    let refused = Command::new(&adapter).arg("ignored").output().unwrap();
    assert_eq!(refused.status.code(), Some(127));
    assert!(String::from_utf8_lossy(&refused.stderr).contains("managed Python 3.12.x required"));
    assert!(!git_log.exists());
    assert!(!store.exists());
    assert!(!adapter.with_file_name(".git-selection").exists());
    simulate("(3, 12, 0)");
    let output = Command::new(&adapter)
        .arg("argument with spaces")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(23));
    assert_eq!(output.stdout, b"argument with spaces\n");
    assert_eq!(output.stderr, b"fixture error\n");
    let next = Command::new(&adapter).arg("warm call").output().unwrap();
    assert_eq!(next.status.code(), Some(23));
    assert_eq!(next.stdout, b"warm call\n");
    assert_eq!(fs::read_to_string(log).unwrap(), "-I -B\n-I -B\n-I -B\n");
    assert_eq!(
        fs::read_to_string(git_log).unwrap(),
        "--version\nargument with spaces\nwarm call\n"
    );
    fs::remove_file(interpreter).unwrap();
    let missing = Command::new(adapter).output().unwrap();
    assert_eq!(missing.status.code(), Some(127));
    assert!(String::from_utf8_lossy(&missing.stderr).contains("Install Pivan.pkg"));
}

#[cfg(test)]
#[test]
fn native_gh_child_git_and_shell_context_use_the_same_adapter_without_reordering_node() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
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
    let git_child_path = child_path("").unwrap();
    fs::write(
        &context,
        shell_context(git_child_path.trim_end_matches(':')),
    )
    .unwrap();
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

#[cfg(test)]
#[test]
fn native_recording_preserves_streams_context_and_one_record_per_actual_child() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    use std::io::{Read, Write};
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _home = HomeGuard::set(&root);
    let _workspace = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", &root);
    let _log = EnvVarGuard::set("PIVAN_STATE_LOG_DIR", root.join(".pivan-state-log"));
    let _managed = EnvVarGuard::set("PIVAN_MANAGED_GIT_TOOLS_ROOT", root.join("absent"));
    let _path = EnvVarGuard::set(
        "PATH",
        format!("{}:/usr/bin:/bin", root.join("bin").display()),
    );
    let _task = EnvVarGuard::set("PIVAN_TASK_PATH", root.join("epics/E0001-test/T0001-test"));
    let _session = EnvVarGuard::set("PIVAN_GIT_DIAGNOSTIC_SESSION", "inherited-session");
    let _call = EnvVarGuard::set("PIVAN_GIT_DIAGNOSTIC_CALL", "inherited|call");
    let _legacy_session = EnvVarGuard::set("PIVAN_LOG_ORIGIN_SESSION", "inherited-session");
    let _legacy_call = EnvVarGuard::set("PIVAN_LOG_ORIGIN_CALL", "inherited|call");
    let _parent = EnvVarGuard::set(
        "PIVAN_GIT_PARENT_OPERATION",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    let _receipt = EnvVarGuard::set("PIVAN_LOG_ORIGIN_RECEIPT", "foreign-capability");
    let _isolation = crate::test_support::IsolatedWorkspaceRootGuard::set(&root, &root);
    fs::create_dir_all(root.join("epics/E0001-test/T0001-test")).unwrap();
    fs::create_dir_all(root.join(".agents/skills")).unwrap();
    fs::write(root.join("README.md"), "fixture").unwrap();
    fs::write(root.join("AGENTS.md"), "fixture").unwrap();
    use std::os::unix::fs::PermissionsExt;
    let namespace = root.join(".pivan-state-log");
    fs::create_dir_all(namespace.join("local-ci-history")).unwrap();
    fs::set_permissions(&namespace, fs::Permissions::from_mode(0o755)).unwrap();
    fs::write(namespace.join("local-ci-history/sentinel"), b"history").unwrap();
    executable(&root.join("bin/git"), "if [ \"$1\" = --version ]; then echo 'git version 2.55.0'; elif [ \"$1\" = stream ]; then /bin/cat; elif [ \"$1\" = child ]; then git leaf; elif [ \"$1\" = fail ]; then echo 'fixture failure' >&2; exit 7; else echo leaf; fi");
    for key in ["PIVAN_GIT_PARENT_OPERATION", "PIVAN_LOG_ORIGIN_RECEIPT"] {
        assert_eq!(
            command("git")
                .get_envs()
                .find(|(name, _)| *name == key)
                .unwrap()
                .1,
            None
        );
    }
    let mut child = command("git")
        .arg("stream")
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(b"stream bytes\0\xff")
        .unwrap();
    let mut bytes = Vec::new();
    child
        .stdout
        .take()
        .unwrap()
        .read_to_end(&mut bytes)
        .unwrap();
    assert!(child.wait().unwrap().success());
    check_git_recording_operations(&bytes, &namespace, &root);
}

#[cfg(test)]
fn check_git_recording_operations(bytes: &[u8], namespace: &Path, root: &Path) {
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(bytes, b"stream bytes\0\xff");
    let result = with_operation_references(|| {
        let output = command("git").arg("fail").output().unwrap();
        assert_eq!(output.status.code(), Some(7));
        assert_eq!(output.stderr, b"fixture failure\n");
        Err::<(), _>("observed failure".into())
    });
    assert!(result
        .unwrap_err()
        .contains("[Pivan Git operation references: ["));
    assert!(command("git")
        .arg("child")
        .output()
        .unwrap()
        .status
        .success());
    assert_eq!(
        fs::metadata(namespace).unwrap().permissions().mode() & 0o777,
        0o755
    );
    assert_eq!(
        fs::read(namespace.join("local-ci-history/sentinel")).unwrap(),
        b"history"
    );
    let records: Vec<serde_json::Value> =
        fs::read_dir(root.join(".pivan-state-log/git-operations"))
            .unwrap()
            .filter_map(|entry| {
                let path = entry.unwrap().path();
                (path.extension().is_some_and(|ext| ext == "json"))
                    .then(|| serde_json::from_slice(&fs::read(path).unwrap()).unwrap())
            })
            .collect();
    assert_eq!(records.len(), 4);
    assert_eq!(
        records
            .iter()
            .filter(|record| record["producer"] == "native")
            .count(),
        3
    );
    assert_eq!(
        records
            .iter()
            .filter(|record| record["producer"] == "managed-adapter")
            .count(),
        1
    );
    assert!(records.iter().all(|record| record["lifecycle"] == "exited"));
    assert!(records
        .iter()
        .filter(|record| record["producer"] == "native")
        .all(|record| record["parentOperationId"].is_null()));
    assert!(records
        .iter()
        .all(|record| record["context"].get("taskPath").is_none()
            && record["context"].get("sessionId").is_none()
            && record["context"].get("toolCallId").is_none()));
    let nested = records
        .iter()
        .find(|record| record["producer"] == "managed-adapter")
        .unwrap();
    assert!(records
        .iter()
        .any(|record| record["operationId"] == nested["parentOperationId"]));
}

#[cfg(test)]
#[test]
fn native_attempted_references_explain_unspawned_and_unsafe_store() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    use std::os::unix::fs::PermissionsExt;
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _workspace = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", &root);
    let _log = EnvVarGuard::set("PIVAN_STATE_LOG_DIR", root.join(".pivan-state-log"));
    let _isolation = crate::test_support::IsolatedWorkspaceRootGuard::set(&root, &root);
    let _managed = EnvVarGuard::set("PIVAN_MANAGED_GIT_TOOLS_ROOT", root.join("absent"));
    let _path = EnvVarGuard::set(
        "PATH",
        format!("{}:/usr/bin:/bin", root.join("bin").display()),
    );
    executable(&root.join("bin/git"), "if [ \"$1\" = --version ]; then echo 'git version 2.55.0'; else printf out; printf err >&2; exit 23; fi");
    let namespace = root.join(".pivan-state-log");
    fs::create_dir(&namespace).unwrap();
    fs::set_permissions(&namespace, fs::Permissions::from_mode(0o777)).unwrap();
    let error = with_operation_references(|| {
        let _unspawned = command("git");
        let output = command("git").arg("fail").output().unwrap();
        assert_eq!(output.status.code(), Some(23));
        assert_eq!(output.stdout, b"out");
        assert_eq!(output.stderr, b"err");
        Err::<(), _>("observed failure".into())
    })
    .unwrap_err();
    let raw = error
        .split("[Pivan Git operation references: ")
        .nth(1)
        .unwrap()
        .strip_suffix(']')
        .unwrap();
    let references: Vec<serde_json::Value> = serde_json::from_str(raw).unwrap();
    assert_eq!(references.len(), 2);
    for reference in references {
        assert_eq!(reference["availability"], "unverified");
        assert_eq!(reference["reason"], "persistence-unverified");
        assert!(reference["recovery"]
            .as_str()
            .unwrap()
            .contains("git-record"));
        let output = python_command().unwrap()
            .args(["-I", "-B", "-c", "import sys,json; m={'__name__':'reader'}; exec(sys.argv[1],m); print(json.dumps(m['read_operation'](sys.argv[2])))"])
            .arg(SOURCE)
            .arg(reference["operationId"].as_str().unwrap())
            .output().unwrap();
        let lookup: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(lookup["availability"], "unavailable");
        assert_eq!(lookup["category"], "unsafe-storage");
        assert!(lookup["recovery"].as_str().unwrap().contains("permissions"));
    }
    assert!(!namespace.join("git-operations").exists());
}

#[cfg(test)]
#[test]
fn native_reader_correlates_helper_interval_then_observes_release_without_git_changes() {
    use std::io::{BufRead, BufReader, Write};
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _workspace = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", &root);
    let _log = EnvVarGuard::set("PIVAN_STATE_LOG_DIR", root.join(".pivan-state-log"));
    let _isolation = crate::test_support::IsolatedWorkspaceRootGuard::set(&root, &root);
    let initialized = command("git")
        .args(["init", "-b", "main"])
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(initialized.status.success());
    let committed = command("git")
        .args([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit",
            "--allow-empty",
            "-m",
            "initial",
        ])
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(committed.status.success());
    let index = fs::read(root.join(".git/index")).unwrap();
    let head = fs::read(root.join(".git/refs/heads/main")).unwrap();
    let agent = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tools/pivan-harness/runtime/agent");
    let mut helper = python_command().unwrap()
        .args(["-c", "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); import task_completion; root=Path(sys.argv[2]);\nwith task_completion.index_lock(root):\n print('held', flush=True); sys.stdin.readline()"])
        .arg(agent)
        .arg(&root)
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut ready = String::new();
    BufReader::new(helper.stdout.take().unwrap())
        .read_line(&mut ready)
        .unwrap();
    assert_eq!(ready, "held\n");
    let held = observe_index_lock(&root).unwrap();
    helper
        .stdin
        .take()
        .unwrap()
        .write_all(b"release\n")
        .unwrap();
    assert!(helper.wait().unwrap().success());
    assert_eq!(held["presence"], "present");
    assert_eq!(held["confidence"], "candidate");
    assert_eq!(held["holderReason"], "holder-inspection-unavailable");
    assert!(held["operations"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["relation"] == "candidate"));
    let absent = observe_index_lock(&root).unwrap();
    assert_eq!(absent["presence"], "absent");
    assert_eq!(absent["confidence"], "unknown");
    assert_eq!(fs::read(root.join(".git/index")).unwrap(), index);
    assert_eq!(fs::read(root.join(".git/refs/heads/main")).unwrap(), head);
}

#[cfg(test)]
#[test]
fn native_read_only_observation_and_real_git_streaming_preserve_checkout() {
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _workspace = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", &root);
    let _log = EnvVarGuard::set("PIVAN_STATE_LOG_DIR", root.join(".pivan-state-log"));
    let _isolation = crate::test_support::IsolatedWorkspaceRootGuard::set(&root, &root);
    fs::create_dir_all(root.join("epics")).unwrap();
    fs::create_dir_all(root.join(".agents/skills")).unwrap();
    fs::write(root.join("README.md"), "fixture").unwrap();
    fs::write(root.join("AGENTS.md"), "fixture").unwrap();
    let init = command("git")
        .args(["init", "-b", "main"])
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(
        init.status.success(),
        "{}",
        String::from_utf8_lossy(&init.stderr)
    );
    let hash = command("git")
        .args(["hash-object", "--stdin"])
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let output = hash.wait_with_output().unwrap();
    assert!(output.status.success());
    let first = observe_index_lock(&root).unwrap();
    assert_eq!(first["presence"], "absent");
    let lock = root.join(".git/index.lock");
    fs::write(&lock, b"fixture-owned").unwrap();
    let second = observe_index_lock(&root).unwrap();
    assert_eq!(second["presence"], "present");
    assert_eq!(second["confidence"], "unknown");
    assert_eq!(fs::read(&lock).unwrap(), b"fixture-owned");
    assert!(!root.join(".git/index").exists());
}

#[cfg(test)]
#[test]
fn native_optional_refresh_policy_preserves_real_index_and_required_writes() {
    use std::os::unix::fs::MetadataExt;
    let _env = env_guard();
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let _home = HomeGuard::set(&root);
    let _workspace = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", &root);
    let _log = EnvVarGuard::set("PIVAN_STATE_LOG_DIR", root.join("diagnostics"));
    let _isolation = crate::test_support::IsolatedWorkspaceRootGuard::set(&root, &root);
    let _optional = EnvVarGuard::set("GIT_OPTIONAL_LOCKS", "1");
    let run = |args: &[&str], optional: Option<&str>| {
        let mut child = command("git");
        child
            .current_dir(&root)
            .args(args)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_AUTHOR_NAME", "Fixture")
            .env("GIT_COMMITTER_NAME", "Fixture")
            .env("GIT_AUTHOR_EMAIL", "fixture@example.test")
            .env("GIT_COMMITTER_EMAIL", "fixture@example.test");
        if let Some(value) = optional {
            child.env("GIT_OPTIONAL_LOCKS", value);
        }
        child.output().unwrap()
    };
    assert!(run(&["init", "-b", "main"], None).status.success());
    fs::write(root.join("file"), b"authored bytes").unwrap();
    assert!(run(&["add", "file"], None).status.success());
    assert!(run(&["commit", "-m", "fixture"], None).status.success());
    let head = fs::read(root.join(".git/refs/heads/main")).unwrap();
    let index = root.join(".git/index");
    let stale = fs::read(&index).unwrap();
    assert!(python_command().unwrap().args(["-I", "-c", "import os,sys; p=sys.argv[1]; s=os.stat(p); os.utime(p,ns=(s.st_atime_ns,s.st_mtime_ns-2000000000))"])
        .arg(root.join("file")).status().unwrap().success());
    for (optional, no_optional, refresh) in [
        (None, false, false),
        (Some("0"), false, false),
        (Some("1"), false, true),
        (Some("1"), true, false),
    ] {
        fs::write(&index, &stale).unwrap();
        let before = fs::metadata(&index).unwrap();
        let args = if no_optional {
            vec![
                "--no-optional-locks",
                "status",
                "--porcelain",
                "--untracked-files=no",
            ]
        } else {
            vec!["status", "--porcelain", "--untracked-files=no"]
        };
        let output = run(&args, optional);
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(output.stdout.is_empty());
        assert_eq!(
            fs::read(&index).unwrap() != stale
                || fs::metadata(&index).unwrap().ino() != before.ino(),
            refresh
        );
    }
    fs::write(root.join("file"), b"required write").unwrap();
    assert!(run(&["add", "file"], None).status.success());
    assert!(run(&["commit", "-m", "required write"], None)
        .status
        .success());
    assert_ne!(fs::read(root.join(".git/refs/heads/main")).unwrap(), head);
    let before = fs::read(&index).unwrap();
    fs::write(root.join(".git/index.lock"), b"foreign lock").unwrap();
    assert!(!run(&["add", "file"], None).status.success());
    assert_eq!(fs::read(&index).unwrap(), before);
    assert_eq!(
        fs::read(root.join(".git/index.lock")).unwrap(),
        b"foreign lock"
    );
    assert_eq!(fs::read(root.join("file")).unwrap(), b"required write");
}
