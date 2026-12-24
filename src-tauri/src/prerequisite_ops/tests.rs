use super::*;
use crate::test_support::{env_guard, HomeGuard};
use std::ffi::OsString;
use std::fs;

struct PathGuard(Option<OsString>);
impl PathGuard {
    fn set(value: &str) -> Self {
        let previous = env::var_os("PATH");
        env::set_var("PATH", value);
        Self(previous)
    }
}
impl Drop for PathGuard {
    fn drop(&mut self) {
        match &self.0 {
            Some(previous) => env::set_var("PATH", previous),
            None => env::remove_var("PATH"),
        }
    }
}

fn write_executable(path: &Path, body: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, body).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(path).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(path, perms).unwrap();
    }
}

#[test]
fn rpc_models_read_error_reaps_the_probe() {
    let scratch = tempfile::tempdir().unwrap();
    let pid_path = scratch.path().join("probe.pid");
    let command = pi_runtime::PiCommandSpec {
        source: "fixture".into(),
        program: "/bin/sh".into(),
        args_prefix: vec![
            "-c".into(),
            r#"printf '%s\n' "$$" > "$1"; printf '\377\n'; exec /bin/sleep 60"#.into(),
            "probe-fixture".into(),
            pid_path.to_str().unwrap().into(),
        ],
        pi_path: "/bin/sh".into(),
    };
    let result = run_rpc_models_check(&command, None);
    let pid: libc::pid_t = fs::read_to_string(pid_path)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    let mut status = 0;
    let waited = unsafe { libc::waitpid(pid, &mut status, libc::WNOHANG) };
    let error = std::io::Error::last_os_error();
    if waited == 0 {
        unsafe {
            libc::kill(pid, libc::SIGKILL);
            libc::waitpid(pid, &mut status, 0);
        }
    }
    assert!(!result.success);
    assert!(result
        .output_summary
        .starts_with("failed to read Pi RPC response:"));
    assert_eq!(waited, -1, "probe was not reaped by the readiness check");
    assert_eq!(error.raw_os_error(), Some(libc::ECHILD));
}

#[test]
fn test_github_ssh_authenticated_detects_github_success_message() {
    assert!(github_ssh_authenticated(
        "Hi user! You've successfully authenticated, but GitHub does not provide shell access."
    ));
    assert!(!github_ssh_authenticated(
        "git@github.com: Permission denied (publickey)."
    ));
}

fn ssh_run(output: &str, timed_out: bool) -> CommandRun {
    CommandRun {
        command: "ssh -T git@github.com".to_string(),
        exit_code: Some(255),
        stdout: String::new(),
        stderr: output.to_string(),
        timed_out,
        spawn_error: None,
    }
}

#[test]
fn test_classify_github_ssh_authenticated() {
    let run = ssh_run(
        "Hi user! You've successfully authenticated, but GitHub does not provide shell access.",
        false,
    );
    assert_eq!(classify_github_ssh(&run), GithubSshState::Authenticated);
}

#[test]
fn test_classify_github_ssh_not_authorized() {
    let run = ssh_run(
            "Warning: Permanently added 'github.com' (ED25519) to the list of known hosts.\ngit@github.com: Permission denied (publickey).",
            false,
        );
    assert_eq!(classify_github_ssh(&run), GithubSshState::NotAuthorized);
}

#[test]
fn test_classify_github_ssh_network_states() {
    assert_eq!(
        classify_github_ssh(&ssh_run("", true)),
        GithubSshState::NetworkOrTimeout
    );
    assert_eq!(
        classify_github_ssh(&ssh_run(
            "ssh: Could not resolve hostname github.com",
            false
        )),
        GithubSshState::NetworkOrTimeout
    );
    assert_eq!(
        classify_github_ssh(&ssh_run(
            "ssh: connect to host github.com port 22: Operation timed out",
            false
        )),
        GithubSshState::NetworkOrTimeout
    );
}

#[test]
fn test_classify_github_ssh_unknown_for_unrecognized_output() {
    assert_eq!(
        classify_github_ssh(&ssh_run("some unexpected ssh diagnostic", false)),
        GithubSshState::Unknown
    );
}

#[test]
fn test_credential_helper_uses_keychain_detects_osxkeychain() {
    assert!(credential_helper_uses_keychain("osxkeychain"));
    assert!(credential_helper_uses_keychain(
        "osxkeychain\n!/opt/homebrew/bin/gh auth git-credential"
    ));
    assert!(!credential_helper_uses_keychain(""));
    assert!(!credential_helper_uses_keychain("store"));
}

