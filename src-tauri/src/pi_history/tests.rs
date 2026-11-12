use super::*;
use crate::test_support::{env_guard, HomeGuard};
use tempfile::tempdir;

#[test]
fn saved_reads_bind_header_cwd_not_the_current_workspace() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("read-origins.jsonl");
    for cwd in [Some("/old workspace"), None] {
        let raw = [
            serde_json::json!({"type":"session", "version":3, "id":"saved", "cwd":cwd}),
            serde_json::json!({"type":"message", "id":"a", "message":{"role":"assistant","content":[{"type":"toolCall","id":"relative","name":"read","arguments":{"path":"docs/file.md"}},{"type":"toolCall","id":"absolute","name":"read","arguments":{"path":"/other/docs/file.md"}}]}}),
            serde_json::json!({"type":"message", "id":"r1", "message":{"role":"toolResult","toolCallId":"relative","toolName":"read","content":"synthetic read"}}),
            serde_json::json!({"type":"message", "id":"r2", "message":{"role":"toolResult","toolCallId":"absolute","toolName":"read","content":"second read"}}),
        ].iter().map(|entry| format!("{entry}\n")).collect::<String>();
        fs::write(&path, &raw).unwrap();
        let loaded = load_session_activity(&path, 20, None).unwrap();
        let reads: Vec<_> = loaded["entries"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|entry| entry["type"] == "tool-result")
            .collect();
        assert_eq!(
            reads[0]["filePath"],
            cwd.map(|root| format!("{root}/docs/file.md"))
                .unwrap_or_else(|| "docs/file.md".into())
        );
        assert_eq!(reads[1]["filePath"], "/other/docs/file.md");
        assert_eq!(reads[0]["exactResultBytes"], 14);
        assert_eq!(fs::read_to_string(&path).unwrap(), raw);
    }
}

#[test]
fn resume_metadata_cost_baseline() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("authored-large.jsonl");
    let body = "x".repeat(4096);
    let mut raw = String::new();
    for _ in 0..800 {
        raw.push_str(&format!(
            "{}\n",
            serde_json::json!({"type":"message","message":{"role":"assistant","content":body}})
        ));
    }
    raw.push_str("{\"type\":\"session_info\",\"name\":\"Late authoritative title\"}\n");
    fs::write(&path, &raw).unwrap();
    for phase in ["cold", "warm"] {
        let start = std::time::Instant::now();
        assert_eq!(read_session_meta(&path).label, "Late authoritative title");
        eprintln!(
            "T1701 baseline {phase}: bytes={} records=801 elapsed_us={}",
            raw.len(),
            start.elapsed().as_micros()
        );
    }
    assert_eq!(fs::read_to_string(&path).unwrap(), raw);
}

#[test]
fn session_range_precedes_tail_and_respects_selected_branch_and_cutoff() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("long-range.jsonl");
    let first = 1_793_733_769_236_u64;
    let last = first + 54_626_787;
    let tail_start = last - 7_308_984;
    let mut raw = format!(
        "{}\n",
        serde_json::json!({"type":"session","id":"authored-session"})
    );
    for i in 0..2400 {
        let ts = if i < 2000 {
            first + i * 1000
        } else {
            tail_start + (last - tail_start) * (i - 2000) / 399
        };
        let parent = (i > 0).then(|| format!("m{}", i - 1));
        raw.push_str(&format!("{}\n", serde_json::json!({"type":"message","id":format!("m{i}"),"parentId":parent,"message":{"role":"user","content":"authored activity","timestamp":ts}})));
    }
    // Later physical branch is not the selected last leaf's ancestry.
    raw.push_str(&format!("{}\n", serde_json::json!({"type":"message","id":"foreign","parentId":"m0","message":{"role":"user","content":"other branch","timestamp":last + 90_000_000}})));
    raw.push_str(&format!(
        "{}\n",
        serde_json::json!({"type":"session_info","id":"leaf","parentId":"m2399"})
    ));
    raw.push_str("malformed partial tail\n");
    fs::write(&path, &raw).unwrap();
    let loaded = load_session_activity(&path, 400, None).unwrap();
    assert_eq!(loaded["entries"].as_array().unwrap().len(), 400);
    assert_eq!(loaded["activityRange"]["startMs"], first);
    assert_eq!(loaded["activityRange"]["endMs"], last);
    assert_eq!(loaded["activityRange"]["activityCount"], 2400);
    assert_eq!(last - first, 54_626_787);
    assert_eq!(last - tail_start, 7_308_984);
    assert_eq!(tail_start - first, 47_317_803);
    let cut = load_session_activity(&path, 400, Some("m2000")).unwrap();
    assert_eq!(cut["activityRange"]["endMs"], tail_start);
    assert_eq!(cut["activityRange"]["stopMessageId"], "m2000");
    assert_eq!(fs::read_to_string(&path).unwrap(), raw);
}

#[test]
fn session_range_has_credible_provenance_and_unbounded_hours() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("range-edges.jsonl");
    for span in [2 * 60 * 60 * 1000, (25 * 60 + 1) * 60 * 1000] {
        let raw = format!(
            "{}\n{}\n{}\n{}\n",
            serde_json::json!({"type":"session","id":"edges","timestamp":"2026-11-03T22:00:00Z"}),
            serde_json::json!({"type":"message","message":{"role":"user","content":"first","timestamp":1_793_739_600_000_u64}}),
            serde_json::json!({"type":"message","message":{"role":"user","content":"missing timestamp"}}),
            serde_json::json!({"type":"message","message":{"role":"user","content":"last","timestamp":1_793_739_600_000_u64 + span}})
        );
        fs::write(&path, &raw).unwrap();
        let range = load_session_activity(&path, 1, None).unwrap()["activityRange"].clone();
        assert_eq!(
            range["endMs"].as_u64().unwrap() - range["startMs"].as_u64().unwrap(),
            span
        );
        assert_eq!(range["activityCount"], 2);
        assert_eq!(fs::read_to_string(&path).unwrap(), raw);
    }
}

