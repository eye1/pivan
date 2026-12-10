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

fn fake_node(root: &Path, version: &str) -> PathBuf {
    let node = root
        .join(BUNDLED_NODE_RESOURCE_DIR)
        .join_many(BUNDLED_NODE_RELATIVE_PATH);
    fs::create_dir_all(node.parent().unwrap()).unwrap();
    fs::write(&node, format!("#!/bin/sh\necho {version}\n")).unwrap();
    let mut permissions = fs::metadata(&node).unwrap().permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(&node, permissions).unwrap();
    node
}

fn fake_system_pi(root: &Path, version: &str) -> String {
    let pi = root.join("pi");
    fs::write(&pi, format!("#!/bin/sh\necho {version}\n")).unwrap();
    let mut permissions = fs::metadata(&pi).unwrap().permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(&pi, permissions).unwrap();
    pi.to_string_lossy().to_string()
}

fn ambient_node_only_environment() -> crate::test_support::TestEnvironmentGuard {
    let guard = crate::test_support::env_guard();
    std::env::remove_var(BUNDLED_NODE_DIR_ENV);
    guard
}

#[test]
fn about_reports_selected_artifact_and_never_substitutes_missing_override() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    let cli = fake_bundled_cli(dir.path());
    fake_node(dir.path(), "v22.24.0");
    let (source, selected) =
        selected_diagnostic_with(Some(dir.path()), None, &ExecResolution::NotFound);
    assert_eq!(source, "bundled");
    assert_eq!(selected.path.as_deref(), cli.to_str());
    assert_eq!(selected.status, "available");
    let (source, selected) =
        selected_diagnostic_with(Some(dir.path()), Some("system"), &ExecResolution::NotFound);
    assert_eq!(source, "system");
    assert_eq!(selected.status, "missing");
    assert!(selected.path.is_none());
    let system = ExecResolution::InPath(fake_system_pi(dir.path(), "0.87.1"));
    let (_, selected) = selected_diagnostic_with(Some(dir.path()), Some("system-pi"), &system);
    assert_eq!(selected.path.as_deref(), system.path());
    assert_eq!(selected.version.as_deref(), Some("0.87.1"));
    fake_node(dir.path(), "v22.18.0");
    let (_, selected) = selected_diagnostic_with(Some(dir.path()), None, &system);
    assert_eq!(selected.status, "unavailable");
    assert!(selected.reason.unwrap().contains("22.19.0"));
}

#[test]
fn bundled_default_uses_bundled_node_and_ignores_system_pi_and_external_node() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    let cli = fake_bundled_cli(dir.path());
    let node = fake_node(dir.path(), "v22.24.0");
    let spec = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap();

    assert_eq!(spec.source, "bundled");
    assert_eq!(spec.program, node.to_string_lossy());
    assert_eq!(spec.args_prefix, vec![cli.to_string_lossy().to_string()]);
}

#[test]
fn system_override_uses_system_pi() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    fake_bundled_cli(dir.path());
    let spec = resolve_pi_command_with(
        Some(dir.path()),
        Some("system"),
        ExecResolution::KnownLocation("/usr/local/bin/pi".to_string()),
    )
    .unwrap();

    assert_eq!(spec.source, "system");
    assert_eq!(spec.program, "/usr/local/bin/pi");
    assert!(spec.args_prefix.is_empty());
}

#[test]
fn bundled_default_fails_with_reinstall_hint_when_bundled_node_is_missing() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    fake_bundled_cli(dir.path());
    let error = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap_err();

    assert!(error.contains("Bundled Node.js runtime missing"));
    assert!(error.contains("Reinstall Pivan"));
}

#[test]
fn bundled_default_rejects_non_executable_bundled_node() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    fake_bundled_cli(dir.path());
    let node = fake_node(dir.path(), "v22.24.0");
    fs::set_permissions(&node, fs::Permissions::from_mode(0o644)).unwrap();
    let error =
        resolve_pi_command_with(Some(dir.path()), None, ExecResolution::NotFound).unwrap_err();

    assert!(error.contains("missing or not executable"));
}

#[test]
fn bundled_default_fails_when_artifact_is_missing() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    fake_node(dir.path(), "v22.24.0");
    let error = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap_err();

    assert!(error.contains("Bundled Pi CLI artifact missing"));
}

#[test]
fn diagnostics_report_bundled_node_and_active_source() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    let cli = fake_bundled_cli(dir.path());
    let node = fake_node(dir.path(), "v22.24.0");
    let diagnostics = diagnostics_with(
        Some(dir.path()),
        Some("system"),
        ExecResolution::InPath("/bin/pi".to_string()),
    );

    assert_eq!(diagnostics.active_source, "system");
    assert_eq!(diagnostics.override_source.as_deref(), Some("system"));
    assert_eq!(
        diagnostics.bundled.path.as_deref(),
        Some(cli.to_string_lossy().as_ref())
    );
    assert_eq!(diagnostics.node.version.as_deref(), Some("v22.24.0"));
    assert_eq!(diagnostics.node.path.as_deref(), node.to_str());
    assert_eq!(diagnostics.node.status, "available");
}

#[test]
fn diagnostics_report_missing_bundled_node_with_expected_path() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    let node = node_diagnostic(Some(dir.path()));

    assert_eq!(node.status, "missing");
    assert!(node
        .path
        .as_deref()
        .unwrap()
        .ends_with("bundled-node/bin/node"));
    assert!(node.reason.unwrap().contains("Reinstall Pivan"));
}

#[test]
fn bundled_default_rejects_old_bundled_node() {
    let _env = ambient_node_only_environment();
    let dir = tempdir().unwrap();
    fake_bundled_cli(dir.path());
    fake_node(dir.path(), "v22.18.0");
    let error = resolve_pi_command_with(
        Some(dir.path()),
        None,
        ExecResolution::InPath("/bin/pi".to_string()),
    )
    .unwrap_err();

    assert!(error.contains("22.19.0 or newer"));
    assert!(error.contains("22.18.0"));
}

#[test]
fn bundled_node_dir_override_wins_over_resource_dir() {
    let _env = ambient_node_only_environment();
    let resource = tempdir().unwrap();
    let override_root = tempdir().unwrap();
    let node = override_root.path().join("bin/node");
    fs::create_dir_all(node.parent().unwrap()).unwrap();
    fs::write(&node, "#!/bin/sh\necho v22.24.0\n").unwrap();
    fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
    let _override =
        crate::test_support::EnvVarGuard::set(BUNDLED_NODE_DIR_ENV, override_root.path());

    assert_eq!(
        bundled_node(Some(resource.path())).unwrap(),
        node.to_string_lossy()
    );
}