#[test]
fn test_summarize_credential_helper_reports_empty_and_configured() {
    assert_eq!(
        summarize_credential_helper("  \n "),
        "no credential.helper configured"
    );
    assert_eq!(
        summarize_credential_helper("osxkeychain\n"),
        "credential.helper: osxkeychain"
    );
}

fn prerequisite_for_transport(id: &str, title: &str, status: &str) -> PrerequisiteCheckResult {
    check_result(CheckResultFields {
        id,
        title,
        severity: "warning",
        status,
        explanation: "transport fixture",
        command: None,
        output_summary: None,
        remediation_command: None,
        docs_url: None,
        retryable: true,
    })
}

#[test]
fn test_check_github_access_accepts_either_transport() {
    let ssh_ready = prerequisite_for_transport("github-ssh", "GitHub SSH", "passed");
    let ssh_failed = prerequisite_for_transport("github-ssh", "GitHub SSH", "failed");
    let gh_ready = prerequisite_for_transport("gh-auth", "GitHub CLI", "passed");
    let gh_failed = prerequisite_for_transport("gh-auth", "GitHub CLI", "warning");

    let ssh_only = check_github_access(&ssh_ready, &gh_failed);
    assert_eq!(ssh_only.status, "passed");
    assert!(ssh_only
        .explanation
        .contains("SSH is ready; HTTPS/GitHub CLI auth is optional"));

    let https_only = check_github_access(&ssh_failed, &gh_ready);
    assert_eq!(https_only.status, "passed");
    assert!(https_only
        .explanation
        .contains("HTTPS/GitHub CLI auth is ready"));
}

#[test]
fn test_run_github_auth_setup_git_requires_confirmation() {
    let err = match run_github_auth_setup_git(false) {
        Ok(_) => panic!("setup-git unexpectedly ran without confirmation"),
        Err(err) => err,
    };
    assert!(err.contains("explicit confirmation"));
}

#[test]
fn test_check_github_access_fails_when_no_transport_is_ready() {
    let ssh_failed = prerequisite_for_transport("github-ssh", "GitHub SSH", "failed");
    let gh_failed = prerequisite_for_transport("gh-auth", "GitHub CLI", "warning");

    let access = check_github_access(&ssh_failed, &gh_failed);

    assert_eq!(access.id, "github-access");
    assert_eq!(access.severity, "required");
    assert_eq!(access.status, "failed");
    assert!(access.explanation.contains("at least one GitHub transport"));
}

#[cfg(unix)]
#[test]
fn managed_python_probe_is_read_only_exact_path_and_recovers() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let dir = tempfile::tempdir().unwrap();
    let program = dir.path().join("managed python");
    let path = program.to_str().unwrap();
    let probe_to_exit = || check_managed_python(path, None);
    let missing = probe_to_exit();
    assert_eq!(missing.id, "python3");
    assert_eq!(missing.status, "failed");
    assert_eq!(missing.severity, "required");
    assert!(missing.retryable);
    assert!(missing.remediation_command.is_none());
    assert!(missing.explanation.contains("Install Pivan.pkg"));
    assert!(missing.explanation.contains("Retry checks"));
    assert!(missing.command.unwrap().contains(path));
    assert!(!program.exists());
    symlink(dir.path().join("absent"), &program).unwrap();
    assert_eq!(probe_to_exit().status, "failed");
    std::fs::remove_file(&program).unwrap();
    std::fs::write(&program, "#!/bin/sh\nprintf 'Python 3.12.14\\n'\n").unwrap();
    std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(probe_to_exit().status, "failed");
    assert_eq!(
        std::fs::metadata(&program).unwrap().permissions().mode() & 0o777,
        0o644
    );
    std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
    let healthy = probe_to_exit();
    assert_eq!(healthy.status, "passed", "{:?}", healthy.output_summary);
    for body in [
        "printf 'Python 3.8.2\\n'",
        "printf 'Python 3.14.0\\n'",
        "printf 'Python 3.12.bad\\n'",
        "printf 'Python 3.12.14\\n'; exit 7",
    ] {
        let source = format!("#!/bin/sh\n{body}\n");
        std::fs::write(&program, &source).unwrap();
        assert_eq!(probe_to_exit().status, "failed", "{body}");
        assert_eq!(std::fs::read_to_string(&program).unwrap(), source);
    }
    std::fs::write(&program, "#!/bin/sh\nexec /bin/sleep 10\n").unwrap();
    let start = Instant::now();
    let timed_out = check_managed_python(path, Some(Duration::from_millis(500)));
    assert_eq!(timed_out.status, "failed");
    assert!(timed_out.output_summary.unwrap().contains("timed out"));
    assert!(start.elapsed() < Duration::from_secs(2));
    std::fs::write(&program, "#!/bin/sh\nprintf 'Python 3.12.14\\n'\n").unwrap();
    assert_eq!(probe_to_exit().status, "passed");
}