#[test]
fn pi150_saved_tool_duration_is_validated_and_read_only() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("duration.jsonl");
    for (value, expected) in [
        (serde_json::json!(0), Some(0.0)),
        (serde_json::json!(12.5), Some(12.5)),
        (serde_json::json!(null), None),
        (serde_json::json!("12"), None),
        (serde_json::json!(true), None),
        (serde_json::json!(-1), None),
        (serde_json::json!(1e100), None),
    ] {
        let message = serde_json::json!({"type":"message", "id":"result", "message":{"role":"toolResult","toolCallId":"a","toolName":"bash","content":[{"type":"text","text":"failure"}],"isError":true,"durationMs":value,"timestamp":1000}});
        let raw = format!("{message}\n");
        fs::write(&path, &raw).unwrap();
        let loaded = load_session_activity(&path, 20, None).unwrap();
        let result = &loaded["entries"][0];
        assert_eq!(result["durationMs"].as_f64(), expected);
        assert_eq!(
            result.get("durationBasis").and_then(JsonValue::as_str),
            expected.map(|_| "native-execution")
        );
        assert_eq!(result["isError"], true);
        assert_eq!(fs::read_to_string(&path).unwrap(), raw);
    }
}

#[test]
fn image_source_context_is_model_only_in_history_and_catalog_without_rewriting_transcript() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("image-history.jsonl");
    let source = pivan_domain::pi_history::attachments::PiRpcTempImageAttachment {
        id: "native-owned".into(),
        name: None,
        mime_type: "image/png".into(),
        byte_size: 68,
        temp_path: "/exact/temporary/source.png".into(),
    };
    for human in ["original operator prompt", ""] {
        let model = pivan_domain::pi_history::attachments::prompt_with_image_sources(
            human,
            std::slice::from_ref(&source),
        )
        .unwrap();
        let entry = serde_json::json!({"type":"message", "message": {"role":"user", "content":[{"type":"text", "text":model}, {"type":"image", "data":"opaque", "mimeType":"image/png"}]}});
        let raw = format!("{entry}\n");
        fs::write(&path, &raw).unwrap();
        let expected = if human.is_empty() {
            "1 image attached"
        } else {
            human
        };
        let loaded = load_session_activity(&path, 20, None).unwrap();
        assert_eq!(loaded["entries"][0]["text"], expected);
        let mut meta = SessionMeta::new(&path);
        apply_session_message_meta(&mut meta, &entry);
        assert_eq!(meta.label, expected);
        assert_eq!(fs::read_to_string(&path).unwrap(), raw);
    }
}

#[test]
fn global_control_storage_handles_missing_corrupt_busy_and_failed_replace_safely() {
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    assert_eq!(
        control_settings_snapshot().unwrap()["settings"]["retryEnabled"],
        true
    );
    write_control_setting("retryEnabled", &serde_json::json!(false)).unwrap();
    let path = home.path().join(".pi/agent/settings.json");
    assert_eq!(
        control_settings_snapshot().unwrap()["settings"]["retryEnabled"],
        false
    );
    fs::write(&path, "malformed-original").unwrap();
    assert!(
        write_control_setting("hideThinking", &serde_json::json!(true))
            .unwrap_err()
            .contains("parse")
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "malformed-original");
    let lock = path.with_extension("json.lock");
    fs::create_dir(&lock).unwrap();
    assert!(
        write_control_setting("hideThinking", &serde_json::json!(true))
            .unwrap_err()
            .contains("locked")
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "malformed-original");
    fs::remove_dir(&lock).unwrap();
    let directory_target = home.path().join("directory-settings.json");
    fs::create_dir(&directory_target).unwrap();
    use pivan_application::pi_history::settings::SettingsStore;
    assert!(NativeControlSettings(directory_target.clone())
        .write("{}")
        .is_err());
    assert!(directory_target.is_dir());
    #[cfg(unix)]
    {
        let target = home.path().join("foreign.json");
        fs::write(&target, "{}").unwrap();
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(&target, &path).unwrap();
        assert!(
            write_control_setting("hideThinking", &serde_json::json!(true))
                .unwrap_err()
                .contains("regular file")
        );
        assert_eq!(fs::read_to_string(target).unwrap(), "{}");
    }
}

#[test]
fn search_snapshot_covers_older_cross_workspace_labels_paths_and_changing_files() {
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    assert_eq!(
        sessions_snapshot("anything").unwrap()["sessions"],
        serde_json::json!([])
    );
    let root = home.path().join(".pi/agent/sessions");
    let archive = root.join("other-workspace");
    fs::create_dir_all(&archive).unwrap();
    let older = archive.join("older-path.jsonl");
    fs::write(&older, "{\"type\":\"session_info\",\"name\":\"Archived design\"}\nmalformed\n{\"type\":\"message\",\"message\":{\"role\":\"assistant\",\"content\":\"private-body-only\"}}\n").unwrap();
    fs::File::open(&older)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(SystemTime::UNIX_EPOCH))
        .unwrap();
    for index in 0..40 {
        fs::write(
            root.join(format!("recent-{index}.jsonl")),
            "{\"type\":\"session_info\",\"name\":\"Recent\"}\n",
        )
        .unwrap();
    }
    assert_eq!(
        sessions_snapshot("").unwrap()["sessions"]
            .as_array()
            .unwrap()
            .len(),
        30
    );
    assert!(find_session_path_by_name("Archived design")
        .unwrap()
        .is_none());
    let found = sessions_snapshot("  ARCHIVED DESIGN ").unwrap();
    assert_eq!(found["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(
        found["sessions"][0]["path"],
        older.to_string_lossy().as_ref()
    );
    assert_eq!(sessions_snapshot("OLDER-PATH").unwrap(), found);
    assert_eq!(
        sessions_snapshot("private-body-only").unwrap()["sessions"],
        serde_json::json!([])
    );
    fs::write(
        &older,
        "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"Fallback prompt\"}}\n",
    )
    .unwrap();
    assert_eq!(
        sessions_snapshot("fallback prompt").unwrap()["sessions"][0]["label"],
        "Fallback prompt"
    );
    fs::write(&older, "malformed\n").unwrap();
    assert_eq!(
        sessions_snapshot("older-path").unwrap()["sessions"][0]["label"],
        "older-path"
    );
    fs::remove_file(&older).unwrap();
    assert_eq!(
        sessions_snapshot("older-path").unwrap()["sessions"],
        serde_json::json!([])
    );
    assert_eq!(
        existing_session_file_path(older.to_str().unwrap()).unwrap(),
        None
    );
    // A file lost between enumeration and metadata reading retains the established fallback.
    assert_eq!(read_session_meta(&older).label, "older-path");
}

