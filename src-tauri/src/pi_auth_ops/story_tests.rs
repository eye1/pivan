use super::*;
use crate::test_support::{env_guard, EnvVarGuard};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::sync::mpsc;
use std::time::Duration;
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::Listener;

#[test]
fn native_auth_story_preserves_correlation_credentials_and_unrelated_configuration() {
    let _env = env_guard();
    let root = tempfile::Builder::new()
        .prefix("auth # story ")
        .tempdir()
        .unwrap();
    let _home = EnvVarGuard::set("HOME", root.path());
    let package = root
        .path()
        .join("node_modules/@earendil-works/pi-coding-agent");
    let core = package.join("dist/core");
    fs::create_dir_all(&core).unwrap();
    fs::create_dir_all(package.join("dist/bundle")).unwrap();
    fs::write(package.join("dist/bundle/cli.js"), "// fixture").unwrap();
    fs::write(package.join("package.json"), r#"{"type":"module"}"#).unwrap();
    fs::write(
        core.join("model-runtime.js"),
        include_str!("../../test-fixtures/auth-model-runtime.js"),
    )
    .unwrap();
    let original = br#"{"unrelated":"preserve-me"}"#;
    fs::write(core.join("credentials.json"), original).unwrap();
    let config = br#"{"ambient":true,"unknown":"preserve-config"}"#;
    fs::write(core.join("models.json"), config).unwrap();
    let node = root.path().join("bundled-node/bin/node");
    fs::create_dir_all(node.parent().unwrap()).unwrap();
    fs::write(
        &node,
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo v22.24.0; exit 0; fi\nexec '{}' \"$@\"\n",
            crate::exec_env::resolved_path("node").unwrap()
        ),
    )
    .unwrap();
    fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
    let _node_dir = EnvVarGuard::set("PIVAN_BUNDLED_NODE_DIR", root.path().join("bundled-node"));
    let _bundle = EnvVarGuard::set("PIVAN_BUNDLED_PI_CLI_DIR", root.path());
    let _source = EnvVarGuard::set("PIVAN_PI_RPC_SOURCE", "bundled");
    let _ambient = EnvVarGuard::set("SYNTHETIC_API_KEY", "ambient-fixture-only");
    let app = mock_builder()
        .manage(PiAuthOperationRegistry::default())
        .build(mock_context(noop_assets()))
        .unwrap();
    let (tx, rx) = mpsc::channel();
    app.listen(PI_AUTH_EVENT_NAME, move |event| {
        tx.send(serde_json::from_str::<JsonValue>(event.payload()).unwrap())
            .unwrap();
    });
    let list =
        || tauri::async_runtime::block_on(pi_auth_list_providers(app.handle().clone())).unwrap();
    assert_eq!(list().providers[0].status, "configured");
    assert!(!list().providers[0].stored_credential);
    let start = |id: &str| {
        tauri::async_runtime::block_on(pi_auth_start_login(
            app.handle().clone(),
            app.state(),
            Some(id.into()),
            "synthetic".into(),
            "oauth".into(),
            None,
        ))
        .unwrap()
    };
    let receive = || {
        rx.recv_timeout(Duration::from_secs(10))
            .expect("auth fixture event deadline")
    };
    let respond = |id: &str, prompt: &str, value: &str| {
        tauri::async_runtime::block_on(pi_auth_respond_prompt(
            app.state(),
            id.into(),
            prompt.into(),
            value.into(),
        ))
    };
    let started = {
        let _reader_ready = EnvVarGuard::set("PIVAN_TEST_AUTH_READER_READY", "1");
        start("story")
    };
    assert_eq!(started.operation_id, "story");
    check_auth_story_prompts_logout_and_rejections(
        &receive, &respond, &list, &core, config, &app, original,
    );
    check_auth_cancellation_and_terminals(&app, &start, &receive, &respond, &core, config);
}

