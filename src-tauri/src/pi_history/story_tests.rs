//! Connected non-live story; real filesystem and protocol projection throughout.

#[test]
fn operator_originals_survive_tail_bounds_and_cold_reads_without_rewriting_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("operators.jsonl");
    let text = format!("{}\n  exact λ 🚀\n", "same preview ".repeat(40));
    let mut records = vec![
        serde_json::json!({"type":"message","id":"initial","message":{"role":"user","content":text,"timestamp":1}}),
    ];
    records.push(serde_json::json!({"type":"message","id":"followup","message":{"role":"user","content":format!("{}different", "same preview ".repeat(40)),"timestamp":2}}));
    for n in 0..405 {
        records.push(serde_json::json!({"type":"message","id":format!("a{n}"),"message":{"role":"assistant","content":[{"type":"text","text":"later"}]}}));
    }
    let bytes = records
        .iter()
        .map(|entry| format!("{entry}\n"))
        .collect::<String>();
    std::fs::write(&path, &bytes).unwrap();
    for _ in 0..2 {
        let loaded = load_session_activity(&path, 400, None).unwrap();
        assert_eq!(loaded["entries"].as_array().unwrap().len(), 400);
        let operators = loaded["operatorEntries"].as_array().unwrap();
        assert_eq!(operators.len(), 2);
        assert_eq!(operators[0]["type"], "compact");
        assert!(operators[0].get("text").is_none());
        assert_ne!(operators[0]["operatorKey"], operators[1]["operatorKey"]);
        let reference: PiRpcActivityHydrateRef =
            serde_json::from_value(operators[0]["hydrateRef"].clone()).unwrap();
        let original = hydrate_session_activity_entry(&reference, "user-input").unwrap();
        assert_eq!(original["entry"]["text"], text);
        let mut stale = reference.clone();
        stale.message_id = Some("followup".into());
        assert!(hydrate_session_activity_entry(&stale, "user-input").is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), bytes);
    }
    assert!(
        load_session_activity(&path, 0, None).unwrap()["operatorEntries"]
            .as_array()
            .unwrap()
            .is_empty()
    );
}

#[test]
fn saved_resume_settings_survive_cold_reads_branching_and_tail_bounds() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("resume.jsonl");
    let records = serde_json::json!([
        {"type":"session","version":3,"id":"header"},
        {"type":"model_change","id":"a","parentId":null,"provider":"p","modelId":"A"},
        {"type":"thinking_level_change","id":"x","parentId":"a","thinkingLevel":"low"},
        {"type":"message","id":"user","parentId":"x","message":{"role":"user","content":"fixture"}},
        {"type":"model_change","id":"b","parentId":"user","provider":"p","modelId":"B"},
        {"type":"thinking_level_change","id":"y","parentId":"b","thinkingLevel":"high"},
        {"type":"model_change","id":"foreign","parentId":"user","provider":"other","modelId":"wrong"},
        {"type":"session_info","id":"leaf","parentId":"y","name":"preserved"}
    ]);
    let bytes = records
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| format!("{entry}\n"))
        .collect::<String>();
    std::fs::write(&path, &bytes).unwrap();
    for _ in 0..2 {
        let history = load_session_activity(&path, 0, None).unwrap();
        assert_eq!(
            history["savedSettings"],
            serde_json::json!({"model":{"provider":"p","id":"B"},"thinkingLevel":"high"})
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), bytes);
    }
    let stopped = load_session_activity(&path, 400, Some("user")).unwrap();
    assert_eq!(
        stopped["savedSettings"],
        serde_json::json!({"model":{"provider":"p","id":"A"},"thinkingLevel":"low"})
    );
}