#[test]
fn search_snapshot_finds_header_identity_beyond_recent_without_changing_wire_id() {
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let root = home.path().join(".pi/agent/sessions");
    fs::create_dir_all(&root).unwrap();
    let older = root.join("unrelated-archive.jsonl");
    let bytes = b"{\"type\":\"session\",\"id\":\"01a11a5b-26f9-75a4-b119-486b42ea7233\",\"timestamp\":\"2026-01-01T00:00:00Z\"}\n{\"type\":\"session_info\",\"name\":\"Archived design\"}\n";
    fs::write(&older, bytes).unwrap();
    fs::File::open(&older)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(SystemTime::UNIX_EPOCH))
        .unwrap();
    for index in 0..40 {
        fs::write(
            root.join(format!("recent-{index}.jsonl")),
            "{\"type\":\"session_info\",\"name\":\"Recent\"}\n",
        )
        .unwrap();
    }
    assert!(!sessions_snapshot("").unwrap()["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|session| session["id"] == "unrelated-archive"));
    let found = sessions_snapshot("  01A11A5B-26F9-75A4-B119-486B42EA7233  ").unwrap();
    assert_eq!(found["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(found["sessions"][0]["id"], "unrelated-archive");
    assert_eq!(
        found["sessions"][0]["path"],
        older.to_string_lossy().as_ref()
    );
    assert_eq!(sessions_snapshot("26f9-75a4").unwrap(), found);
    assert_eq!(fs::read(&older).unwrap(), bytes);
}

#[test]
fn session_identity_uses_first_valid_header_only_and_tolerates_legacy_records() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("legacy.jsonl");
    for id in [
        serde_json::json!(null),
        serde_json::json!(123),
        serde_json::json!(""),
        serde_json::json!("  "),
    ] {
        let bytes = format!("{}\nmalformed\n{{\"type\":\"session_info\",\"id\":\"info-only\",\"name\":\"Legacy name\"}}\n{{\"type\":\"message\",\"id\":\"message-only\",\"message\":{{\"role\":\"assistant\",\"content\":\"body-only\"}}}}\n", serde_json::json!({"type":"session","id":id}));
        fs::write(&path, &bytes).unwrap();
        let meta = read_session_meta(&path);
        assert_eq!(meta.session_id, None);
        assert_eq!(meta.label, "Legacy name");
        assert_eq!(fs::read_to_string(&path).unwrap(), bytes);
    }
    fs::write(&path, "{\"type\":\"session\"}\n{\"type\":\"session\",\"id\":\"first-valid\"}\n{\"type\":\"session\",\"id\":\"contradictory\"}\n").unwrap();
    assert_eq!(
        read_session_meta(&path).session_id.as_deref(),
        Some("first-valid")
    );
}

#[test]
fn search_snapshot_does_not_match_non_header_identifiers() {
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let root = home.path().join(".pi/agent/sessions");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("legacy.jsonl"), "{\"type\":\"session\"}\n{\"type\":\"session_info\",\"id\":\"info-only\",\"name\":\"Legacy name\"}\n{\"type\":\"message\",\"id\":\"message-only\",\"message\":{\"role\":\"assistant\",\"content\":\"body-only\"}}\n{\"type\":\"tool_execution_end\",\"id\":\"tool-only\"}\n").unwrap();
    for query in ["info-only", "message-only", "body-only", "tool-only"] {
        assert!(sessions_snapshot(query).unwrap()["sessions"]
            .as_array()
            .unwrap()
            .is_empty());
    }
    assert_eq!(
        sessions_snapshot("legacy name").unwrap()["sessions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn search_snapshot_run_id_paths_keep_attempts_distinct() {
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let root = home.path().join(".pi/agent/sessions");
    fs::create_dir_all(&root).unwrap();
    let run_id = "workflow-20261007-133225-T1239-a2c7728d";
    for attempt in 1..=2 {
        fs::write(
            root.join(format!(
                "kanban__{run_id}__attempt-{attempt}__E0005__epic.md__T1239.jsonl"
            )),
            "{\"type\":\"session_info\",\"name\":\"Saved attempt\"}\n",
        )
        .unwrap();
    }
    let found = sessions_snapshot(&format!("  {}  ", run_id.to_uppercase())).unwrap();
    let sessions = found["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 2);
    assert_ne!(sessions[0]["path"], sessions[1]["path"]);
    assert!(sessions[0]["path"].as_str().unwrap().contains("attempt-2"));
    assert!(sessions_snapshot("unknown-run").unwrap()["sessions"]
        .as_array()
        .unwrap()
        .is_empty());
}

#[test]
fn search_large_synthetic_catalog_returns_every_match() {
    let _env = env_guard();
    let home = tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let root = home.path().join(".pi/agent/sessions");
    fs::create_dir_all(&root).unwrap();
    let entry = "{\"type\":\"message\",\"timestamp\":\"2026-01-01T00:00:00Z\",\"message\":{\"role\":\"assistant\",\"content\":\"synthetic transcript record\"}}\n";
    let content = format!(
        "{{\"type\":\"session_info\",\"name\":\"Synthetic match\"}}\n{}",
        entry.repeat(100)
    );
    for index in 0..1000 {
        fs::write(root.join(format!("synthetic-{index:04}.jsonl")), &content).unwrap();
    }
    let started = std::time::Instant::now();
    let snapshot = sessions_snapshot("synthetic match").unwrap();
    assert_eq!(snapshot["sessions"].as_array().unwrap().len(), 1000);
    eprintln!(
        "T1012 synthetic catalog: 1000 files, 101 records/file, all 1000 matches, elapsed {:?}",
        started.elapsed()
    );
}

#[test]
fn persisted_read_sizes_survive_load_and_hydration() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("reads.jsonl");
    let text = format!("{}\n[Showing lines 20-40 of 900]", "é🦀".repeat(500));
    let assistant = serde_json::json!({
        "type": "message", "id": "calls", "message": {
            "role": "assistant", "content": [{
                "type": "toolCall", "id": "partial", "name": "read",
                "arguments": {"path": "/fixture/source.rs", "offset": 20, "limit": 21}
            }]
        }
    });
    let result = serde_json::json!({
        "type": "message", "id": "result", "message": {
            "role": "toolResult", "toolCallId": "partial",
            "content": [{"type": "text", "text": text}], "isError": false
        }
    });
    fs::write(&session_path, format!("{assistant}\n{result}\n")).unwrap();
    let loaded = load_session_activity(&session_path, 20, None).unwrap();
    let entry = &loaded["entries"][1];
    assert_eq!(entry["exactResultBytes"], text.len());
    assert_eq!(entry["filePath"], "/fixture/source.rs");
    let reference = serde_json::from_value(entry["hydrateRef"].clone()).unwrap();
    let hydrated = hydrate_session_activity_entry(&reference, "tool-result").unwrap();
    assert_eq!(hydrated["entry"]["exactResultBytes"], text.len());
    assert_eq!(hydrated["entry"]["content"], text);
}

#[test]
fn persisted_read_sizes_require_authoritative_successful_text() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("read-cases.jsonl");
    let cases = [
        ("read", serde_json::json!("ASCII"), false, Some(5)),
        ("READ", serde_json::json!("é🦀"), false, Some(6)),
        ("read", serde_json::json!(""), false, Some(0)),
        (
            "read",
            serde_json::json!([{"type": "text", "text": ""}]),
            false,
            Some(0),
        ),
        (
            "read",
            serde_json::json!([{"type": "text", "text": "é"}, {"type": "text", "content": "🦀"}]),
            false,
            Some(7),
        ),
        (
            "read",
            serde_json::json!([{"type": "text", "output": "legacy"}]),
            false,
            Some(6),
        ),
        ("read", JsonValue::Null, false, None),
        ("read", serde_json::json!([]), false, None),
        ("read", serde_json::json!([{"type": "text"}]), false, None),
        (
            "read",
            serde_json::json!([{"type": "text", "text": 123}]),
            false,
            None,
        ),
        (
            "read",
            serde_json::json!([{"type": "image", "data": "opaque"}]),
            false,
            None,
        ),
        (
            "read",
            serde_json::json!([{"type": "text", "text": "image preview"}, {"type": "image", "data": "opaque"}]),
            false,
            None,
        ),
        ("read", serde_json::json!("failed"), true, None),
        ("bash", serde_json::json!("not a read"), false, None),
    ];
    let mut lines = Vec::new();
    for (index, (name, content, is_error, _)) in cases.iter().enumerate() {
        lines.push(serde_json::json!({"type": "message", "message": {
            "role": "assistant", "content": [{"type": "tool_use", "id": index.to_string(),
            "name": name, "input": {"file_path": "/fixture/repeated.txt"}}]
        }}));
        lines.push(serde_json::json!({"type": "message", "message": {
            "role": "tool_result", "tool_use_id": index.to_string(),
            "content": content, "isError": is_error
        }}));
    }
    // Uncorrelated/pathless results cannot claim a file payload size.
    lines.push(serde_json::json!({"type": "message", "message": {
        "role": "toolResult", "toolCallId": "missing", "toolName": "read", "content": "body"
    }}));
    fs::write(
        &session_path,
        lines
            .iter()
            .map(|line| format!("{line}\n"))
            .collect::<String>(),
    )
    .unwrap();
    let loaded = load_session_activity(&session_path, 100, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();
    for (index, (_, _, _, expected)) in cases.iter().enumerate() {
        assert_eq!(
            entries[index * 2 + 1]["exactResultBytes"].as_u64(),
            *expected,
            "case {index}"
        );
    }
    assert!(entries.last().unwrap().get("exactResultBytes").is_none());
}

#[test]
fn test_load_session_activity_preserves_tool_result_diff_payload() {
    let dir = tempdir().unwrap();
    let edited_path = dir.path().join("src.rs");
    let session_path = dir.path().join("session.jsonl");
    let assistant = serde_json::json!({
        "type": "message",
        "id": "assistant-1",
        "message": {
            "role": "assistant",
            "timestamp": 1000,
            "content": [{
                "type": "toolCall",
                "id": "call_1",
                "name": "edit",
                "arguments": {"path": edited_path, "oldText": "old", "newText": "new"}
            }]
        }
    });
    let result = serde_json::json!({
        "type": "message",
        "id": "result-1",
        "message": {
            "role": "toolResult",
            "timestamp": 1001,
            "toolCallId": "call_1",
            "toolName": "edit",
            "content": [{"type": "text", "text": "ok"}],
            "details": {"diff": " 9 before\n-10 old\n+10 new\n 11 after"}
        }
    });
    fs::write(&session_path, format!("{}\n{}\n", assistant, result)).unwrap();

    let loaded = load_session_activity(&session_path, 20, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();
    let tool_result = entries
        .iter()
        .find(|entry| entry["type"] == "tool-result")
        .unwrap();

    assert_eq!(
        tool_result["filePath"].as_str().unwrap(),
        edited_path.to_string_lossy()
    );
    assert_eq!(
        tool_result["diffPayload"]["source"],
        "pi-rpc-tool-result-diff"
    );
    assert_eq!(tool_result["diffPayload"]["before"], "before\nold\nafter");
    assert_eq!(tool_result["diffPayload"]["after"], "before\nnew\nafter");
    assert_eq!(tool_result["diffPayload"]["hunks"][0]["beforeStartLine"], 9);
    assert_eq!(tool_result["diffPayload"]["hunks"][0]["afterStartLine"], 9);
    assert_eq!(tool_result["hydrateRef"]["lineNumber"], 2);
    assert_eq!(tool_result["hydrateRef"]["messageId"], "result-1");
    assert_eq!(tool_result["hydrateRef"]["toolUseId"], "call_1");
}

#[test]
fn pi_087_structural_entries_preserve_raw_history_and_visible_originals() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("structural.jsonl");
    let rows = [
        serde_json::json!({"type":"session", "version":3, "id":"old-session"}),
        serde_json::json!({"type":"message", "id":"u", "message":{"role":"user", "content":"original user", "timestamp":1}}),
        serde_json::json!({"type":"message", "id":"s", "parentId":"u", "message":{"role":"system", "content":"", "sections":{"skills":"changed"}, "toolsAdded":[], "toolsRemoved":[{"name":"write"}], "timestamp":2}}),
        serde_json::json!({"type":"message", "id":"a", "parentId":"s", "message":{"role":"assistant", "content":[{"type":"text", "text":"original answer"}], "timestamp":3}}),
        serde_json::json!({"type":"context_edit", "id":"edit1", "parentId":"a", "targetId":"u", "replacement":null}),
        serde_json::json!({"type":"context_edit", "id":"edit2", "parentId":"edit1", "targetId":"a", "replacement":"provider-only replacement"}),
        serde_json::json!({"type":"usage", "id":"usage", "parentId":"edit2", "kind":"cache_warm", "usage":{"totalTokens":1}}),
    ];
    let raw = rows
        .iter()
        .map(JsonValue::to_string)
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    fs::write(&path, &raw).unwrap();
    let loaded = load_session_activity(&path, 20, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["text"], "original user");
    assert_eq!(entries[1]["delta"], "original answer");
    assert_eq!(read_session_meta(&path).label, "original user");
    assert_eq!(fs::read_to_string(&path).unwrap(), raw);
}

#[test]
fn pi_150_model_and_usage_metadata_do_not_rewrite_original_history() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("pi150.jsonl");
    let rows = [
        serde_json::json!({"type":"session", "version":3, "id":"pi150"}),
        serde_json::json!({"type":"message", "id":"u", "message":{"role":"user", "content":"original Ω", "timestamp":1}}),
        serde_json::json!({"type":"custom", "id":"router", "parentId":"u", "customType":"pi.virtual-model-state", "data":{"provider":"fixture", "modelId":"router", "state":{}}}),
        serde_json::json!({"type":"message", "id":"a", "parentId":"router", "message":{"role":"assistant", "content":[{"type":"text", "text":"original response"}], "thinkingLevel":"high", "responseModel":"physical-model", "usage":{"cost":{"total":0.01,"totalFromProvider":true}}, "timestamp":2}}),
        serde_json::json!({"type":"context_edit", "id":"edit", "parentId":"a", "targetId":"a", "replacement":"future-context-only"}),
    ];
    let raw = rows
        .iter()
        .map(JsonValue::to_string)
        .collect::<Vec<_>>()
        .join("\r\n")
        + "\r\n";
    fs::write(&path, &raw).unwrap();
    let loaded = load_session_activity(&path, 20, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["text"], "original Ω");
    assert_eq!(entries[1]["delta"], "original response");
    assert_eq!(fs::read_to_string(&path).unwrap(), raw);
}

#[test]
fn test_load_session_activity_preserves_resume_text_and_tool_calls() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("what-this-repo.jsonl");
    let user = serde_json::json!({
        "type": "message",
        "id": "user-1",
        "message": {
            "role": "user",
            "timestamp": 1000,
            "content": [{"type": "text", "text": "what this repo?"}]
        }
    });
    let assistant_tools = serde_json::json!({
        "type": "message",
        "id": "assistant-tools",
        "message": {
            "role": "assistant",
            "timestamp": 1001,
            "content": [
                {
                    "type": "thinking",
                    "thinking": "**Evaluating repository details**\n\nI need to figure out which repository we're talking about. The user’s request is a bit vague."
                },
                {"type": "toolCall", "id": "call_skill", "name": "read", "arguments": {"path": ".agents/skills/rh-task/SKILL.md"}},
                {"type": "toolCall", "id": "call_readme", "name": "read", "arguments": {"path": "README.md", "limit": 120}}
            ]
        }
    });
    let skill_result = serde_json::json!({
        "type": "message",
        "id": "skill-result",
        "message": {
            "role": "toolResult",
            "timestamp": 1002,
            "toolCallId": "call_skill",
            "toolName": "read",
            "content": [{"type": "text", "text": "skill body"}]
        }
    });
    let readme_result = serde_json::json!({
        "type": "message",
        "id": "readme-result",
        "message": {
            "role": "toolResult",
            "timestamp": 1003,
            "toolCallId": "call_readme",
            "toolName": "read",
            "content": [{"type": "text", "text": "repo README body"}]
        }
    });
    let assistant_answer = serde_json::json!({
        "type": "message",
        "id": "assistant-answer",
        "message": {
            "role": "assistant",
            "timestamp": 1004,
            "content": [
                {
                    "type": "thinking",
                    "thinking": "**Clarifying the repo description**\n\nI need to provide a concise answer that mentions details from the README."
                },
                {
                    "type": "text",
                    "text": "This repo is **`pivan-workspace`**: an AI-operated engineering workspace / task hub.\n\n- `epics/` — larger bodies of work\n- `.agents/skills/` — operational workflows"
                }
            ]
        }
    });
    fs::write(
        &session_path,
        format!(
            "{}\n{}\n{}\n{}\n{}\n",
            user, assistant_tools, skill_result, readme_result, assistant_answer
        ),
    )
    .unwrap();

    let loaded = load_session_activity(&session_path, 20, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();

    assert_eq!(entries[0]["type"], "user-input");
    assert_eq!(entries[0]["text"], "what this repo?");
    assert_eq!(entries[1]["type"], "thinking");
    assert!(entries[1]["delta"]
        .as_str()
        .unwrap()
        .contains("I need to figure out which repository"));
    assert_eq!(entries[2]["type"], "tool-use");
    assert_eq!(entries[2]["name"], "read");
    assert_eq!(
        entries[2]["input"]["path"],
        ".agents/skills/rh-task/SKILL.md"
    );
    assert_eq!(entries[3]["type"], "tool-use");
    assert_eq!(entries[4]["type"], "tool-result");
    assert_eq!(entries[4]["toolUseId"], "call_skill");
    assert_eq!(entries[6]["type"], "thinking");
    assert!(entries[7]["delta"]
        .as_str()
        .unwrap()
        .contains("This repo is"));
    assert!(entries[7]["delta"].as_str().unwrap().contains("`epics/`"));
}

#[test]
fn persisted_failed_tool_diagnostics_preserve_context_on_reopen() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("synthetic-diagnostics.jsonl");
    let cases: Vec<(String, String)> =
        serde_json::from_str(include_str!("../../test-fixtures/pi_diagnostic_cases.json")).unwrap();
    let mut records = String::new();
    for (index, (input, _)) in cases.iter().enumerate() {
        let entry = serde_json::json!({"type":"message", "id":format!("result-{index}"), "message":{"role":"toolResult", "toolCallId":format!("tool-{index}"), "toolName":"bash", "isError":true, "content":[{"type":"text", "text":input}]}});
        records.push_str(&format!("{entry}\n"));
    }
    fs::write(&path, &records).unwrap();
    let first = load_session_activity(&path, 100, None).unwrap();
    let reopened = load_session_activity(&path, 100, None).unwrap();
    assert_eq!(first, reopened);
    let entries = reopened["entries"].as_array().unwrap();
    assert_eq!(entries.len(), cases.len());
    for (entry, (_, expected)) in entries.iter().zip(cases) {
        assert_eq!(entry["type"], "tool-result");
        assert_eq!(entry["isError"], true);
        assert_eq!(entry["content"], expected);
    }
    assert_eq!(
        fs::read_to_string(path).unwrap(),
        records,
        "projection must not rewrite raw history"
    );
}

#[test]
fn test_load_session_activity_includes_top_level_provider_error() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("provider-error.jsonl");
    let user = serde_json::json!({
        "type": "message",
        "id": "user-1",
        "message": {
            "role": "user",
            "timestamp": 1000,
            "content": [{"type": "text", "text": "continue"}]
        }
    });
    let error = serde_json::json!({
        "type": "error",
        "error": {"message": "Error: 402 Insufficient Balance"}
    });
    fs::write(&session_path, format!("{}\n{}\n", user, error)).unwrap();

    let loaded = load_session_activity(&session_path, 20, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();

    assert_eq!(entries[0]["type"], "user-input");
    assert_eq!(entries[1]["type"], "status");
    assert_eq!(
        entries[1]["status"],
        "error: Error: 402 Insufficient Balance"
    );
}

#[test]
fn test_load_session_activity_includes_provider_rate_limit_error_detail() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("provider-rate-limit-error.jsonl");
    let user = serde_json::json!({
        "type": "message",
        "id": "user-1",
        "message": {
            "role": "user",
            "timestamp": 1000,
            "content": [{"type": "text", "text": "continue"}]
        }
    });
    let error = serde_json::json!({
        "type": "error",
        "error": {
            "message": "Provider returned error",
            "code": 429,
            "metadata": {
                "raw": "stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.",
                "provider_name": "Stealth",
                "limit_source": "upstream_provider_shared_pool"
            }
        }
    });
    fs::write(&session_path, format!("{}\n{}\n", user, error)).unwrap();

    let loaded = load_session_activity(&session_path, 20, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();

    assert_eq!(entries[0]["type"], "user-input");
    assert_eq!(entries[1]["type"], "status");
    assert_eq!(
            entries[1]["status"],
            "error: Provider returned error (code 429): stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly."
        );
}

#[test]
fn test_load_session_activity_accepts_snake_case_tool_use_blocks() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("snake-tool-use.jsonl");
    let assistant = serde_json::json!({
        "type": "message",
        "id": "assistant-1",
        "message": {
            "role": "assistant",
            "timestamp": 1000,
            "content": [
                {"type": "thinking", "content": "checking tool"},
                {
                    "type": "tool_use",
                    "id": "call_snake",
                    "tool_name": "read",
                    "input": {"path": "README.md"}
                }
            ]
        }
    });
    let result = serde_json::json!({
        "type": "message",
        "id": "result-1",
        "message": {
            "role": "tool_result",
            "timestamp": 1001,
            "tool_use_id": "call_snake",
            "content": [{"type": "text", "content": "read body"}]
        }
    });
    fs::write(&session_path, format!("{}\n{}\n", assistant, result)).unwrap();

    let loaded = load_session_activity(&session_path, 20, None).unwrap();
    let entries = loaded["entries"].as_array().unwrap();

    assert_eq!(entries[0]["type"], "thinking");
    assert_eq!(entries[0]["delta"], "checking tool");
    assert_eq!(entries[1]["type"], "tool-use");
    assert_eq!(entries[1]["id"], "call_snake");
    assert_eq!(entries[1]["name"], "read");
    assert_eq!(entries[1]["input"]["path"], "README.md");
    assert_eq!(entries[2]["type"], "tool-result");
    assert_eq!(entries[2]["toolUseId"], "call_snake");
    assert_eq!(entries[2]["toolName"], "read");
    assert_eq!(entries[2]["content"], "read body");
}

