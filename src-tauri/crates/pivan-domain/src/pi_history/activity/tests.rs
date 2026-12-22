use super::*;
use crate::pi_history::attachments::{prompt_with_image_sources, PiRpcTempImageAttachment};
use crate::pi_history::delivery::{LEGACY_SESSION_DELIVERY_HEADER, SESSION_DELIVERY_HEADER};

const SESSION: &str = "/fixture/session.jsonl";
const EFFECTS: ProjectionEffects = ProjectionEffects {
    operator_key: |text| format!("key:{text}"),
    workspace_input_path: |input| input_path_at(input, Some(Path::new("/workspace"))),
};

fn project(projector: &mut ActivityProjector, value: &JsonValue, line: usize) -> Vec<JsonValue> {
    projector.observe(value, line);
    let entries = projector.project(value, Path::new(SESSION), line, EFFECTS);
    projector.finish_entry(value);
    entries
}

fn at(line: usize, id: &str) -> JsonValue {
    serde_json::json!({"sessionPath": SESSION, "lineNumber": line, "messageId": id})
}

#[test]
fn session_delivery_restores_as_a_notice_not_operator_activity() {
    for (header, label) in [
        (
            LEGACY_SESSION_DELIVERY_HEADER,
            "Message from session test (direction only, not operator consent)",
        ),
        (
            SESSION_DELIVERY_HEADER,
            "Operator decision via coordinator test",
        ),
    ] {
        let body = format!("{header}\n{label}:\nfixture text");
        let record = serde_json::json!({"id":"generated-1","message":{"role":"user","timestamp":1000,"content":[{"type":"text","text":body}]}});
        let activities = project(&mut ActivityProjector::default(), &record, 2);
        assert_eq!(
            activities,
            [serde_json::json!({"type":"status","status":body,"ts":1000})]
        );
    }
}

#[test]
fn coordinator_mode_notices_stay_plain_status_and_have_no_operator_reference() {
    use crate::pi_live::task_watch::coordinator_notice::{GrantEnd, Notice};

    for (notice, text) in [
        (
            Notice::On,
            "Coordinator mode is on: your decisions count as the operator's for tasks you created or watch.",
        ),
        (Notice::Off(None), "Coordinator mode is off: send direction only and refer decisions to the operator."),
        (Notice::Off(Some(GrantEnd::Ended)), "Coordinator mode is off: send direction only and refer decisions to the operator."),
        (Notice::Off(Some(GrantEnd::Stop)), "Coordinator mode is off (Stop): send direction only and refer decisions to the operator."),
        (Notice::Off(Some(GrantEnd::SessionClosed)), "Coordinator mode is off (session closed): send direction only and refer decisions to the operator."),
        (Notice::Off(Some(GrantEnd::Reopened)), "Coordinator mode is off (conversation reopened): send direction only and refer decisions to the operator."),
        (Notice::Off(Some(GrantEnd::ConversationChanged)), "Coordinator mode is off (conversation changed): send direction only and refer decisions to the operator."),
    ] {
        let body = notice.render();
        assert_eq!(body, format!("{SESSION_DELIVERY_HEADER}\nNotice from the Pivan app (status only; grants nothing):\n{text}"));
        let record = serde_json::json!({"id":"generated-1","message":{"role":"user","timestamp":1000,"content":[{"type":"text","text":body}]}});
        assert_eq!(
            project(&mut ActivityProjector::default(), &record, 2),
            [serde_json::json!({"type":"status","status":body,"ts":1000})]
        );
    }
}

#[test]
fn session_delivery_history_projects_structured_status() {
    let raw = r#"{"text":"Questionnaire answers:\n- Scope: minimal"}"#;
    let body = format!("{SESSION_DELIVERY_HEADER}\nOperator decision via coordinator 31:\n{raw}\n");
    let record = serde_json::json!({"id":"generated-1","message":{"role":"user","timestamp":1000,"content":[{"type":"text","text":body}]}});
    let activities = project(&mut ActivityProjector::default(), &record, 2);
    assert_eq!(
        activities,
        [serde_json::json!({
            "type": "status", "status": body, "ts": 1000,
            "delivery": { "inputs": [{
                "kind": "message", "sender": "31", "decision": true,
                "text": "Questionnaire answers:\n- Scope: minimal", "answers": ["Scope: minimal"], "raw": raw,
            }] },
        })]
    );
}

