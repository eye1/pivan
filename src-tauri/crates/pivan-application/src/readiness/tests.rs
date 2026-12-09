use super::{
    run_pi_readiness_check, run_prerequisite_checks, PiReadinessProbes, PrerequisiteProbes,
};
use pivan_domain::readiness::{
    check_result, evaluate_managed_python, evaluate_node, pi_auth_check_from_parsed,
    CheckResultFields, CommandRun, PiAuthCheckResult, PiAuthCheckStatus, PiAuthTarget, PiAuthType,
    PiRuntimeComponentDiagnostic, PiRuntimeDiagnostics, PiRuntimeIdentity, PrerequisiteCheckResult,
    RpcModelsRun,
};
use std::cell::RefCell;

#[derive(Clone, Copy)]
enum Failure {
    None,
    Resolve,
    Version,
    Rpc,
    Auth,
}
struct Probes {
    failure: Failure,
    selected: Option<String>,
    models: usize,
    found: bool,
    calls: RefCell<Vec<&'static str>>,
}
impl Probes {
    fn ready() -> Self {
        Self {
            failure: Failure::None,
            selected: Some("fixture/model".into()),
            models: 1,
            found: true,
            calls: RefCell::new(Vec::new()),
        }
    }
    fn record(&self, call: &'static str) {
        self.calls.borrow_mut().push(call);
    }
}
fn command(exit: Option<i32>, output: &str) -> CommandRun {
    CommandRun {
        command: "fixture probe".into(),
        exit_code: exit,
        stdout: output.into(),
        stderr: String::new(),
        timed_out: false,
        spawn_error: None,
    }
}
fn component() -> PiRuntimeComponentDiagnostic {
    PiRuntimeComponentDiagnostic {
        status: "available".into(),
        path: Some("/fixture/tool".into()),
        version: Some("fixture-version".into()),
        reason: None,
    }
}
impl PiReadinessProbes for Probes {
    type Runtime = ();
    fn diagnostics(&self) -> PiRuntimeDiagnostics {
        self.record("diagnostics");
        PiRuntimeDiagnostics {
            active_source: "system".into(),
            override_source: Some("system".into()),
            bundled_package: "fixture".into(),
            bundled_expected_version: "fixture-version".into(),
            bundled: component(),
            system: component(),
            node: component(),
            npm_role: "build only".into(),
        }
    }
    fn agent_settings(&self) -> (String, Option<String>) {
        self.record("settings");
        ("/fixture/agent".into(), self.selected.clone())
    }
    fn resolve(&self) -> Result<(Self::Runtime, PiRuntimeIdentity), String> {
        self.record("resolve");
        if matches!(self.failure, Failure::Resolve) {
            return Err("exact selected runtime missing; repair required".into());
        }
        Ok((
            (),
            PiRuntimeIdentity {
                source: "system".into(),
                pi_path: "/fixture/pi".into(),
            },
        ))
    }
    fn version(&self, _: &Self::Runtime) -> CommandRun {
        self.record("version");
        command(
            Some(if matches!(self.failure, Failure::Version) {
                7
            } else {
                0
            }),
            "fixture-version\n",
        )
    }
    fn models(&self, _: &Self::Runtime, selected: Option<&str>) -> RpcModelsRun {
        self.record("models");
        assert_eq!(selected, self.selected.as_deref());
        RpcModelsRun {
            command: "fixture rpc".into(),
            success: !matches!(self.failure, Failure::Rpc),
            output_summary: "fixture models".into(),
            model_count: self.models,
            selected_model_found: self.found,
        }
    }
    fn auth(&self, _: &Self::Runtime, target: PiAuthTarget) -> PrerequisiteCheckResult {
        self.record("auth");
        assert_eq!(target, PiAuthTarget::Model("fixture/model".into()));
        let failure = matches!(self.failure, Failure::Auth);
        pi_auth_check_from_parsed(
            &command(Some(if failure { 1 } else { 0 }), ""),
            &PiAuthCheckResult {
                status: if failure {
                    PiAuthCheckStatus::NotReady
                } else {
                    PiAuthCheckStatus::Ready
                },
                provider: "fixture".into(),
                reason: None,
                auth_type: Some(PiAuthType::ApiKey),
            },
        )
    }
}

#[test]
fn early_failure_preserves_report_and_stops_later_probes() {
    for (failure, status, calls, count) in [
        (
            Failure::Resolve,
            "missing",
            vec!["diagnostics", "settings", "resolve"],
            1,
        ),
        (
            Failure::Version,
            "unknown",
            vec!["diagnostics", "settings", "resolve", "version"],
            1,
        ),
        (
            Failure::Rpc,
            "rpc-failed",
            vec!["diagnostics", "settings", "resolve", "version", "models"],
            2,
        ),
    ] {
        let probes = Probes {
            failure,
            ..Probes::ready()
        };
        let report = run_pi_readiness_check(&probes);
        assert_eq!(report.status, status);
        assert_eq!(*probes.calls.borrow(), calls);
        assert_eq!(report.checks.len(), count);
        assert_eq!(report.setup_log.len(), count);
        assert_eq!(report.model_count, 0);
        assert_eq!(report.selected_model.as_deref(), Some("fixture/model"));
        assert!(report.smoke_command.is_none());
    }
}

#[test]
fn catalog_does_not_authorize_guessed_or_refreshing_authentication() {
    for (selected, found, models, status) in [
        (None, false, 2, "degraded"),
        (Some("fixture/missing".into()), false, 2, "degraded"),
        (Some("fixture/model".into()), false, 0, "no-model"),
    ] {
        let probes = Probes {
            selected,
            found,
            models,
            ..Probes::ready()
        };
        let report = run_pi_readiness_check(&probes);
        assert_eq!(report.status, status);
        assert_eq!(report.checks.last().unwrap().status, "pending");
        assert!(!probes.calls.borrow().contains(&"auth"));
    }
    let probes = Probes {
        failure: Failure::Auth,
        ..Probes::ready()
    };
    assert_eq!(run_pi_readiness_check(&probes).status, "degraded");
}

