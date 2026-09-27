//! Connected characterization: real selection, subprocesses and report mapping.
#![cfg(unix)]
use super::*;
use crate::test_support::{env_guard, HomeGuard};
use std::fs;

struct Environment(Vec<(&'static str, Option<std::ffi::OsString>)>);
impl Environment {
    fn set(values: &[(&'static str, &std::ffi::OsStr)]) -> Self {
        Self(
            values
                .iter()
                .map(|(key, value)| {
                    let old = env::var_os(key);
                    env::set_var(key, value);
                    (*key, old)
                })
                .collect(),
        )
    }
}
impl Drop for Environment {
    fn drop(&mut self) {
        for (key, value) in &self.0 {
            match value {
                Some(value) => env::set_var(key, value),
                None => env::remove_var(key),
            }
        }
    }
}
fn executable(path: &Path, text: &str) {
    use std::os::unix::fs::PermissionsExt;
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn workspace_template_check_rejects_unavailable_or_relative_roots() {
    for root in ["", "relative", "/not-a-pivan-fixture-T1051"] {
        assert!(run_workspace_template_check(root).is_err());
    }
}

#[test]
fn readiness_story_preserves_inputs_and_distinguishes_catalog_from_auth() {
    let _env = env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let agent = home.path().join(".pi/agent");
    fs::create_dir_all(&agent).unwrap();
    let settings = r#"{"defaultProvider":"fixture","defaultModel":"model","unknown":"preserve"}"#;
    fs::write(agent.join("settings.json"), settings).unwrap();
    fs::write(
        agent.join("auth.json"),
        "credential fixture: never read or change",
    )
    .unwrap();
    let bin = home.path().join("bin");
    let pi = bin.join("pi");
    let _selected = Environment::set(&[
        ("PATH", bin.as_os_str()),
        ("PI_CODING_AGENT_DIR", agent.as_os_str()),
        ("PIVAN_PI_RPC_SOURCE", std::ffi::OsStr::new("system")),
    ]);
    let fixture = |auth: &str| {
        format!(
            r#"#!/bin/sh
case "$*" in
  --version) printf 'fixture-pi\n' ;;
  'auth check --model fixture/model --json --no-refresh') {auth} ;;
  '--mode rpc --offline --no-context-files --no-extensions --no-skills --no-prompt-templates --no-themes --no-session')
    read -r request
    printf '%s\n' '{{"success":true,"data":{{"models":[{{"provider":"fixture","id":"model"}}]}}}}' ;;
  *) exit 93 ;;
esac
"#
        )
    };
    executable(&pi, &fixture("printf '%s\\n' '{\"status\":\"not_ready\",\"provider\":\"fixture\",\"reason\":\"credentials_not_configured\"}'; exit 1"));
    let report = run_pi_readiness_check(None);
    assert_eq!(report.status, "degraded");
    assert_eq!(report.model_count, 1);
    assert_eq!(
        report
            .checks
            .iter()
            .map(|check| check.id.as_str())
            .collect::<Vec<_>>(),
        [
            "pi-runtime",
            "pi-rpc",
            "pi-models",
            "pi-default-model",
            "pi-auth"
        ]
    );
    assert_eq!(report.checks.last().unwrap().status, "warning");
    executable(&pi, &fixture("printf '%s\\n' '{\"status\":\"ready\",\"provider\":\"fixture\",\"authType\":\"api_key\"}'"));
    let ready = run_pi_readiness_check(None);
    assert_eq!(ready.status, "ready");
    assert_eq!(ready.active_pi_source, "system");
    assert_eq!(ready.pi_path.as_deref(), pi.to_str());
    assert_eq!(ready.version.as_deref(), Some("fixture-pi"));
    assert_eq!(
        ready.checks.last().unwrap().output_summary.as_deref(),
        Some("status: ready; provider: fixture; auth type: api_key")
    );
    executable(&pi, "#!/bin/sh\nexit 9\n");
    let unavailable = run_pi_readiness_check(None);
    assert_eq!(unavailable.status, "unknown");
    assert_eq!(unavailable.checks.len(), 1);
    assert_eq!(
        fs::read_to_string(agent.join("settings.json")).unwrap(),
        settings
    );
    assert_eq!(
        fs::read_to_string(agent.join("auth.json")).unwrap(),
        "credential fixture: never read or change"
    );
}

#[test]
fn native_validation_rejects_nonzero_and_uncorrelated_envelopes_without_writes() {
    let root = tempfile::tempdir().unwrap();
    let cli = root.path().join(".test-bin/pivan-harness");
    fs::write(
        root.path().join("checklist.md"),
        "protected workspace bytes",
    )
    .unwrap();
    for (code, id, expected) in [
        (0, "request['id']", "passed"),
        (7, "request['id']", "failed"),
        (0, "'wrong'", "failed"),
    ] {
        executable(
            &cli,
            &format!(
                r#"#!/usr/bin/env python3
import json, sys
request = json.load(sys.stdin)
assert request['operation'] == 'workspace.validate'
assert request['payload'] == {{}}
print(json.dumps({{'version':1, 'id':{id}, 'operation':request['operation'], 'ok':True,
 'result':{{'exitCode':{code}, 'stdout':'fixture validation', 'stderr':''}}, 'effects':[], 'error':None}}))
"#
            ),
        );
        let result = check_harness_validation(Some(root.path()));
        assert_eq!(result.status, expected, "{:?}", result.output_summary);
        assert_eq!(
            fs::read_to_string(root.path().join("checklist.md")).unwrap(),
            "protected workspace bytes"
        );
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
    }
}
