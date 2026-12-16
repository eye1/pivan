use super::*;
use crate::pi_history::attachments::{prompt_with_image_sources, PiRpcTempImageAttachment};

#[test]
fn labels_identifiers_and_timestamps_follow_saved_record_order() {
    let source = PiRpcTempImageAttachment {
        id: "native-owned".into(),
        name: None,
        mime_type: "image/png".into(),
        byte_size: 68,
        temp_path: "/exact/temporary/source.png".into(),
    };
    for (name, records, expected) in [
        ("empty", vec![], ("fallback".into(), "", "", None)),
        (
            "filename and creation timestamp",
            vec![
                serde_json::json!({"type":"session","timestamp":"created"}),
                serde_json::json!({"type":"message","message":{"role":"assistant","content":"ignored"}}),
            ],
            ("fallback".into(), "created", "created", None),
        ),
        (
            "first user, last timestamp",
            vec![
                serde_json::json!({"type":"session","timestamp":"created","id":"pi-session"}),
                serde_json::json!({"type":"message","timestamp":"first","message":{"role":"user","content":[{"text":"a".repeat(130)}]}}),
                serde_json::json!({"type":"message","message":{"role":"user","content":"later"}}),
                serde_json::json!({"type":"tool_execution_end","timestamp":"last"}),
            ],
            (
                format!("{}…", "a".repeat(120)),
                "created",
                "last",
                Some("pi-session"),
            ),
        ),
        (
            "first valid header ID and explicit rename",
            vec![
                serde_json::json!({"type":"session","id":" "}),
                serde_json::json!({"type":"message","id":"foreign","message":{"role":"user","content":"first user"}}),
                serde_json::json!({"type":"session","id":"first","timestamp":"first-ts"}),
                serde_json::json!({"type":"session","id":"second","timestamp":"created"}),
                serde_json::json!({"type":"session_info","name":" Named ","timestamp":"last"}),
                serde_json::json!({"type":"session_info","name":" ","timestamp":""}),
            ],
            (" Named ".into(), "created", "last", Some("first")),
        ),
        (
            "human prompt without model source",
            vec![
                serde_json::json!({"type":"message","message":{"role":"user","content":[{"text":prompt_with_image_sources("human prompt", std::slice::from_ref(&source)).unwrap()}, {"type":"image"}]}}),
            ],
            ("human prompt".into(), "", "", None),
        ),
        (
            "image-only fallback",
            vec![
                serde_json::json!({"type":"message","message":{"role":"user","content":prompt_with_image_sources("", &[source]).unwrap()}}),
            ],
            ("1 image attached".into(), "", "", None),
        ),
    ] {
        let mut meta = SessionMeta::new(Path::new("/fixture/fallback.jsonl"));
        for record in records {
            apply_session_meta_entry(&mut meta, &record);
        }
        let meta = meta.finish();
        assert_eq!(
            (
                meta.label,
                meta.created_ts.as_str(),
                meta.last_ts.as_str(),
                meta.session_id.as_deref()
            ),
            expected,
            "{name}"
        );
    }
}