#[test]
fn resumed_edit_history_survives_the_activity_tail_without_rewriting_transcript() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("saved.jsonl");
    let mut transcript = concat!(
        "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"Edit source\"}}\n",
        "{\"type\":\"message\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"toolCall\",\"id\":\"edit\",\"name\":\"edit\",\"arguments\":{\"path\":\"/fixture/src.rs\",\"oldText\":\"old\",\"newText\":\"new\"}}]}}\n",
        "{\"type\":\"message\",\"message\":{\"role\":\"toolResult\",\"toolCallId\":\"edit\",\"content\":\"ok\",\"details\":{\"diff\":\"-1 old\\n+1 new\"}}}\n",
        "{\"type\":\"message\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"toolCall\",\"id\":\"write\",\"name\":\"write\",\"arguments\":{\"path\":\"/fixture/new.rs\",\"content\":\"created\"}}]}}\n",
        "{\"type\":\"message\",\"message\":{\"role\":\"toolResult\",\"toolCallId\":\"write\",\"content\":\"ok\"}}\n"
    ).to_string();
    for _ in 0..401 {
        transcript.push_str("{\"type\":\"message\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"later non-edit activity\"}]}}\n");
    }
    std::fs::write(&path, &transcript).unwrap();
    let history = load_session_activity(&path, 400, None).unwrap();
    let recent = history["entries"].as_array().unwrap();
    assert_eq!(recent.len(), 400);
    assert!(recent.iter().all(|entry| entry["type"] == "text"));
    let edits = history["editEntries"]
        .as_array()
        .expect("resumed edit history must not be dropped by transcript tail bounding");
    assert_eq!(edits.len(), 5);
    assert_eq!(edits[2]["diffPayload"]["before"], "old");
    assert_eq!(edits[4]["toolUseId"], "write");
    assert!(
        load_session_activity(&path, 0, None).unwrap()["editEntries"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    // Stop before either result: no incomplete call becomes a restored edit.
    let stopped = load_session_activity(&path, 400, Some("")).unwrap();
    assert!(stopped["editEntries"].as_array().unwrap().is_empty());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), transcript);
}

use super::*;
use crate::pi_attachments::{create_temp_image_attachment, delete_temp_image_attachment};
use crate::test_support::{env_guard, HomeGuard};
use tempfile::tempdir;

