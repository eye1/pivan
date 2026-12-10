use super::*;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use tempfile::tempdir;

fn fake_bundled_cli(root: &Path) -> PathBuf {
    let cli = root
        .join(BUNDLED_PI_RESOURCE_DIR)
        .join_many(BUNDLED_PI_CLI_RELATIVE_PATH);
    fs::create_dir_all(cli.parent().unwrap()).unwrap();
    fs::write(&cli, format!("console.log('{BUNDLED_PI_VERSION}')\n")).unwrap();
    cli
}

fn fake_node(root: &Path, version: &str) -> String {
    let node = root.join("node");
    fs::write(&node, format!("#!/bin/sh\necho {version}\n")).unwrap();
    let mut permissions = fs::metadata(&node).unwrap().permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(&node, permissions).unwrap();
    node.to_string_lossy().to_string()
}

#[test]
fn about_reports_selected_artifact_and_never_substitutes_missing_override() {
    let dir = tempdir().unwrap();
    let cli = fake_bundled_cli(dir.path());
    let node = ExecResolution::KnownLocation(fake_node(dir.path(), "v22.22.0"));
    let (source, selected) =
        selected_diagnostic_with(Some(dir.path()), None, &node, &ExecResolution::NotFound);
    assert_eq!(source, "bundled");
    assert_eq!(selected.path.as_deref(), cli.to_str());
    assert_eq!(selected.status, "available");
    let (source, selected) = selected_diagnostic_with(
        Some(dir.path()),
        Some("system"),
        &node,
        &ExecResolution::NotFound,
    );
    assert_eq!(source, "system");
    assert_eq!(selected.status, "missing");
    assert!(selected.path.is_none());
    let system = ExecResolution::InPath(fake_node(dir.path(), "0.87.1"));
    let (_, selected) = selected_diagnostic_with(
        Some(dir.path()),
        Some("system-pi"),
        &ExecResolution::NotFound,
        &system,
    );
    assert_eq!(selected.path.as_deref(), system.path());
    assert_eq!(selected.version.as_deref(), Some("0.87.1"));
    let old_node = ExecResolution::InPath(fake_node(dir.path(), "v22.18.0"));
    let (_, selected) = selected_diagnostic_with(Some(dir.path()), None, &old_node, &system);
    assert_eq!(selected.status, "unavailable");
    assert!(selected.reason.unwrap().contains("22.19.0"));
}

#[test]
fn bundled_default_uses_external_node_and_ignores_system_pi() {
    let dir = tempdir().unwrap();
    let cli = fake_bundled_cli(dir.path());
    let node = fake_node(dir.path(), "v22.22.0");
    let spec = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::InPath(node.clone()),
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap();

    assert_eq!(spec.source, "bundled");
    assert_eq!(spec.program, node);
    assert_eq!(spec.args_prefix, vec![cli.to_string_lossy().to_string()]);
}

#[test]
fn system_override_uses_system_pi() {
    let dir = tempdir().unwrap();
    fake_bundled_cli(dir.path());
    let spec = resolve_pi_command_with(
        Some(dir.path()),
        Some("system"),
        ExecResolution::InPath("/bin/node".to_string()),
        ExecResolution::KnownLocation("/usr/local/bin/pi".to_string()),
    )
    .unwrap();

    assert_eq!(spec.source, "system");
    assert_eq!(spec.program, "/usr/local/bin/pi");
    assert!(spec.args_prefix.is_empty());
}

#[test]
fn bundled_default_fails_when_node_is_missing() {
    let dir = tempdir().unwrap();
    fake_bundled_cli(dir.path());
    let error = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::NotFound,
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap_err();

    assert!(error.contains("External Node.js runtime not found"));
}

#[test]
fn bundled_default_fails_when_artifact_is_missing() {
    let dir = tempdir().unwrap();
    let node = fake_node(dir.path(), "v22.22.0");
    let error = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::InPath(node),
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap_err();

    assert!(error.contains("Bundled Pi CLI artifact missing"));
}

#[test]
fn diagnostics_report_active_source_and_node_version() {
    let dir = tempdir().unwrap();
    let cli = fake_bundled_cli(dir.path());
    let node = fake_node(dir.path(), "v22.22.0");
    let diagnostics = diagnostics_with(
        Some(dir.path()),
        Some("system"),
        ExecResolution::InPath(node),
        ExecResolution::InPath("/bin/pi".to_string()),
    );

    assert_eq!(diagnostics.active_source, "system");
    assert_eq!(diagnostics.override_source.as_deref(), Some("system"));
    assert_eq!(
        diagnostics.bundled.path.as_deref(),
        Some(cli.to_string_lossy().as_ref())
    );
    assert_eq!(diagnostics.node.version.as_deref(), Some("v22.22.0"));
}

#[test]
fn bundled_default_rejects_old_external_node() {
    let dir = tempdir().unwrap();
    fake_bundled_cli(dir.path());
    let node = fake_node(dir.path(), "v22.18.0");
    let error = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::InPath(node),
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap_err();

    assert!(error.contains("22.19.0 or newer"));
    assert!(error.contains("22.18.0"));
}
