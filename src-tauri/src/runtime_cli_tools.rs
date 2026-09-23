//! About-only inventory: selection stays with runtime policy owners; failures
//! remain individual rows and never invoke readiness, installation, or auth.
use crate::exec_env::{self, ExecResolution};
use crate::pi_runtime::{self};
use pivan_domain::readiness::PiRuntimeComponentDiagnostic;
use serde::Serialize;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RuntimeToolDiagnostic {
    id: &'static str,
    label: &'static str,
    source: String,
    #[serde(flatten)]
    component: PiRuntimeComponentDiagnostic,
}

fn row(
    id: &'static str,
    source: &str,
    component: PiRuntimeComponentDiagnostic,
) -> RuntimeToolDiagnostic {
    RuntimeToolDiagnostic {
        id,
        label: match id {
            "node" => "External Node",
            "python" => "Python",
            "pi" => "Pi",
            "git" => "Git",
            "gh" => "gh",
            _ => "npm",
        },
        source: source.into(),
        component,
    }
}

fn external_source(resolution: &ExecResolution) -> &'static str {
    match resolution {
        ExecResolution::InPath(_) => "app PATH",
        ExecResolution::KnownLocation(_) => "known location",
        ExecResolution::NotFound => "external",
    }
}

fn unavailable(path: Option<String>, reason: String) -> PiRuntimeComponentDiagnostic {
    PiRuntimeComponentDiagnostic {
        status: "unavailable".into(),
        path,
        version: None,
        reason: Some(reason),
    }
}

fn version_is_semver(version: &str) -> bool {
    let core = version
        .trim_start_matches('v')
        .split(['-', '+'])
        .next()
        .unwrap_or_default();
    let parts: Vec<_> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn probe_version(
    path: Option<String>,
    supported: fn(&str) -> bool,
) -> PiRuntimeComponentDiagnostic {
    let Some(program) = path.as_deref() else {
        return unavailable(None, "not found by Pivan's effective resolver".into());
    };
    let result = crate::diagnostic_probe::output(
        Command::new(program)
            .arg("--version")
            .env("PATH", exec_env::startup_safe_augmented_path()),
        Duration::from_secs(3),
    );
    match result {
        Ok(version) => {
            let valid = supported(&version);
            PiRuntimeComponentDiagnostic {
                status: if valid { "available" } else { "unsupported" }.into(),
                path,
                version: Some(version),
                reason: (!valid).then(|| "unsupported or malformed version".into()),
            }
        }
        Err(reason) => unavailable(path, reason),
    }
}

fn managed_row(
    id: &'static str,
    selection: Result<crate::managed_git_tools::Selection, String>,
) -> RuntimeToolDiagnostic {
    match selection {
        Ok(selected) => row(
            id,
            &selected.origin,
            PiRuntimeComponentDiagnostic {
                status: "available".into(),
                path: Some(selected.path),
                version: Some(selected.version),
                reason: Some(selected.reason),
            },
        ),
        Err(reason) => row(
            id,
            "managed / compatible fallback",
            unavailable(None, reason),
        ),
    }
}

pub(crate) fn collect(resource_dir: Option<&Path>) -> Vec<RuntimeToolDiagnostic> {
    // Parallel bounded collectors keep total latency near the slowest tool,
    // rather than multiplying six probe deadlines. The command runs off-thread.
    std::thread::scope(|scope| {
        let node_pi = scope.spawn(|| {
            let resolution = exec_env::resolve_executable("node");
            let node = row(
                "node",
                external_source(&resolution),
                pi_runtime::node_diagnostic(&resolution),
            );
            let (source, mut pi) = pi_runtime::selected_diagnostic(resource_dir, &resolution);
            if pi.status == "available" && !pi.version.as_deref().is_some_and(version_is_semver) {
                pi.status = "unsupported".into();
                pi.reason = Some("malformed Pi version".into());
            }
            if pi.status == "version-unknown" {
                pi.reason = Some(
                    "selected CLI version probe failed, returned no output, or timed out".into(),
                );
            }
            (node, row("pi", &source, pi))
        });
        let python = scope.spawn(|| {
            row(
                "python",
                "Pivan-managed",
                probe_version(
                    Some(crate::harness_runtime::INSTALLED_HARNESS_PYTHON.into()),
                    pivan_domain::readiness::python_version_is_supported,
                ),
            )
        });
        let gh = scope
            .spawn(|| managed_row("gh", crate::managed_git_tools::select_for_diagnostics("gh")));
        let git = scope.spawn(|| {
            managed_row(
                "git",
                crate::managed_git_tools::select_for_diagnostics("git"),
            )
        });
        let npm = scope.spawn(|| {
            let resolution = exec_env::resolve_executable("npm");
            row(
                "npm",
                external_source(&resolution),
                probe_version(resolution.path().map(str::to_string), version_is_semver),
            )
        });
        let failed = |id| {
            row(
                id,
                "unknown",
                unavailable(None, "diagnostic collector failed".into()),
            )
        };
        let (node, pi) = node_pi
            .join()
            .unwrap_or_else(|_| (failed("node"), failed("pi")));
        vec![
            node,
            python.join().unwrap_or_else(|_| failed("python")),
            pi,
            gh.join().unwrap_or_else(|_| failed("gh")),
            git.join().unwrap_or_else(|_| failed("git")),
            npm.join().unwrap_or_else(|_| failed("npm")),
        ]
    })
}

#[cfg(test)]
mod tests {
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
    fn exact_python_path_and_optional_npm_do_not_fall_back() {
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
        assert_eq!(probe_version(None, version_is_semver).status, "unavailable");
        assert!(version_is_semver("10.9.3"));
        assert!(!version_is_semver("not a version"));
    }
}