#[test]
fn persisted_story_preserves_transcript_unknown_settings_and_foreign_files() {
    let _env = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());
    let agent = dir.path().join(".pi/agent");
    let sessions = agent.join("sessions/fixture");
    fs::create_dir_all(&sessions).unwrap();
    let path = sessions.join("history.jsonl");
    let transcript = concat!(
        "{\"type\":\"session\",\"timestamp\":\"2026-09-22T00:00:00Z\"}\n",
        "malformed partial record\n",
        "{\"type\":\"message\",\"id\":\"failed\",\"message\":{\"role\":\"assistant\",\"stopReason\":\"error\",\"errorMessage\":\"historical failure\",\"content\":[]}}\n",
        "{\"type\":\"message\",\"id\":\"recovered\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"recovered λ\"},{\"type\":\"toolCall\",\"id\":\"edit-1\",\"name\":\"edit\",\"arguments\":{\"path\":\"/fixture.md\"}}]}}\n",
        "{\"type\":\"message\",\"id\":\"result\",\"message\":{\"role\":\"toolResult\",\"toolCallId\":\"edit-1\",\"content\":\"ok\",\"details\":{\"diff\":\"-1 old λ\\n+1 new λ\"}}}\n",
        "{\"type\":\"session_info\",\"name\":\"retained fixture\"}\n"
    );
    fs::write(&path, transcript).unwrap();
    fs::write(
        agent.join("settings.json"),
        r#"{"unknown":{"keep":[1,2]},"retryEnabled":true}"#,
    )
    .unwrap();
    let listed: JsonValue = serde_json::from_str(&list_sessions_json().unwrap()).unwrap();
    assert_eq!(listed["sessions"][0]["label"], "retained fixture");
    assert_eq!(
        find_session_path_by_name(" retained fixture ").unwrap(),
        Some(path.to_string_lossy().into_owned())
    );
    assert_eq!(
        resolve_session_path(Some(path.to_str().unwrap())).unwrap(),
        Some(path.to_string_lossy().into_owned())
    );
    let history = load_session_activity(&path, 100, None).unwrap();
    let entries = history["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 4);
    assert_eq!(entries[0]["type"], "status");
    assert_eq!(entries[0]["status"], "error: historical failure");
    assert_eq!(entries[1]["delta"], "recovered λ");
    assert!(entries
        .iter()
        .all(|entry| !matches!(entry["type"].as_str(), Some("done" | "agent-end" | "error"))));
    let reference: PiRpcActivityHydrateRef =
        serde_json::from_value(entries[3]["hydrateRef"].clone()).unwrap();
    let hydrated = hydrate_session_activity_entry(&reference, "tool-result").unwrap();
    assert_eq!(hydrated["entry"], entries[3]);
    assert_eq!(
        hydrated["entry"]["diffPayload"]["source"],
        "pi-rpc-tool-result-diff"
    );
    assert_eq!(hydrated["entry"]["diffPayload"]["before"], "old λ");
    let bounded = load_session_activity(&path, 1, Some("recovered")).unwrap();
    assert_eq!(bounded["entries"][0]["type"], "tool-use");
    assert!(load_session_activity(&path, 0, None).unwrap()["entries"]
        .as_array()
        .unwrap()
        .is_empty());
    let mut stale = reference.clone();
    stale.line_number = Some(999);
    stale.message_id = Some("missing".into());
    assert_eq!(
        hydrate_session_activity_entry(&stale, "tool-result").unwrap_err(),
        "Referenced session entry was not found in the session history file"
    );
    // Historical identity intentionally accepts either line number OR message id.
    stale.line_number = reference.line_number;
    assert_eq!(
        hydrate_session_activity_entry(&stale, "tool-result").unwrap(),
        hydrated
    );
    stale.tool_use_id = Some("foreign".into());
    assert!(hydrate_session_activity_entry(&stale, "tool-result")
        .unwrap_err()
        .contains("no longer contains"));
    assert_eq!(fs::read_to_string(&path).unwrap(), transcript);
    write_settings_key("hideThinking", &serde_json::json!(true)).unwrap();
    let raw = read_settings_json().unwrap();
    let settings: JsonValue = serde_json::from_str(&raw).unwrap();
    assert_eq!(settings["unknown"], serde_json::json!({"keep":[1,2]}));
    assert_eq!(settings["retryEnabled"], true);
    assert_eq!(
        parse_settings_response(&raw)["settings"]["hideThinking"],
        true
    );
    let foreign = dir.path().join("foreign.png");
    fs::write(&foreign, b"protected").unwrap();
    let image = create_temp_image_attachment(
        Some(" fixture ".into()),
        "image/png".into(),
        "aGVsbG8=".into(),
    )
    .unwrap();
    assert_eq!(image.name.as_deref(), Some("fixture"));
    assert_eq!(fs::read(&image.temp_path).unwrap(), b"hello");
    assert!(delete_temp_image_attachment(foreign.to_str().unwrap()).is_err());
    assert_eq!(fs::read(&foreign).unwrap(), b"protected");
    #[cfg(unix)]
    {
        let alias = Path::new(&image.temp_path).with_extension("foreign-link");
        std::os::unix::fs::symlink(&foreign, &alias).unwrap();
        assert!(delete_temp_image_attachment(alias.to_str().unwrap()).is_err());
        assert_eq!(fs::read(&foreign).unwrap(), b"protected");
        fs::remove_file(alias).unwrap();
    }
    assert!(delete_temp_image_attachment(&image.temp_path).unwrap());
    assert!(!delete_temp_image_attachment(&image.temp_path).unwrap());
    assert!(
        create_temp_image_attachment(None, "text/plain".into(), "???".into())
            .unwrap_err()
            .starts_with("Unsupported")
    );
    assert!(
        create_temp_image_attachment(None, "image/png".into(), "???".into())
            .unwrap_err()
            .starts_with("Invalid image attachment data")
    );
    assert_eq!(
        create_temp_image_attachment(None, "image/png".into(), "".into()).unwrap_err(),
        "Pasted image attachment is empty"
    );
}

#[test]
fn settings_non_object_and_write_failure_keep_existing_semantics() {
    let _env = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());
    assert!(
        write_settings_key("retryEnabled", &serde_json::json!(false))
            .unwrap_err()
            .starts_with("Failed to write settings.json")
    );
    let agent = dir.path().join(".pi/agent");
    fs::create_dir_all(&agent).unwrap();
    let path = agent.join("settings.json");
    fs::write(&path, "[1,2]").unwrap();
    write_settings_key("retryEnabled", &serde_json::json!(false)).unwrap();
    assert_eq!(
        serde_json::from_str::<JsonValue>(&fs::read_to_string(&path).unwrap()).unwrap(),
        serde_json::json!([1, 2])
    );
    fs::write(&path, "malformed").unwrap();
    write_settings_key("retryEnabled", &serde_json::json!(false)).unwrap();
    assert_eq!(
        serde_json::from_str::<JsonValue>(&fs::read_to_string(&path).unwrap()).unwrap(),
        serde_json::json!({"retryEnabled":false})
    );
}