#[test]
fn test_hydrate_session_activity_entry_returns_target_assistant_block() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("session.jsonl");
    let assistant = serde_json::json!({
        "type": "message",
        "id": "assistant-1",
        "message": {
            "role": "assistant",
            "timestamp": 1000,
            "content": [
                {"type": "thinking", "thinking": "private chain"},
                {"type": "text", "text": "visible answer"}
            ]
        }
    });
    fs::write(&session_path, format!("{}\n", assistant)).unwrap();

    let hydrated = hydrate_session_activity_entry(
        &PiRpcActivityHydrateRef {
            session_path: session_path.to_string_lossy().to_string(),
            line_number: Some(1),
            message_id: Some("assistant-1".to_string()),
            block_index: Some(1),
            tool_use_id: None,
        },
        "text",
    )
    .unwrap();

    assert_eq!(hydrated["entry"]["type"], "text");
    assert_eq!(hydrated["entry"]["delta"], "visible answer");
    assert_eq!(hydrated["entry"]["hydrateRef"]["blockIndex"], 1);
}

#[test]
fn test_hydrate_session_activity_entry_returns_tool_result_with_prior_tool_metadata() {
    let dir = tempdir().unwrap();
    let edited_path = dir.path().join("src.rs");
    let session_path = dir.path().join("session.jsonl");
    let assistant = serde_json::json!({
        "type": "message",
        "id": "assistant-1",
        "message": {
            "role": "assistant",
            "timestamp": 1000,
            "content": [{
                "type": "toolCall",
                "id": "call_1",
                "name": "edit",
                "arguments": {"path": edited_path, "oldText": "old", "newText": "new"}
            }]
        }
    });
    let result = serde_json::json!({
        "type": "message",
        "id": "result-1",
        "message": {
            "role": "toolResult",
            "timestamp": 1001,
            "toolCallId": "call_1",
            "content": [{"type": "text", "text": "ok"}],
            "details": {"diff": "-10 old\n+10 new"}
        }
    });
    fs::write(&session_path, format!("{}\n{}\n", assistant, result)).unwrap();

    let hydrated = hydrate_session_activity_entry(
        &PiRpcActivityHydrateRef {
            session_path: session_path.to_string_lossy().to_string(),
            line_number: Some(2),
            message_id: Some("result-1".to_string()),
            block_index: None,
            tool_use_id: Some("call_1".to_string()),
        },
        "tool-result",
    )
    .unwrap();

    assert_eq!(hydrated["entry"]["type"], "tool-result");
    assert_eq!(hydrated["entry"]["toolName"], "edit");
    assert_eq!(
        hydrated["entry"]["filePath"].as_str().unwrap(),
        edited_path.to_string_lossy()
    );
    assert_eq!(
        hydrated["entry"]["diffPayload"]["source"],
        "pi-rpc-tool-result-diff"
    );
}

