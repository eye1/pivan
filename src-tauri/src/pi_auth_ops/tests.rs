use super::*;

#[test]
fn batch_decoder_preserves_malformed_lines_last_result_and_safe_error_contract() {
    use std::os::unix::process::ExitStatusExt;
    let mut output = std::process::Output {
        status: std::process::ExitStatus::from_raw(0),
        stdout: b"malformed synthetic-secret\n{\"kind\":\"unknown\"}\n{\"kind\":\"event\"}\n{\"kind\":\"result\",\"ok\":false}\n{\"kind\":\"result\",\"ok\":true}\n".to_vec(),
        stderr: b"first diagnostic\nsecond diagnostic".to_vec(),
    };
    let (result, events) = decode_batch_output(&output).unwrap();
    assert_eq!(result["ok"], true);
    assert_eq!(events, [JsonValue::Null]);
    output.status = std::process::ExitStatus::from_raw(256);
    assert_eq!(
        decode_batch_output(&output).unwrap_err(),
        "Pi auth bridge failed without a structured safe error."
    );
    output.stdout = b"{\"kind\":\"result\",\"ok\":false,\"error\":\"safe failure\"}\n".to_vec();
    assert_eq!(
        decode_batch_output(&output).unwrap().0["error"],
        "safe failure"
    );
    output.stdout = b"invalid synthetic-secret".to_vec();
    assert_eq!(
        decode_batch_output(&output).unwrap_err(),
        "Pi auth bridge returned no structured result: first diagnostic"
    );
}