#[test]
fn messages_project_in_order_with_exact_references() {
    let source = PiRpcTempImageAttachment {
        id: "native-owned".into(),
        name: None,
        mime_type: "image/png".into(),
        byte_size: 68,
        temp_path: "/exact/temporary/source.png".into(),
    };
    for (name, content, expected) in [
        (
            "user",
            serde_json::json!("what this repo?"),
            "what this repo?",
        ),
        (
            "prompt plus image",
            serde_json::json!([{"type":"text","text":prompt_with_image_sources("original operator prompt", std::slice::from_ref(&source)).unwrap()}]),
            "original operator prompt",
        ),
        (
            "image only",
            serde_json::json!([{"type":"text","text":prompt_with_image_sources("", &[source]).unwrap()}, {"type":"image","data":"opaque"}]),
            "1 image attached",
        ),
        ("no display text", serde_json::json!([]), ""),
    ] {
        let entries = project(
            &mut ActivityProjector::default(),
            &serde_json::json!({"id":"user-1","message":{"role":"user","timestamp":1000,"content":content}}),
            2,
        );
        let wanted = if expected.is_empty() {
            vec![]
        } else {
            vec![
                serde_json::json!({"type":"user-input","text":expected,"operatorKey":format!("key:{expected}"),"ts":1000,"hydrateRef":at(2,"user-1")}),
            ]
        };
        assert_eq!(entries, wanted, "{name}");
    }

    for (name, stop, mut wanted) in [
        ("normal assistant", "stop", vec![]),
        (
            "failed assistant",
            "error",
            vec![
                serde_json::json!({"type":"status","status":"error: Failure token=[redacted]","ts":1001}),
            ],
        ),
    ] {
        let record = serde_json::json!({"id":"assistant-1","message":{"role":"assistant","timestamp":1001,"stopReason":stop,"errorMessage":"Failure token=sample","content":[
            {"type":"thinking","content":"checking tool"},
            {"type":"tool_use","tool_use_id":"call_snake","tool_name":"read","input":{"path":"README.md"}},
            {"type":"text","text":""}, {"type":"image"},
            {"type":"text","content":"This repo is `pivan-workspace`; see `epics/`."}
        ]}});
        wanted.extend([
            serde_json::json!({"type":"thinking","delta":"checking tool","complete":true,"ts":1001,"hydrateRef":{"sessionPath":SESSION,"lineNumber":3,"messageId":"assistant-1","blockIndex":0}}),
            serde_json::json!({"type":"tool-use","id":"call_snake","name":"read","input":{"path":"README.md"},"ts":1001,"hydrateRef":{"sessionPath":SESSION,"lineNumber":3,"messageId":"assistant-1","blockIndex":1,"toolUseId":"call_snake"}}),
            serde_json::json!({"type":"text","delta":"This repo is `pivan-workspace`; see `epics/`.","ts":1001,"hydrateRef":{"sessionPath":SESSION,"lineNumber":3,"messageId":"assistant-1","blockIndex":4}}),
        ]);
        assert_eq!(
            project(&mut ActivityProjector::default(), &record, 3),
            wanted,
            "{name}"
        );
    }
}

#[test]
fn top_level_errors_project_status_not_activity_messages() {
    for (name, raw, expected) in [
        ("ordinary provider error", serde_json::json!({"type":"error","error":{"message":"Error: 402 Insufficient Balance"}}), "Error: 402 Insufficient Balance"),
        ("rate limit with provider detail", serde_json::json!({"type":"error","error":{"message":"Provider returned error","code":429,"metadata":{"raw":"stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly."}}}), "Provider returned error (code 429): stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly."),
        ("extension failure", serde_json::json!({"type":"extension_error","data":{"errorMessage":"Failure api_key=synthetic"}}), "Failure api_key=[redacted]"),
        ("missing detail", serde_json::json!({"type":"error","error":null}), "Pi reported a failure without details"),
    ] {
        assert_eq!(project(&mut ActivityProjector::default(), &raw, 4), [serde_json::json!({"type":"status","status":format!("error: {expected}"),"ts":4})], "{name}");
    }
}