#[test]
fn test_frontend_to_settings_key_maps_aliases() {
    assert_eq!(
        frontend_to_settings_key("thinkingLevel"),
        "defaultThinkingLevel"
    );
    assert_eq!(
        frontend_to_settings_key("hideThinking"),
        "hideThinkingBlock"
    );
    assert_eq!(
        frontend_to_settings_key("autoResizeImages"),
        "imageAutoResize"
    );
    assert_eq!(frontend_to_settings_key("blockImages"), "blockImages");
}

#[test]
fn test_read_settings_json_reads_agent_file() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());
    let agent_dir = dir.path().join(".pi/agent");
    fs::create_dir_all(&agent_dir).unwrap();
    fs::write(agent_dir.join("settings.json"), "{\"retryEnabled\":false}").unwrap();

    let raw = read_settings_json().unwrap();

    assert_eq!(raw, "{\"retryEnabled\":false}");
}

#[test]
fn test_read_settings_json_errors_when_missing() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());

    let err = read_settings_json().unwrap_err();

    assert!(err.contains("Failed to read settings.json"));
}

#[test]
fn test_parse_settings_response_defaults() {
    let parsed = parse_settings_response("{}");
    let settings = &parsed["settings"];

    assert_eq!(settings["thinkingLevel"], "medium");
    assert_eq!(settings["compactionEnabled"], true);
    assert_eq!(settings["retryEnabled"], true);
    assert_eq!(settings["hideThinking"], false);
    assert_eq!(settings["enableSkillCommands"], true);
    assert_eq!(settings["autoResizeImages"], true);
    assert_eq!(settings["blockImages"], false);
    assert!(settings.get("thinkingLevels").is_none());
}