#[cfg(test)]
fn check_auth_story_prompts_logout_and_rejections(
    receive: &impl Fn() -> JsonValue,
    respond: &impl Fn(&str, &str, &str) -> Result<(), String>,
    list: &impl Fn() -> crate::pi_auth_ops::PiAuthListResult,
    core: &std::path::Path,
    config: &[u8],
    app: &tauri::App<tauri::test::MockRuntime>,
    original: &[u8],
) {
    let url = receive();
    assert_eq!(url["event"]["type"], "auth_url");
    assert!(url["event"]["url"]
        .as_str()
        .unwrap()
        .ends_with(&"s".repeat(64)));
    let expect_reader_ready = |sequence| {
        let event = receive();
        assert_eq!(event["operationId"], "story");
        assert_eq!(event["event"]["type"], "fixture_reader_ready");
        assert_eq!(event["event"]["sequence"], sequence);
    };
    for (index, kind, answer) in [
        (1, "manual_code", "fixture-code"),
        (2, "select", "yes"),
        (3, "text", "fixture-label"),
        (4, "secret", "synthetic-secret-012345678901234567890"),
    ] {
        let event = receive();
        assert_eq!(event["operationId"], "story");
        assert_eq!(event["event"]["prompt"]["type"], kind);
        let prompt_id = format!("prompt-{index}");
        assert_eq!(event["event"]["prompt"]["id"], prompt_id);
        expect_reader_ready(2 * index - 1);
        respond("story", "wrong-id", "must-not-be-used").unwrap();
        expect_reader_ready(2 * index);
        respond("story", &prompt_id, answer).unwrap();
    }
    let complete = receive();
    assert_eq!(complete["event"]["type"], "complete");
    assert!(!complete.to_string().contains("synthetic-secret"));
    assert!(!complete.to_string().contains("fixture.invalid"));
    assert!(list().providers[0].stored_credential);
    let logout =
        tauri::async_runtime::block_on(pi_auth_logout(app.handle().clone(), "synthetic".into()))
            .unwrap();
    assert!(logout.ok);
    assert!(logout
        .message
        .contains("Environment variables and models.json config are unchanged"));
    assert_eq!(list().providers[0].status, "configured");
    assert!(!list().providers[0].stored_credential);
    assert_eq!(fs::read(core.join("models.json")).unwrap(), config);
    assert_eq!(
        std::env::var("SYNTHETIC_API_KEY").unwrap(),
        "ambient-fixture-only"
    );
    assert_eq!(
        serde_json::from_slice::<JsonValue>(&fs::read(core.join("credentials.json")).unwrap())
            .unwrap(),
        serde_json::from_slice::<JsonValue>(original).unwrap()
    );
    let failure = tauri::async_runtime::block_on(pi_auth_login(
        app.handle().clone(),
        "unknown".into(),
        "oauth".into(),
        None,
    ))
    .unwrap();
    assert!(!failure.ok);
    assert_eq!(failure.message, "Unknown provider unknown");
    let rejected = tauri::async_runtime::block_on(pi_auth_login(
        app.handle().clone(),
        "synthetic".into(),
        "unknown-method".into(),
        Some("x".repeat(40)),
    ))
    .unwrap();
    assert!(!rejected.ok);
    assert_eq!(rejected.message, "Rejected [redacted]");
}

#[cfg(test)]
fn check_auth_cancellation_and_terminals(
    app: &tauri::App<tauri::test::MockRuntime>,
    start: &impl Fn(&str) -> crate::pi_auth_ops::PiAuthStartResult,
    receive: &impl Fn() -> JsonValue,
    respond: &impl Fn(&str, &str, &str) -> Result<(), String>,
    core: &std::path::Path,
    config: &[u8],
) {
    start("cancel-a");
    start("cancel-b");
    let mut prompts = 0;
    while prompts < 2 {
        if receive()["event"]["type"] == "prompt" {
            prompts += 1;
        }
    }
    for id in ["cancel-a", "cancel-b", "already-absent"] {
        tauri::async_runtime::block_on(pi_auth_cancel_operation(
            app.handle().clone(),
            app.state(),
            id.into(),
        ))
        .unwrap();
        assert_eq!(
            respond(id, "prompt-1", "unused").unwrap_err(),
            "Pi auth operation is no longer running."
        );
    }
    assert_eq!(fs::read(core.join("models.json")).unwrap(), config);
    assert!(!app
        .state::<PiAuthOperationRegistry>()
        .inner
        .lock()
        .unwrap()
        .contains_key("cancel-a"));
    let mut cancelled = 0;
    let mut failed = 0;
    for _ in 0..5 {
        let event = receive();
        match event["event"]["type"].as_str() {
            Some("cancelled") => cancelled += 1,
            Some("failed") => failed += 1,
            other => panic!("unexpected auth terminal type: {other:?}"),
        }
        assert!(!event.to_string().contains("synthetic-secret"));
    }
    assert_eq!((cancelled, failed), (3, 2));
    assert!(app
        .state::<PiAuthOperationRegistry>()
        .inner
        .lock()
        .unwrap()
        .is_empty());
}
