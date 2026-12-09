#[cfg(test)]
mod tests;
use pivan_domain::readiness::{
    auth_target_missing, build_pi_readiness_report, build_setup_log, check_github_access,
    default_model_check_status, pi_models_check, pi_readiness_outcome, pi_rpc_check,
    pi_runtime_unavailable_check, pi_runtime_version_check, resolve_pi_auth_target, CommandRun,
    PiAuthTarget, PiReadinessFacts, PiReadinessReport, PiRuntimeDiagnostics, PiRuntimeIdentity,
    PrerequisiteCheckReport, PrerequisiteCheckResult, RpcModelsRun,
};

pub trait PiReadinessProbes {
    type Runtime;
    fn diagnostics(&self) -> PiRuntimeDiagnostics;
    fn agent_settings(&self) -> (String, Option<String>);
    fn resolve(&self) -> Result<(Self::Runtime, PiRuntimeIdentity), String>;
    fn version(&self, runtime: &Self::Runtime) -> CommandRun;
    fn models(&self, runtime: &Self::Runtime, selected: Option<&str>) -> RpcModelsRun;
    fn auth(&self, runtime: &Self::Runtime, target: PiAuthTarget) -> PrerequisiteCheckResult;
}

pub trait PrerequisiteProbes {
    fn github_ssh(&self) -> PrerequisiteCheckResult;
    fn gh_auth(&self) -> PrerequisiteCheckResult;
    fn git(&self) -> PrerequisiteCheckResult;
    fn github_keychain(&self) -> PrerequisiteCheckResult;
    fn gui_pi_runtime(&self) -> PrerequisiteCheckResult;
    fn system_pi_cli(&self) -> PrerequisiteCheckResult;
    fn python3(&self) -> PrerequisiteCheckResult;
    fn node(&self) -> PrerequisiteCheckResult;
    fn npm(&self) -> PrerequisiteCheckResult;
    fn workspace_template_drift(&self) -> PrerequisiteCheckResult;
    fn harness_validation(&self) -> PrerequisiteCheckResult;
}

pub fn run_prerequisite_checks(probes: &impl PrerequisiteProbes) -> PrerequisiteCheckReport {
    let github_ssh = probes.github_ssh();
    let gh_auth = probes.gh_auth();
    let github_access = check_github_access(&github_ssh, &gh_auth);

    let checks = vec![
        probes.git(),
        github_access,
        github_ssh,
        probes.github_keychain(),
        gh_auth,
        probes.gui_pi_runtime(),
        probes.system_pi_cli(),
        probes.python3(),
        probes.node(),
        probes.npm(),
        probes.workspace_template_drift(),
        probes.harness_validation(),
    ];

    let setup_log = build_setup_log(&checks);

    PrerequisiteCheckReport { checks, setup_log }
}

pub fn run_pi_readiness_check(probes: &impl PiReadinessProbes) -> PiReadinessReport {
    let runtime_diagnostics = probes.diagnostics();
    let (agent_dir_text, selected_model) = probes.agent_settings();
    let mut checks = Vec::new();

    let (runtime, pi_command) = match probes.resolve() {
        Ok(command) => command,
        Err(error) => {
            checks.push(pi_runtime_unavailable_check(&runtime_diagnostics, &error));
            return build_pi_readiness_report(
                ("missing".to_string(), error, None),
                PiReadinessFacts {
                    pi_path: None,
                    version: None,
                    selected_model,
                    model_count: 0,
                    agent_dir: &agent_dir_text,
                    runtime_diagnostics: &runtime_diagnostics,
                    checks,
                },
            );
        }
    };

    let version_run = probes.version(&runtime);
    let version = version_run
        .success()
        .then(|| version_run.stdout.trim().to_string())
        .filter(|value| !value.is_empty());
    checks.push(pi_runtime_version_check(
        &version_run,
        &pi_command,
        &runtime_diagnostics,
    ));

    if !version_run.success() {
        return build_pi_readiness_report(
            (
                "unknown".to_string(),
                "Pi was found, but the CLI version check failed.".to_string(),
                None,
            ),
            PiReadinessFacts {
                pi_path: Some(pi_command.pi_path.clone()),
                version,
                selected_model,
                model_count: 0,
                agent_dir: &agent_dir_text,
                runtime_diagnostics: &runtime_diagnostics,
                checks,
            },
        );
    }

    let rpc = probes.models(&runtime, selected_model.as_deref());
    checks.push(pi_rpc_check(&rpc));

    if !rpc.success {
        return build_pi_readiness_report(
            (
                "rpc-failed".to_string(),
                "Pi is installed, but RPC startup/readiness failed.".to_string(),
                None,
            ),
            PiReadinessFacts {
                pi_path: Some(pi_command.pi_path.clone()),
                version,
                selected_model,
                model_count: 0,
                agent_dir: &agent_dir_text,
                runtime_diagnostics: &runtime_diagnostics,
                checks,
            },
        );
    }

    checks.push(pi_models_check(rpc.model_count));
    checks.push(default_model_check_status(
        &selected_model,
        rpc.selected_model_found,
    ));
    let auth_target = resolve_pi_auth_target(&selected_model, rpc.selected_model_found);
    let auth_check = match auth_target {
        Some(target) => probes.auth(&runtime, target),
        None => auth_target_missing(),
    };
    checks.push(auth_check.clone());

    let outcome = pi_readiness_outcome(
        rpc.model_count,
        &selected_model,
        rpc.selected_model_found,
        &auth_check,
    );
    build_pi_readiness_report(
        outcome,
        PiReadinessFacts {
            pi_path: Some(pi_command.pi_path.clone()),
            version,
            selected_model,
            model_count: rpc.model_count,
            agent_dir: &agent_dir_text,
            runtime_diagnostics: &runtime_diagnostics,
            checks,
        },
    )
}