#[test]
fn real_helper_timeout_and_cancel_leave_synthetic_store_unchanged() {
    let fixture = tempfile::tempdir().unwrap();
    let cli = fixture.path().join("dist/bundle/cli.js");
    let core = fixture.path().join("dist/core");
    std::fs::create_dir_all(cli.parent().unwrap()).unwrap();
    std::fs::create_dir_all(&core).unwrap();
    std::fs::write(fixture.path().join("package.json"), r#"{"type":"module"}"#).unwrap();
    std::fs::write(&cli, "// fixture").unwrap();
    std::fs::write(
        core.join("model-runtime.js"),
        include_str!("../../test-fixtures/auth-model-runtime.js"),
    )
    .unwrap();
    std::fs::write(core.join("credentials.json"), r#"{"unrelated":"keep"}"#).unwrap();
    std::fs::write(core.join("models.json"), r#"{"ambient":false}"#).unwrap();
    for cancel in [false, true] {
        // Only the test clock is shortened; production constant stays 90 seconds.
        let script = NODE_AUTH_HELPER.replace(
            "AUTH_HELPER_TIMEOUT_MS_PLACEHOLDER",
            if cancel { "5000" } else { "100" },
        );
        let mut child = Command::new("node")
            .args([
                "--input-type=module",
                "--eval",
                &script,
                "--",
                "--live-auth",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        writeln!(stdin, "{}", serde_json::json!({"op":"login","providerId":"synthetic","method":"api_key","cliPath":cli})).unwrap();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        stdout.read_line(&mut line).unwrap();
        assert_eq!(
            serde_json::from_str::<JsonValue>(&line).unwrap()["event"]["prompt"]["type"],
            "secret"
        );
        if cancel {
            writeln!(stdin, "{{\"kind\":\"cancel\"}}").unwrap();
        }
        line.clear();
        stdout.read_line(&mut line).unwrap();
        let result: JsonValue = serde_json::from_str(&line).unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(
            result["error"],
            if cancel {
                "Login cancelled by user"
            } else {
                "Timed out waiting for provider authentication"
            }
        );
        assert!(!child.wait().unwrap().success());
        assert_eq!(
            std::fs::read_to_string(core.join("credentials.json")).unwrap(),
            r#"{"unrelated":"keep"}"#
        );
        assert_eq!(
            std::fs::read_to_string(core.join("models.json")).unwrap(),
            r#"{"ambient":false}"#
        );
    }
}

#[test]
fn native_live_stream_skips_malformed_output_and_waits_before_removal() {
    #[derive(Default)]
    struct Capture(std::cell::RefCell<Vec<JsonValue>>);
    impl Events for Capture {
        fn emit(&self, id: &str, event: JsonValue) {
            assert_eq!(id, "fixture");
            self.0.borrow_mut().push(event);
        }
    }
    for complete in [false, true] {
        let script = if complete {
            "console.log('malformed synthetic-secret'); console.log(JSON.stringify({kind:'event',event:{type:'prompt'}})); console.log(JSON.stringify({kind:'result',ok:true}));"
        } else {
            "console.log('malformed synthetic-secret');"
        };
        let mut child = Command::new("node")
            .args(["--eval", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = Arc::new(Mutex::new(child.stdin.take().unwrap()));
        let stdout = child.stdout.take().unwrap();
        let child = Arc::new(Mutex::new(child));
        let registry = PiAuthOperationRegistry::default();
        registry.inner.lock().unwrap().insert(
            "fixture".into(),
            PiAuthRunningOperation {
                stdin,
                child: child.clone(),
            },
        );
        let mut stream = NativeAuthStream {
            lines: BufReader::new(stdout).lines(),
            child: child.clone(),
            registry: registry.clone(),
            stderr_lines: Arc::new(Mutex::new(vec![])),
        };
        let events = Capture::default();
        auth::run(&mut stream, &events, "fixture");
        assert!(child.lock().unwrap().try_wait().unwrap().is_some());
        assert!(registry.inner.lock().unwrap().is_empty());
        let events = events.0.borrow();
        assert_eq!(
            events.last().unwrap()["type"],
            if complete { "complete" } else { "failed" }
        );
        assert!(!serde_json::to_string(&*events)
            .unwrap()
            .contains("synthetic-secret"));
    }
}

fn run_synthetic_auth_helper(include_runtime: bool, live: bool) -> std::process::Output {
    let fixture = tempfile::Builder::new()
        .prefix("pivan auth # fixture ")
        .tempdir()
        .unwrap();
    let package = fixture.path().join("pi-coding-agent");
    let cli = package.join("dist/bundle/cli.js");
    std::fs::create_dir_all(cli.parent().unwrap()).unwrap();
    std::fs::write(&cli, "// Synthetic bundled CLI entry; never executed.\n").unwrap();
    std::fs::write(package.join("package.json"), r#"{"type":"module"}"#).unwrap();
    if include_runtime {
        let runtime = package.join("dist/core/model-runtime.js");
        std::fs::create_dir_all(runtime.parent().unwrap()).unwrap();
        std::fs::write(
            runtime,
            r#"
export class ModelRuntime {
  static async create() { return new ModelRuntime(); }
  async listCredentials() { return []; }
  getProviders() {
    return [{ id: 'synthetic', name: 'Synthetic Provider', auth: {
      oauth: { loginLabel: 'Synthetic account' }
    } }];
  }
  getProviderAuthStatus() { return { configured: false }; }
  isUsingOAuth() { return false; }
}
"#,
        )
        .unwrap();
    }
    let mut command = Command::new("node");
    command.args(["--input-type=module", "--eval", &helper_script()]);
    if live {
        command.args(["--", "--live-auth"]);
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("Node is required to test the bundled auth helper");
    let input = serde_json::json!({ "op": "list", "cliPath": cli });
    writeln!(child.stdin.take().unwrap(), "{input}").unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn helper_imports_runtime_from_bundled_cli_layout_with_spaces_and_url_characters() {
    for live in [false, true] {
        let output = run_synthetic_auth_helper(true, live);
        assert!(
            output.status.success(),
            "auth helper failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let result: JsonValue = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(result["kind"], "result");
        assert_eq!(result["ok"], true);
        assert_eq!(result["providers"][0]["id"], "synthetic");
        assert_eq!(result["providers"][0]["methods"][0]["type"], "oauth");
    }
}

#[test]
fn helper_missing_runtime_fails_without_reporting_providers() {
    let output = run_synthetic_auth_helper(false, false);
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(String::from_utf8_lossy(&output.stderr).contains("ERR_MODULE_NOT_FOUND"));
}

#[test]
fn helper_script_contains_no_credential_print_commands() {
    let script = helper_script();
    assert!(!script.contains("print-api-key"));
    assert!(!script.contains("print-bearer-token"));
}

#[test]
fn oauth_prompt_bridge_does_not_cancel_unanswered_live_prompts() {
    let script = helper_script();
    assert!(script.contains("waitForLivePromptResponse"));
    assert!(
        !script.contains("throw new Error('Login cancelled')"),
        "OAuth prompts must be bridged live instead of treated as pre-seeded API-key prompts"
    );
}

#[test]
fn helper_script_emits_live_prompt_ids_and_responses() {
    let script = helper_script();
    assert!(script.contains("promptId"));
    assert!(script.contains("message?.kind === 'response'"));
    assert!(script.contains("message?.kind === 'cancel'"));
}

#[test]
fn helper_script_preserves_actionable_auth_urls_for_browser_handoff() {
    let script = helper_script();
    assert!(script.contains("const isActionableAuthUrl"));
    assert!(
        script.contains("if (safe.url && !isActionableAuthUrl) safe.url = sanitizeUrl(safe.url);")
    );
    assert!(!script.contains("if (safe.url) safe.url = sanitizeUrl(safe.url);"));
}

#[test]
fn provider_option_deserializes_without_secrets() {
    let value = serde_json::json!({
        "id": "anthropic",
        "name": "Anthropic",
        "methods": [{ "type": "api_key", "label": "Anthropic API key", "interactive": true }],
        "status": "missing",
        "sourceLabel": "ANTHROPIC_API_KEY",
        "storedCredential": false
    });
    let option: PiAuthProviderOption = serde_json::from_value(value).unwrap();
    assert_eq!(option.id, "anthropic");
    assert_eq!(option.methods[0].method_type, "api_key");
    assert_eq!(option.source_label.as_deref(), Some("ANTHROPIC_API_KEY"));
}