fn index(projector: &mut ActivityProjector, tool: &str, input: JsonValue) {
    projector.index_tool_calls(&serde_json::json!({"message":{"role":"assistant","content":[{"type":"tool-call","id":"call","name":tool,"arguments":input}]}}));
}

fn read_byte_cases(
) -> impl IntoIterator<Item = (&'static str, &'static str, JsonValue, bool, Option<u64>)> {
    let text_block = |text| serde_json::json!([{"type":"text","text":text}]);
    [
        ("ascii", "read", serde_json::json!("ASCII"), false, Some(5)),
        ("utf8", "READ", serde_json::json!("é🦀"), false, Some(6)),
        (
            "empty plain text",
            "read",
            serde_json::json!(""),
            false,
            Some(0),
        ),
        ("empty text block", "read", text_block(""), false, Some(0)),
        (
            "joined blocks",
            "read",
            serde_json::json!([{"type":"text","text":"é"},{"type":"text","content":"🦀"}]),
            false,
            Some(7),
        ),
        (
            "output alias",
            "read",
            serde_json::json!([{"type":"text","output":"legacy"}]),
            false,
            Some(6),
        ),
        ("null content", "read", JsonValue::Null, false, None),
        ("empty list", "read", serde_json::json!([]), false, None),
        (
            "missing text",
            "read",
            serde_json::json!([{"type":"text"}]),
            false,
            None,
        ),
        (
            "number is not authoritative",
            "read",
            serde_json::json!([{"type":"text","text":123}]),
            false,
            None,
        ),
        (
            "opaque image",
            "read",
            serde_json::json!([{"type":"image","data":"opaque"}]),
            false,
            None,
        ),
        (
            "mixed image and text",
            "read",
            serde_json::json!([{"type":"text","text":"image preview"},{"type":"image","data":"opaque"}]),
            false,
            None,
        ),
        (
            "failed read",
            "read",
            serde_json::json!("failed"),
            true,
            None,
        ),
        (
            "not a read",
            "bash",
            serde_json::json!("not a read"),
            false,
            None,
        ),
        (
            "missing tool call",
            "read",
            serde_json::json!("body"),
            false,
            None,
        ),
    ]
}

#[test]
fn exact_read_bytes_require_authoritative_successful_text() {
    for (name, tool, content, is_error, expected) in read_byte_cases() {
        let mut projector = ActivityProjector::default();
        if name != "missing tool call" {
            index(
                &mut projector,
                tool,
                serde_json::json!({"file_path":"/fixture/repeated.txt"}),
            );
        }
        let entries = project(
            &mut projector,
            &serde_json::json!({"message":{"role":"tool_result","tool_use_id":"call","tool_name":tool,"content":content,"isError":is_error}}),
            2,
        );
        assert_eq!(
            entries[0].get("exactResultBytes"),
            expected.map(|n| serde_json::json!(n)).as_ref(),
            "{name}"
        );
    }
}

#[test]
fn result_aliases_and_read_paths_preserve_header_and_effect_boundaries() {
    for (name, header_line, cwd, tool, path, expected) in [
        (
            "absolute cwd on physical first line",
            1,
            "/saved",
            "read",
            "README.md",
            "/saved/README.md",
        ),
        (
            "late cwd ignored",
            2,
            "/saved",
            "READ",
            "README.md",
            "README.md",
        ),
        (
            "relative cwd ignored",
            1,
            "saved",
            "read",
            "README.md",
            "README.md",
        ),
        (
            "absolute read path",
            1,
            "/saved",
            "read",
            "/original",
            "/original",
        ),
        (
            "non-read uses native callback",
            1,
            "/saved",
            "edit",
            "README.md",
            "/workspace/README.md",
        ),
    ] {
        let mut projector = ActivityProjector::default();
        project(
            &mut projector,
            &serde_json::json!({"type":"session","cwd":cwd}),
            header_line,
        );
        index(&mut projector, tool, serde_json::json!({"path":path}));
        let entries = project(
            &mut projector,
            &serde_json::json!({"id":"result-1","message":{"role":"tool_result","timestamp":1001,"toolUseId":"call","content":[{"type":"text","content":"read body"}]}}),
            3,
        );
        let mut wanted = serde_json::json!({"type":"tool-result","toolUseId":"call","toolName":tool,"content":"read body","isError":false,"ts":1001,"filePath":expected,"hydrateRef":{"sessionPath":SESSION,"lineNumber":3,"messageId":"result-1","toolUseId":"call"}});
        if tool.eq_ignore_ascii_case("read") {
            wanted["exactResultBytes"] = serde_json::json!(9);
        }
        assert_eq!(entries, [wanted], "{name}");
    }
}