#[test]
fn test_python_version_policy_requires_managed_3_12() {
    assert!(python_version_is_supported("Python 3.12.14\n"));
    for output in [
        "Python 3.8.2",
        "Python 3.9.0",
        "Python 3.14.0",
        "Python 4.12.0",
        "not a version",
        "Python 3.12",
        "Python 3.12.bad",
        "Python 3.12.1rc1",
        "Python 3.12.1.extra",
        "noise 3.12.1",
    ] {
        assert!(!python_version_is_supported(output), "{output}");
    }
}

#[test]
fn test_summarize_run_reports_timeout_without_output_noise() {
    let run = CommandRun {
        command: "example".to_string(),
        exit_code: None,
        stdout: "partial".to_string(),
        stderr: String::new(),
        timed_out: true,
        spawn_error: None,
    };

    assert_eq!(
        summarize_run(&run),
        "command timed out before it could prompt or hang"
    );
}

#[test]
fn test_run_command_closes_stdin_for_non_interactive_checks() {
    let run = run_command(
            "python3",
            &[
                "-c",
                "import sys; data = sys.stdin.read(); print('stdin-eof' if data == '' else 'stdin-data')",
            ],
            None,
            Duration::from_secs(3),
        );

    assert!(run.success(), "{}", summarize_run(&run));
    assert_eq!(run.stdout.trim(), "stdin-eof");
}

#[test]
fn test_shell_quote_preserves_simple_commands_and_quotes_spaces() {
    assert_eq!(shell_quote("git"), "git");
    assert_eq!(shell_quote("Pivan App.app"), "'Pivan App.app'");
}

#[test]
fn test_parse_rpc_models_response_counts_models_and_matches_default() {
    let raw = r#"{
          "type":"response",
          "command":"get_available_models",
          "success":true,
          "data":{"models":[
            {"provider":"anthropic","id":"claude-sonnet-4"},
            {"provider":"openai","id":"gpt-5"}
          ]}
        }"#;

    assert_eq!(
        parse_rpc_models_response(raw, Some("openai/gpt-5")).unwrap(),
        (2, true)
    );
    assert_eq!(
        parse_rpc_models_response(raw, Some("google/gemini")).unwrap(),
        (2, false)
    );
}