#[test]
fn test_parse_settings_response_maps_values() {
    let parsed = parse_settings_response(
        r#"{"defaultThinkingLevel":"high","compactionEnabled":false,"retryEnabled":false,"hideThinkingBlock":true,"enableSkillCommands":false,"imageAutoResize":false,"blockImages":true}"#,
    );
    let settings = &parsed["settings"];

    assert_eq!(settings["thinkingLevel"], "high");
    assert_eq!(settings["compactionEnabled"], false);
    assert_eq!(settings["retryEnabled"], false);
    assert_eq!(settings["hideThinking"], true);
    assert_eq!(settings["enableSkillCommands"], false);
    assert_eq!(settings["autoResizeImages"], false);
    assert_eq!(settings["blockImages"], true);
}

#[test]
fn test_parse_settings_response_invalid_json_falls_back_to_defaults() {
    let parsed = parse_settings_response("not json");
    assert_eq!(parsed["settings"]["thinkingLevel"], "medium");
    assert_eq!(parsed["settings"]["retryEnabled"], true);
}

#[test]
fn test_write_settings_key_creates_and_updates_mapped_file() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());
    let agent_dir = dir.path().join(".pi/agent");
    fs::create_dir_all(&agent_dir).unwrap();

    write_settings_key("thinkingLevel", &serde_json::json!("xhigh")).unwrap();
    write_settings_key("blockImages", &serde_json::json!(true)).unwrap();

    let written = fs::read_to_string(agent_dir.join("settings.json")).unwrap();
    let json: JsonValue = serde_json::from_str(&written).unwrap();
    assert_eq!(json["defaultThinkingLevel"], "xhigh");
    assert_eq!(json["blockImages"], true);
}