#[test]
fn successful_report_keeps_wire_fields_nulls_order_and_setup_log() {
    let report = run_pi_readiness_check(&Probes::ready());
    assert_eq!(report.status, "ready");
    assert_eq!(report.version.as_deref(), Some("fixture-version"));
    assert_eq!(
        report
            .checks
            .iter()
            .map(|c| c.id.as_str())
            .collect::<Vec<_>>(),
        [
            "pi-runtime",
            "pi-rpc",
            "pi-models",
            "pi-default-model",
            "pi-auth"
        ]
    );
    let value = serde_json::to_value(&report).unwrap();
    let mut fields = value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    fields.sort();
    assert_eq!(
        fields,
        [
            "activePiSource",
            "agentDir",
            "bundledPiPath",
            "bundledPiVersion",
            "checks",
            "modelCount",
            "nodePath",
            "nodeVersion",
            "npmRuntimeRole",
            "piPath",
            "selectedModel",
            "setupLog",
            "smokeCommand",
            "status",
            "summary",
            "systemPiPath",
            "systemPiVersion",
            "version"
        ]
    );
    assert!(value["checks"][4]["remediationCommand"].is_null());
    assert_eq!(
        report.setup_log.last().unwrap(),
        "Provider authentication: passed via `fixture probe`"
    );
}

#[test]
fn compatibility_uses_observation_not_presence_or_ambient_fallback() {
    for version in [
        "Python 3.11.9",
        "Python 3.14.0",
        "Python 3.12.bad",
        "Python 3.12.1.extra",
    ] {
        let check = evaluate_managed_python("/selected/python", &command(Some(0), version));
        assert_eq!(check.status, "failed");
        assert!(check
            .explanation
            .contains("System/PATH Python is not a substitute"));
    }
    assert_eq!(
        evaluate_managed_python("/selected/python", &command(Some(0), "Python 3.12.9")).status,
        "passed"
    );
    assert_eq!(
        evaluate_managed_python("/selected/python", &command(Some(1), "Python 3.12.9")).status,
        "failed"
    );
    for (version, expected) in [
        ("v22.18.0", "failed"),
        ("v22.19.0", "passed"),
        ("v24.0.0", "passed"),
        ("invalid", "failed"),
    ] {
        assert_eq!(evaluate_node(&command(Some(0), version)).status, expected);
    }
    let timed_out = CommandRun {
        timed_out: true,
        ..command(Some(0), "v24.0.0")
    };
    assert_eq!(evaluate_node(&timed_out).status, "failed");
}

struct Prerequisites(RefCell<Vec<&'static str>>);
impl Prerequisites {
    fn check(&self, id: &'static str, status: &str) -> PrerequisiteCheckResult {
        self.0.borrow_mut().push(id);
        check_result(CheckResultFields {
            id,
            title: id,
            severity: "warning",
            status,
            explanation: "fixture",
            command: None,
            output_summary: None,
            remediation_command: None,
            docs_url: None,
            retryable: true,
        })
    }
}
impl PrerequisiteProbes for Prerequisites {
    fn github_ssh(&self) -> PrerequisiteCheckResult {
        self.check("github-ssh", "failed")
    }
    fn gh_auth(&self) -> PrerequisiteCheckResult {
        self.check("gh-auth", "passed")
    }
    fn git(&self) -> PrerequisiteCheckResult {
        self.check("git", "passed")
    }
    fn github_keychain(&self) -> PrerequisiteCheckResult {
        self.check("github-keychain", "passed")
    }
    fn gui_pi_runtime(&self) -> PrerequisiteCheckResult {
        self.check("pi-runtime", "passed")
    }
    fn system_pi_cli(&self) -> PrerequisiteCheckResult {
        self.check("system-pi-cli", "warning")
    }
    fn python3(&self) -> PrerequisiteCheckResult {
        self.check("python3", "failed")
    }
    fn node(&self) -> PrerequisiteCheckResult {
        self.check("node", "passed")
    }
    fn npm(&self) -> PrerequisiteCheckResult {
        self.check("npm", "warning")
    }
    fn workspace_template_drift(&self) -> PrerequisiteCheckResult {
        self.check("workspace-template", "warning")
    }
    fn harness_validation(&self) -> PrerequisiteCheckResult {
        self.check("harness-validation", "failed")
    }
}
#[test]
fn prerequisites_keep_probe_order_transport_alternative_and_report_order() {
    let probes = Prerequisites(RefCell::new(Vec::new()));
    let report = run_prerequisite_checks(&probes);
    assert_eq!(
        *probes.0.borrow(),
        [
            "github-ssh",
            "gh-auth",
            "git",
            "github-keychain",
            "pi-runtime",
            "system-pi-cli",
            "python3",
            "node",
            "npm",
            "workspace-template",
            "harness-validation"
        ]
    );
    assert_eq!(
        report
            .checks
            .iter()
            .map(|c| c.id.as_str())
            .collect::<Vec<_>>(),
        [
            "git",
            "github-access",
            "github-ssh",
            "github-keychain",
            "gh-auth",
            "pi-runtime",
            "system-pi-cli",
            "python3",
            "node",
            "npm",
            "workspace-template",
            "harness-validation"
        ]
    );
    assert_eq!(report.checks[1].status, "passed");
    assert_eq!(report.checks[7].status, "failed");
    assert_eq!(report.checks[11].status, "failed");
    assert_eq!(report.setup_log.len(), 12);
}