#[test]
fn test_parse_rpc_models_response_rejects_missing_models() {
    let err = parse_rpc_models_response(r#"{"success":true,"data":{}}"#, None).unwrap_err();
    assert!(err.contains("data.models"));
}

#[test]
fn test_parse_pi_auth_check_result_accepts_expected_nonzero_statuses() {
    let not_ready = parse_pi_auth_check_result(
            r#"{"status":"not_ready","provider":"qwen-token-plan-individual","reason":"credentials_not_configured","authType":"api_key"}"#,
            Some(1),
        )
        .unwrap();
    assert_eq!(not_ready.status, PiAuthCheckStatus::NotReady);
    assert_eq!(not_ready.provider, "qwen-token-plan-individual");
    assert_eq!(
        not_ready.reason,
        Some(PiAuthReason::CredentialsNotConfigured)
    );
    assert_eq!(not_ready.auth_type, Some(PiAuthType::ApiKey));

    let invalid = parse_pi_auth_check_result(
        r#"{"status":"invalid","provider":"baseten","reason":"invalid_state"}"#,
        Some(2),
    )
    .unwrap();
    assert_eq!(invalid.status, PiAuthCheckStatus::Invalid);
    assert_eq!(invalid.provider, "baseten");
}

#[test]
fn test_parse_pi_auth_check_result_rejects_secret_and_malformed_output() {
    let secret = parse_pi_auth_check_result(
        r#"{"status":"ready","provider":"openai","credentials":{"apiKey":"sk-test"}}"#,
        Some(0),
    )
    .unwrap_err();
    assert!(secret.contains("credential-bearing"));

    let unknown = parse_pi_auth_check_result(
        r#"{"status":"ready","provider":"openai","reason":"new_reason"}"#,
        Some(0),
    )
    .unwrap_err();
    assert!(unknown.contains("unsupported"));
}

#[test]
fn test_pi_auth_check_mapping_uses_safe_json_no_refresh_command() {
    let ready = CommandRun {
        command: "pi auth check --model openai/gpt-5 --json --no-refresh".to_string(),
        exit_code: Some(0),
        stdout: r#"{"status":"ready","provider":"openai","authType":"api_key"}"#.to_string(),
        stderr: String::new(),
        timed_out: false,
        spawn_error: None,
    };
    let check = map_pi_auth_check_run(&ready);
    assert_eq!(check.id, "pi-auth");
    assert_eq!(check.status, "passed");
    assert!(check
        .command
        .as_deref()
        .unwrap()
        .contains("--json --no-refresh"));
    assert!(!check.command.as_deref().unwrap().contains("--credentials"));
    assert_eq!(
        check.output_summary.as_deref(),
        Some("status: ready; provider: openai; auth type: api_key")
    );

    let mismatch = CommandRun {
        exit_code: Some(2),
        ..ready
    };
    let check = map_pi_auth_check_run(&mismatch);
    assert_eq!(check.status, "warning");
    assert!(check
        .output_summary
        .as_deref()
        .unwrap_or_default()
        .contains("expected Some(0)"));
}

#[test]
fn test_resolve_pi_auth_target_never_selects_first_catalog_item() {
    assert_eq!(
        resolve_pi_auth_target(&Some("openai/gpt-5".to_string()), true),
        Some(PiAuthTarget::Model("openai/gpt-5".to_string()))
    );
    assert_eq!(
        resolve_pi_auth_target(&Some("openai/missing".to_string()), false),
        None
    );
    assert_eq!(resolve_pi_auth_target(&None, false), None);
}

#[test]
fn test_pi_readiness_outcome_requires_auth_ready_for_ready_status() {
    let auth_pending = check_result(CheckResultFields {
        id: "pi-auth",
        title: "Provider authentication",
        severity: "warning",
        status: "pending",
        explanation: "not checked",
        command: None,
        output_summary: None,
        remediation_command: None,
        docs_url: None,
        retryable: true,
    });
    let auth_ready = PrerequisiteCheckResult {
        status: "passed".to_string(),
        ..auth_pending.clone()
    };

    assert_eq!(
        pi_readiness_outcome(2, &Some("openai/gpt-5".to_string()), true, &auth_pending).0,
        "degraded"
    );
    assert_eq!(
        pi_readiness_outcome(2, &Some("openai/gpt-5".to_string()), true, &auth_ready).0,
        "ready"
    );
}

#[test]
fn test_read_selected_model_from_settings() {
    let temp = tempfile::tempdir().unwrap();
    let settings_path = temp.path().join("settings.json");
    std::fs::write(
        &settings_path,
        r#"{"defaultProvider":"anthropic","defaultModel":"claude-sonnet-4"}"#,
    )
    .unwrap();

    assert_eq!(
        read_selected_model(&settings_path),
        Some("anthropic/claude-sonnet-4".to_string())
    );
}

#[test]
fn test_pi_model_remediations_copy_terminal_safe_commands() {
    let missing_models = pi_models_check(0);
    assert_eq!(missing_models.title, "Model catalog");
    assert_eq!(missing_models.remediation_command.as_deref(), Some("pi"));
    assert!(missing_models
        .explanation
        .contains("use Pi's `/login` flow"));
    assert!(missing_models
        .output_summary
        .as_deref()
        .unwrap_or_default()
        .contains("manual alternative"));

    let missing_default = default_model_check_status(&None, false);
    assert_eq!(missing_default.remediation_command.as_deref(), Some("pi"));
    assert!(missing_default
        .explanation
        .contains("use Pi's `/model` picker"));
    assert!(missing_default
        .output_summary
        .as_deref()
        .unwrap_or_default()
        .contains("manual alternative"));

    let mismatched_default = default_model_check_status(&Some("openai/missing".to_string()), false);
    assert_eq!(
        mismatched_default.remediation_command.as_deref(),
        Some("pi")
    );
    assert!(mismatched_default
        .explanation
        .contains("use Pi's `/model` picker"));
}

#[test]
fn test_check_gh_auth_reports_known_location_with_limited_path() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    if env::var("GITHUB_ACTIONS").is_ok() {
        return;
    }
    let _env = env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let _path = PathGuard::set("/bin");
    write_executable(
        &home.path().join(".local/bin/gh"),
        r#"#!/bin/sh
case "$*" in
  "--version") echo "gh version 2.98.0" ;;
  "auth status --hostname github.com") echo "Logged in to github.com" ;;
  *) echo "unexpected gh args: $*" >&2; exit 2 ;;
esac
"#,
    );

    let result = check_gh_auth();

    assert_eq!(result.status, "passed");
    assert!(result.explanation.contains("outside the app's launch PATH"));
    assert!(result.output_summary.unwrap().contains(GH_OFF_PATH_NOTE));
}