#[test]
fn test_read_session_meta_uses_first_user_message_and_last_timestamp() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("session-1.jsonl");
    let long_text = "a".repeat(130);
    let lines = [
            r#"{"type":"session","timestamp":"2026-05-23T06:00:00Z"}"#.to_string(),
            r#"{"type":"message","timestamp":"2026-05-23T06:01:00Z","message":{"role":"assistant","content":"ignored"}}"#.to_string(),
            format!(
                "{{\"type\":\"message\",\"timestamp\":\"2026-05-23T06:02:00Z\",\"message\":{{\"role\":\"user\",\"content\":[{{\"text\":\"{}\"}}]}}}}",
                long_text
            ),
            r#"{"type":"tool_execution_end","timestamp":"2026-05-23T06:03:00Z"}"#.to_string(),
        ];
    fs::write(&session_path, lines.join("\n")).unwrap();

    let SessionCatalogMeta {
        label,
        created_ts,
        last_ts,
        ..
    } = read_session_meta(&session_path);

    assert_eq!(created_ts, "2026-05-23T06:00:00Z");
    assert_eq!(last_ts, "2026-05-23T06:03:00Z");
    assert_eq!(label.chars().count(), 121);
    assert!(label.ends_with('…'));
}

#[test]
fn test_read_session_meta_falls_back_to_filename_and_created_timestamp() {
    let dir = tempdir().unwrap();
    let session_path = dir.path().join("fallback.jsonl");
    fs::write(
            &session_path,
            "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:00:00Z\"}\n{\"type\":\"message\",\"message\":{\"role\":\"assistant\",\"content\":\"ignored\"}}\n",
        )
        .unwrap();

    let SessionCatalogMeta {
        label,
        created_ts,
        last_ts,
        ..
    } = read_session_meta(&session_path);

    assert_eq!(label, "fallback");
    assert_eq!(created_ts, "2026-05-23T06:00:00Z");
    assert_eq!(last_ts, "2026-05-23T06:00:00Z");
}