#[test]
fn durations_accept_only_finite_numbers_in_the_wire_range() {
    for (name, input, expected) in [
        ("zero", serde_json::json!(0), Some(0.0)),
        ("fraction", serde_json::json!(12.5), Some(12.5)),
        (
            "max",
            serde_json::json!(9_007_199_254_740_991_u64),
            Some(9_007_199_254_740_991.0),
        ),
        ("negative", serde_json::json!(-1), None),
        (
            "outside safe integer range",
            serde_json::json!(9_007_199_254_740_992_u64),
            None,
        ),
        ("numeric string", serde_json::json!("12"), None),
        ("boolean", serde_json::json!(true), None),
        ("huge number", serde_json::json!(1e100), None),
        ("null", JsonValue::Null, None),
    ] {
        let entries = project(
            &mut ActivityProjector::default(),
            &serde_json::json!({"message":{"role":"toolResult","toolCallId":"call","toolName":"read","durationMs":input,"isError":true}}),
            2,
        );
        assert_eq!(
            entries[0].get("durationMs"),
            expected.map(|n| serde_json::json!(n)).as_ref(),
            "{name}"
        );
        assert_eq!(
            entries[0].get("durationBasis").and_then(JsonValue::as_str),
            expected.map(|_| "native-execution"),
            "{name}"
        );
        assert_eq!(entries[0]["isError"], true, "{name}");
    }
}

#[test]
fn failed_tool_results_use_the_shared_redaction_rules() {
    for (input, expected) in [
        ("", "Pi tool failed without details"),
        (
            "Failure Authorization: Bearer fake-secret",
            "Failure Authorization: Bearer [redacted]",
        ),
        (
            "Failure token=sample; safe context",
            "Failure token=[redacted]; safe context",
        ),
    ] {
        let entries = project(
            &mut ActivityProjector::default(),
            &serde_json::json!({"id":"result","message":{"role":"toolResult","toolCallId":"call","toolName":"bash","isError":true,"content":[{"type":"text","text":input}]}}),
            2,
        );
        assert_eq!(
            entries,
            [
                serde_json::json!({"type":"tool-result","toolUseId":"call","toolName":"bash","content":expected,"isError":true,"ts":2,"hydrateRef":{"sessionPath":SESSION,"lineNumber":2,"messageId":"result","toolUseId":"call"}})
            ],
            "{input}"
        );
    }
}

#[test]
fn inferred_reads_require_success_and_valid_details() {
    let read = serde_json::json!({"path":"/w/.agents/skills/demo/SKILL.md","command":"cat","startLine":null,"endLine":null,"bytes":14,"lines":2});
    for (name, error, reads, expected) in [
        (
            "valid",
            false,
            serde_json::json!([read]),
            Some(serde_json::json!([read])),
        ),
        ("failed", true, serde_json::json!([read]), None),
        (
            "malformed",
            false,
            serde_json::json!([{"path":"relative"}]),
            None,
        ),
    ] {
        let entries = project(
            &mut ActivityProjector::default(),
            &serde_json::json!({"message":{"role":"toolResult","toolCallId":"call","toolName":"bash","isError":error,"content":"# Demo","details":{"pivanInferredReads":{"schemaVersion":1,"reads":reads}}}}),
            2,
        );
        assert_eq!(entries[0].get("inferredReads"), expected.as_ref(), "{name}");
    }
}

