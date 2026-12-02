use super::*;

#[test]
fn tool_log_origin_survives_bounded_history_and_hydration_without_rewrite() {
    let fixture = tempfile::tempdir().unwrap();
    let path = fixture.path().join("saved.jsonl");
    let origin = |call: &str, cwd: &str| serde_json::json!({"schemaVersion":1,"workspaceRoot":"/fixture","cwd":cwd,"values":{"PIVAN_SOURCE_WORKTREE":cwd,"SYNTHETIC_SECRET":"never-return"},"toolCallId":call,"sessionId":"pi-session"});
    let records = [
        serde_json::json!({"type":"message","id":"input","message":{"role":"assistant","content":[{"type":"toolCall","id":"one","name":"bash","arguments":{"command":"command > $PIVAN_SOURCE_WORKTREE/out"}}]}}),
        serde_json::json!({"type":"custom","customType":"pivan-tool-origin","data":origin("one","/old-worktree")}),
        serde_json::json!({"type":"message","id":"result","message":{"role":"toolResult","toolCallId":"one","content":"/tmp/output"}}),
        serde_json::json!({"type":"message","id":"input-two","message":{"role":"assistant","content":[{"type":"toolCall","id":"two","name":"bash","arguments":{"command":"command > $PIVAN_SOURCE_WORKTREE/out"}}]}}),
        serde_json::json!({"type":"custom","customType":"pivan-tool-origin","data":origin("two","/new-worktree")}),
        serde_json::json!({"type":"message","id":"result-two","message":{"role":"toolResult","toolCallId":"two","content":"/tmp/output-two"}}),
    ];
    let bytes = records.iter().map(|v| format!("{v}\n")).collect::<String>();
    fs::write(&path, &bytes).unwrap();
    let loaded = load_session_activity(&path, 100, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();
    assert_eq!(
        entries.len(),
        4,
        "Invocation metadata is not an extra activity/provider message"
    );
    assert_eq!(entries[0]["origin"]["cwd"], "/old-worktree");
    assert_eq!(entries[1]["origin"]["cwd"], "/old-worktree");
    assert_eq!(entries[2]["origin"]["cwd"], "/new-worktree");
    assert_eq!(entries[3]["origin"]["cwd"], "/new-worktree");
    assert!(!loaded.to_string().contains("never-return"));
    assert_eq!(
        load_session_activity(&path, 1, None).unwrap()["entries"][0]["origin"]["toolCallId"],
        "two"
    );
    for entry in entries {
        let reference: PiRpcActivityHydrateRef =
            serde_json::from_value(entry["hydrateRef"].clone()).unwrap();
        let hydrated =
            hydrate_session_activity_entry(&reference, entry["type"].as_str().unwrap()).unwrap();
        assert_eq!(hydrated["entry"]["origin"], entry["origin"]);
    }
    let stopped = load_session_activity(&path, 100, Some("input")).unwrap();
    assert!(
        stopped["entries"][0]["origin"].is_null(),
        "A later/foreign boundary cannot invent invocation proof"
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), bytes);
}

#[test]
fn tool_log_origin_repeated_ids_reject_orphan_late_and_malformed_markers() {
    let fixture = tempfile::tempdir().unwrap();
    let path = fixture.path().join("repeated.jsonl");
    let input = |id: &str| serde_json::json!({"type":"message", "id":id, "message":{"role":"assistant", "content":[{"type":"toolCall", "id":"reuse", "name":"bash", "arguments":{"command":id}}]}});
    let result = |id: &str| serde_json::json!({"type":"message", "id":id, "message":{"role":"toolResult", "toolCallId":"reuse", "content":id}});
    let marker = |call: &str, cwd: &str, schema: u32| serde_json::json!({"type":"custom", "customType":"pivan-tool-origin", "data":{"schemaVersion":schema, "workspaceRoot":"/fixture", "cwd":cwd, "values":{}, "toolCallId":call, "sessionId":"pi-session"}});
    let records = [
        marker("reuse", "/orphan", 1),
        input("first"),
        marker("reuse", "/first", 1),
        result("first-result"),
        marker("reuse", "/late", 1),
        input("second"),
        marker("reuse", "/unsupported-schema", 2),
        result("second-result"),
        input("third"),
        marker("other", "/foreign", 1),
        marker("reuse", "/third", 1),
        result("third-result"),
        input("fourth"),
        result("fourth-result"),
        marker("reuse", "/after-completion", 1),
    ];
    let bytes = records.iter().map(|v| format!("{v}\n")).collect::<String>();
    fs::write(&path, &bytes).unwrap();
    let loaded = load_session_activity(&path, 100, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 8);
    let expected = [
        Some("/first"),
        Some("/first"),
        None,
        None,
        Some("/third"),
        Some("/third"),
        None,
        None,
    ];
    for (entry, cwd) in entries.iter().zip(expected) {
        assert_eq!(entry["origin"]["cwd"].as_str(), cwd);
        let reference: PiRpcActivityHydrateRef =
            serde_json::from_value(entry["hydrateRef"].clone()).unwrap();
        let hydrated =
            hydrate_session_activity_entry(&reference, entry["type"].as_str().unwrap()).unwrap();
        assert_eq!(hydrated["entry"]["origin"], entry["origin"]);
    }
    assert_eq!(fs::read_to_string(&path).unwrap(), bytes);
}

#[test]
fn saved_bash_results_project_inferred_reads_through_load_and_hydration() {
    let fixture = tempfile::tempdir().unwrap();
    let path = fixture.path().join("inferred.jsonl");
    let read = serde_json::json!({"path":"/w/.agents/skills/demo/SKILL.md","command":"cat","startLine":null,"endLine":null,"bytes":14,"lines":2});
    let call = |id: &str| serde_json::json!({"type":"message","id":format!("in-{id}"),"message":{"role":"assistant","content":[{"type":"toolCall","id":id,"name":"bash","arguments":{"command":"cat SKILL.md"}}]}});
    let result = |id: &str, is_error: bool, reads: serde_json::Value| serde_json::json!({"type":"message","id":format!("out-{id}"),"message":{"role":"toolResult","toolCallId":id,"toolName":"bash","isError":is_error,"content":[{"type":"text","text":"# Demo"}],"details":{"pivanInferredReads":{"schemaVersion":1,"reads":reads}}}});
    let records = [
        call("ok"),
        result("ok", false, serde_json::json!([read.clone()])),
        call("failed"),
        result("failed", true, serde_json::json!([read.clone()])),
        call("malformed"),
        result("malformed", false, serde_json::json!([{"path":"relative"}])),
    ];
    let bytes = records.iter().map(|v| format!("{v}\n")).collect::<String>();
    fs::write(&path, &bytes).unwrap();
    let loaded = load_session_activity(&path, 100, None).unwrap();
    let results = loaded["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|entry| entry["type"] == "tool-result")
        .cloned()
        .collect::<Vec<_>>();
    assert_eq!(results.len(), 3);
    assert_eq!(results[0]["inferredReads"], serde_json::json!([read]));
    assert!(
        results[1].get("inferredReads").is_none(),
        "Failed calls infer nothing"
    );
    assert!(
        results[2].get("inferredReads").is_none(),
        "Malformed metadata is dropped"
    );
    let reference: PiRpcActivityHydrateRef =
        serde_json::from_value(results[0]["hydrateRef"].clone()).unwrap();
    let hydrated = hydrate_session_activity_entry(&reference, "tool-result").unwrap();
    assert_eq!(
        hydrated["entry"]["inferredReads"],
        results[0]["inferredReads"]
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), bytes);
}