#[test]
fn test_collect_sessions_recurses_sorts_and_limits_to_30() {
    let dir = tempdir().unwrap();
    let nested = dir.path().join("nested");
    fs::create_dir_all(&nested).unwrap();

    for i in 0..32 {
        let file_path = if i % 2 == 0 {
            dir.path().join(format!("s{:02}.jsonl", i))
        } else {
            nested.join(format!("s{:02}.jsonl", i))
        };
        fs::write(
            &file_path,
            format!(
                "{{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:{:02}:00Z\"}}\n",
                i
            ),
        )
        .unwrap();
    }

    let mut metadata_reads = 0;
    let sessions = collect_sessions_with_meta_reader(dir.path(), MAX_RESUME_SESSIONS, |path| {
        metadata_reads += 1;
        read_session_meta(path)
    });

    assert_eq!(metadata_reads, MAX_RESUME_SESSIONS);
    assert_eq!(sessions.len(), MAX_RESUME_SESSIONS);
    for window in sessions.windows(2) {
        let left = window[0]["sortKey"].as_str().unwrap_or_default();
        let right = window[1]["sortKey"].as_str().unwrap_or_default();
        assert!(left >= right);
    }
}

#[test]
fn test_list_sessions_json_returns_empty_when_directory_missing() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());

    let raw = list_sessions_json().unwrap();
    let json: JsonValue = serde_json::from_str(&raw).unwrap();
    assert_eq!(json["sessions"], serde_json::json!([]));
}

#[test]
fn test_resolve_session_path_prefers_existing_recorded_path() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());
    let recorded = dir.path().join("recorded.jsonl");
    fs::write(
        &recorded,
        r#"{"type":"session","timestamp":"2026-05-23T06:00:00Z"}
"#,
    )
    .unwrap();

    let resolved = resolve_session_path(Some(recorded.to_str().unwrap()))
        .unwrap()
        .unwrap();

    assert_eq!(resolved, recorded.to_string_lossy());
}

#[test]
fn test_resolve_session_path_does_not_fall_back_to_session_name() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());
    let sessions_dir = dir.path().join(".pi/agent/sessions/archive");
    fs::create_dir_all(&sessions_dir).unwrap();
    fs::write(
            sessions_dir.join("workflow-1.jsonl"),
            r#"{"type":"message","timestamp":"2026-05-23T06:00:00Z","message":{"role":"user","content":"T0469 workflow-1"}}
"#,
        )
        .unwrap();

    let resolved = resolve_session_path(None).unwrap();

    assert_eq!(resolved, None);
}

#[test]
fn test_resolve_session_path_returns_none_when_recorded_file_is_missing() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());

    let resolved = resolve_session_path(Some("/other-machine/workflow-1.jsonl")).unwrap();

    assert_eq!(resolved, None);
}

#[test]
fn test_list_sessions_json_returns_sorted_sessions() {
    let _env_guard = env_guard();
    let dir = tempdir().unwrap();
    let _home = HomeGuard::set(dir.path());
    let sessions_dir = dir.path().join(".pi/agent/sessions/archive");
    fs::create_dir_all(&sessions_dir).unwrap();

    fs::write(
        sessions_dir.join("old.jsonl"),
        "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:00:00Z\"}\n",
    )
    .unwrap();
    fs::write(
        sessions_dir.join("new.jsonl"),
        "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:05:00Z\"}\n",
    )
    .unwrap();

    let raw = list_sessions_json().unwrap();
    let json: JsonValue = serde_json::from_str(&raw).unwrap();
    let sessions = json["sessions"].as_array().unwrap();

    assert_eq!(sessions.len(), 2);
    assert_eq!(sessions[0]["id"], "new");
    assert_eq!(sessions[1]["id"], "old");
}

#[test]
fn test_scan_agent_commands_reads_h1_and_skips_non_markdown() {
    let dir = tempdir().unwrap();
    let commands_dir = dir.path().join(".agents/commands");
    fs::create_dir_all(&commands_dir).unwrap();
    fs::write(commands_dir.join("rh-task.md"), "# Task runner\n\nbody").unwrap();
    fs::write(commands_dir.join("rh-empty.md"), "no heading").unwrap();
    fs::write(commands_dir.join("notes.txt"), "# ignore").unwrap();

    let commands = scan_agent_commands(dir.path());

    assert_eq!(commands.len(), 2);
    assert!(commands.iter().any(|command| {
        command["name"] == "rh-task"
            && command["description"] == "Task runner"
            && command["source"] == "agent-command"
    }));
    assert!(commands
        .iter()
        .any(|command| { command["name"] == "rh-empty" && command["description"] == "" }));
}

#[test]
fn test_scan_agent_commands_ignores_legacy_claude_commands() {
    let dir = tempdir().unwrap();
    let commands_dir = dir.path().join(".claude/commands");
    fs::create_dir_all(&commands_dir).unwrap();
    fs::write(commands_dir.join("rh-task.md"), "# Legacy task runner\n").unwrap();

    let commands = scan_agent_commands(dir.path());

    assert!(commands.is_empty());
}