#[test]
fn diff_payload_requires_original_call_path_and_numbered_diff() {
    let raw = " 9 before\n-10 old\n+10 new\n 11 after";
    for (name, input, details, is_error, expected) in [
        (
            "saved edit",
            Some(serde_json::json!({"path":"/fixture/src.rs"})),
            serde_json::json!({"diff":raw}),
            false,
            true,
        ),
        (
            "failed result with diff",
            Some(serde_json::json!({"path":"/fixture/src.rs"})),
            serde_json::json!({"diff":raw}),
            true,
            true,
        ),
        (
            "missing call",
            None,
            serde_json::json!({"diff":raw}),
            false,
            false,
        ),
        (
            "missing path",
            Some(serde_json::json!({})),
            serde_json::json!({"diff":raw}),
            false,
            false,
        ),
        (
            "missing details.diff",
            Some(serde_json::json!({"path":"/fixture/src.rs"})),
            serde_json::json!({}),
            false,
            false,
        ),
    ] {
        let mut projector = ActivityProjector::default();
        if let Some(input) = input {
            index(&mut projector, "edit", input);
        }
        let entries = project(
            &mut projector,
            &serde_json::json!({"id":"result-1","message":{"role":"toolResult","toolCallId":"call","toolName":"edit","isError":is_error,"details":details}}),
            2,
        );
        let result = &entries[0];
        assert_eq!(
            result["hydrateRef"],
            serde_json::json!({"sessionPath":SESSION,"lineNumber":2,"messageId":"result-1","toolUseId":"call"}),
            "{name}"
        );
        let payload = result.get("diffPayload");
        if expected {
            let payload = payload.unwrap();
            let direct =
                diff_payload_from_pi_tool_diff("call", "edit", "/fixture/src.rs", raw).unwrap();
            assert_eq!(payload, &serde_json::to_value(direct).unwrap());
            assert_eq!(result["filePath"], "/fixture/src.rs");
            assert_eq!(payload["source"], "pi-rpc-tool-result-diff");
            assert_eq!(payload["before"], "before\nold\nafter");
            assert_eq!(payload["after"], "before\nnew\nafter");
            assert_eq!(payload["hunks"][0]["beforeStartLine"], 9);
            assert_eq!(payload["hunks"][0]["afterStartLine"], 9);
        } else {
            assert_eq!(payload, None, "{name}");
        }
    }
}

#[test]
fn origins_are_validated_only_for_pending_ids_and_clear_after_result() {
    let call = serde_json::json!({"message":{"role":"assistant","content":[{"type":"toolCall","id":"reuse","name":"bash"}]}});
    let result = serde_json::json!({"message":{"role":"toolResult","toolCallId":"reuse","content":"result"}});
    let marker = |id, cwd, schema| serde_json::json!({"type":"custom","customType":"pivan-tool-origin","data":{"schemaVersion":schema,"workspaceRoot":"/fixture","cwd":cwd,"values":{"SECRET":"never-return"},"toolCallId":id,"sessionId":"pi-session"}});
    let mut projector = ActivityProjector::default();
    for (name, value, cwd) in [
        ("orphan", marker("reuse", "/orphan", 1), None),
        ("new pending call", call.clone(), None),
        ("validated", marker("reuse", "/first", 1), Some("/first")),
        ("available while on result", result.clone(), Some("/first")),
        ("late after result", marker("reuse", "/late", 1), None),
        ("reused id", call.clone(), None),
        ("foreign id", marker("other", "/foreign", 1), None),
        ("bad schema", marker("reuse", "/bad-schema", 2), None),
        ("invalid cwd", marker("reuse", "relative", 1), None),
        (
            "new valid origin",
            marker("reuse", "/third", 1),
            Some("/third"),
        ),
        ("call reuse without result", call, None),
        ("result without marker", result, None),
        ("still cleared", marker("reuse", "/after", 1), None),
    ] {
        projector.observe(&value, 8);
        let origin = projector.origin("reuse");
        assert_eq!(
            origin.as_ref().and_then(|v| v["cwd"].as_str()),
            cwd,
            "{name}"
        );
        let entries = projector.project(&value, Path::new(SESSION), 8, EFFECTS);
        if is_origin_entry(&value) {
            assert_eq!(
                entries,
                origin
                    .into_iter()
                    .map(|origin| serde_json::json!({"type":"tool-log-origin","origin":origin}))
                    .collect::<Vec<_>>(),
                "{name}"
            );
            assert!(
                !serde_json::to_string(&entries)
                    .unwrap()
                    .contains("never-return"),
                "{name}"
            );
        }
        assert_eq!(
            ends_origin_search(&value, "reuse"),
            value.get("message").is_some(),
            "{name}"
        );
        projector.finish_entry(&value);
        if is_tool_result(&value) {
            assert!(projector.origin("reuse").is_none(), "{name}");
        }
    }
}
