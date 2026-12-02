use super::*;

#[test]
fn discovery_projection_keeps_selectable_levels_and_discards_secrets() {
    let input = json!({
        "models": [{"provider":"provider", "id":"model", "reasoning":true,
            "thinkingLevels":["ignored"], "availableThinkingLevels":["low", "high"],
            "authMethod":"SECRET"}],
        "claudeCodeError":"SECRET"
    });
    let output = discovery_output(&input).unwrap();
    assert_eq!(
        output,
        json!({"status":"ok", "models":[{
        "provider":"provider", "id":"model", "ref":"provider/model",
        "reasoning":true, "thinkingLevels":["low", "high"]
    }], "warnings":["Claude Code choices unavailable; check CLI login and connection."]})
    );
    assert!(!output.to_string().contains("SECRET"));
    assert_eq!(
        discovery_output(&json!({"models":[], "claudeCodeError":null})).unwrap()["warnings"],
        json!([])
    );
}

#[test]
fn general_metadata_is_nonrefreshing_allowlisted_and_honestly_unknown() {
    let root = tempfile::tempdir().unwrap();
    let core = root.path().join("core");
    std::fs::create_dir_all(core.join("extensions")).unwrap();
    std::fs::create_dir_all(root.path().join("bundle")).unwrap();
    std::fs::write(root.path().join("package.json"), r#"{"type":"module"}"#).unwrap();
    std::fs::write(
        core.join("extensions/loader.js"),
        "export function loadExtensions() { throw Error('must not load extensions'); }",
    )
    .unwrap();
    std::fs::write(core.join("model-runtime.js"), r#"
          export class ModelRuntime {
            static async create(options) {
              if (options.allowModelNetwork !== false || options.refreshOnCreate !== false) throw Error('refresh forbidden');
              return new ModelRuntime();
            }
            getAvailableSnapshot() { return [
              {provider:'anthropic',id:'same',reasoning:true,apiKey:'SECRET_FIXTURE',thinkingLevels:['high']},
              {provider:'ambient',id:'same',auth:{token:'SECRET_FIXTURE'}},
              {provider:'claude-code',id:'excluded'}
            ]; }
            async getAvailable(provider, options) {
              if (provider !== undefined || !options.signal) throw Error('general observation must be scoped and cancellable');
              return this.getAvailableSnapshot();
            }
            isUsingOAuth(provider) { return provider === 'anthropic'; }
          }
        "#).unwrap();
    let node = crate::exec_env::resolved_path("node").unwrap();
    let output = crate::diagnostic_probe::output(
        Command::new(node)
            .args([
                "--input-type=module",
                "-e",
                include_str!("../../claude_code_catalog.mjs"),
            ])
            .arg(root.path().join("bundle/cli.js"))
            .arg("--general")
            .env_clear()
            .env("HOME", root.path())
            .env("PI_OFFLINE", "1"),
        Duration::from_secs(5),
    )
    .unwrap();
    assert!(!output.contains("SECRET_FIXTURE"));
    let value: Value = serde_json::from_str(&output).unwrap();
    assert_eq!(value["models"].as_array().unwrap().len(), 2);
    assert_eq!(value["models"][0]["authMethod"], "oauth");
    assert_eq!(value["models"][1]["authMethod"], "unknown");
    assert_eq!(value["models"][0]["thinkingLevels"], json!(["high"]));
}

#[test]
fn cancellation_reaches_registered_and_queued_interest() {
    let mut request = Request {
        id: "catalog-cancel-test".into(),
        source: Source::General,
        cancel: false,
    };
    let flag = register(&request).unwrap();
    assert!(!flag.load(Ordering::Acquire));
    assert!(register(&request).is_err());
    request.cancel = true;
    register(&request).unwrap();
    assert!(flag.load(Ordering::Acquire));
    requests().lock().unwrap().remove(&request.id);
    request.id = "catalog-cancel-before-admission".into();
    register(&request).unwrap();
    request.cancel = false;
    assert!(register(&request)
        .unwrap_err()
        .contains("cancelled before admission"));
}
