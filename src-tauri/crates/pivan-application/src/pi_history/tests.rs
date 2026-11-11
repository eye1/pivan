use super::*;
use attachments::{create_temp_image_attachment, AttachmentStorage};
use pivan_domain::pi_history::attachments::{
    PiRpcTempImageAttachment, MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES,
};
use settings::{write_settings_key, SettingsStore};
use std::cell::RefCell;

struct Records {
    fail: bool,
}
struct Cursor {
    position: usize,
}
impl HistoryRead for Records {
    type Cursor = Cursor;
    fn open(&self, _: &Path) -> Result<Cursor, String> {
        if self.fail {
            Err("open failed".into())
        } else {
            Ok(Cursor { position: 0 })
        }
    }
}
impl HistoryCursor for Cursor {
    fn advance(&mut self) -> Option<(usize, Option<String>)> {
        self.position += 1;
        match self.position {
            1 => Some((2, None)),
            2 => Some((4, Some("recovered".into()))),
            _ => None,
        }
    }
    fn project(&mut self) -> Vec<Value> {
        if self.position == 1 {
            vec![serde_json::json!({"type":"status","status":"error: retained"})]
        } else {
            vec![
                serde_json::json!({"type":"text","delta":"recovered","hydrateRef":{"blockIndex":0}}),
            ]
        }
    }
    fn index_tool_calls(&mut self) {}
}
#[test]
fn activity_range_uses_one_cursor_pass_before_display_tail() {
    use std::cell::Cell;
    struct LongHistory<'a> {
        opens: Cell<usize>,
        advances: &'a Cell<usize>,
    }
    struct LongCursor<'a> {
        position: usize,
        advances: &'a Cell<usize>,
    }
    impl<'a> HistoryRead for LongHistory<'a> {
        type Cursor = LongCursor<'a>;
        fn open(&self, _: &Path) -> Result<LongCursor<'a>, String> {
            self.opens.set(self.opens.get() + 1);
            Ok(LongCursor {
                position: 0,
                advances: self.advances,
            })
        }
    }
    impl HistoryCursor for LongCursor<'_> {
        fn advance(&mut self) -> Option<(usize, Option<String>)> {
            if self.position == 3000 {
                return None;
            }
            self.position += 1;
            self.advances.set(self.advances.get() + 1);
            Some((self.position, Some(format!("m{}", self.position))))
        }
        fn project(&mut self) -> Vec<Value> {
            vec![serde_json::json!({"type":"text", "ts":self.position * 60_000})]
        }
        fn activity_range_entry(&self, _: bool) -> Option<Value> {
            Some(serde_json::json!({"type":"message", "ts":self.position * 60_000}))
        }
        fn index_tool_calls(&mut self) {}
    }
    let advances = Cell::new(0);
    let store = LongHistory {
        opens: Cell::new(0),
        advances: &advances,
    };
    let loaded = load_session_activity(&store, Path::new("authored"), 400, None).unwrap();
    assert_eq!(store.opens.get(), 1);
    assert_eq!(store.advances.get(), 3000);
    assert_eq!(loaded["entries"].as_array().unwrap().len(), 400);
    assert_eq!(loaded["activityRange"]["startMs"], 60_000);
    assert_eq!(loaded["activityRange"]["endMs"], 180_000_000);
    assert_eq!(loaded["activityRange"]["complete"], true);
}

#[test]
fn history_is_retained_only_bounded_and_hydration_matches_line_or_identity() {
    let store = Records { fail: false };
    let full = load_session_activity(&store, Path::new("fixture"), 10, None).unwrap();
    assert_eq!(
        full["entries"],
        serde_json::json!([{"type":"status","status":"error: retained"},{"type":"text","delta":"recovered","hydrateRef":{"blockIndex":0}}])
    );
    assert_eq!(
        load_session_activity(&store, Path::new("fixture"), 1, None).unwrap()["entries"],
        serde_json::json!([full["entries"][1]])
    );
    assert_eq!(
        load_session_activity(&store, Path::new("fixture"), 10, Some("")).unwrap()["entries"],
        serde_json::json!([full["entries"][0]])
    );
    assert_eq!(
        load_session_activity(&Records { fail: true }, Path::new("fixture"), 10, None).unwrap_err(),
        "open failed"
    );
    let mut reference = PiRpcActivityHydrateRef {
        session_path: "fixture".into(),
        line_number: Some(4),
        message_id: Some("stale".into()),
        block_index: Some(0),
        tool_use_id: None,
    };
    assert_eq!(
        hydrate_session_activity_entry(&store, &reference, "text").unwrap()["entry"],
        full["entries"][1]
    );
    reference.line_number = Some(999);
    reference.message_id = Some("recovered".into());
    assert!(hydrate_session_activity_entry(&store, &reference, "text").is_ok());
    reference.block_index = Some(1);
    assert_eq!(
        hydrate_session_activity_entry(&store, &reference, "text").unwrap_err(),
        "Referenced session entry no longer contains a supported text block"
    );
    reference.message_id = Some("".into());
    assert_eq!(
        hydrate_session_activity_entry(&store, &reference, "text").unwrap_err(),
        "Referenced session entry was not found in the session history file"
    );
}
#[test]
fn global_controls_round_trip_only_canonical_keys_and_preserve_unknown_defaults_siblings() {
    let original = serde_json::json!({"defaultThinkingLevel":"low", "defaultModel":"saved", "compactionEnabled":false, "retryEnabled":false, "imageAutoResize":false, "blockImages":true, "compaction":{"reserveTokens":99}, "retry":{"maxRetries":4}, "images":{"extra":"kept"}, "unknown":{"secret":"synthetic"}});
    let store = Settings {
        content: RefCell::new(original.to_string()),
        fail: false,
    };
    let initial =
        pivan_domain::pi_history::settings::parse_control_settings(&store.content.borrow())
            .unwrap();
    assert_eq!(initial["settings"]["compactionEnabled"], true); // flat legacy key is ignored by Pi
    for (key, parent, child) in [
        ("compactionEnabled", "compaction", "enabled"),
        ("retryEnabled", "retry", "enabled"),
        ("autoResizeImages", "images", "autoResize"),
        ("blockImages", "images", "blockImages"),
    ] {
        let snapshot = settings::write_control_key(&store, key, &serde_json::json!(false)).unwrap();
        assert_eq!(snapshot["settings"][key], false);
        let stored: Value = serde_json::from_str(&store.content.borrow()).unwrap();
        assert_eq!(stored[parent][child], false);
        assert_eq!(stored["defaultThinkingLevel"], "low");
        assert_eq!(stored["defaultModel"], "saved");
        assert_eq!(stored["unknown"], original["unknown"]);
        assert_eq!(stored["images"]["extra"], "kept");
        assert_eq!(stored["compaction"]["reserveTokens"], 99);
        assert_eq!(stored["retry"]["maxRetries"], 4);
        assert_eq!(stored["blockImages"], true);
    }
    settings::write_control_key(&store, "hideThinking", &serde_json::json!(true)).unwrap();
    settings::write_control_key(&store, "enableSkillCommands", &serde_json::json!(false)).unwrap();
    let stored: Value = serde_json::from_str(&store.content.borrow()).unwrap();
    assert_eq!(stored["hideThinkingBlock"], true);
    assert_eq!(stored["enableSkillCommands"], false);
}

#[test]
fn global_controls_reject_uncertain_input_and_read_write_failures_without_mutation() {
    for raw in [
        "not json",
        "[]",
        "{\"images\":false}",
        "{\"retry\":{\"enabled\":\"false\"}}",
    ] {
        let store = Settings {
            content: RefCell::new(raw.into()),
            fail: false,
        };
        assert!(
            settings::write_control_key(&store, "blockImages", &serde_json::json!(true)).is_err()
        );
        assert_eq!(*store.content.borrow(), raw);
    }
    let store = Settings {
        content: RefCell::new("{}".into()),
        fail: false,
    };
    for key in [
        "thinkingLevel",
        "defaultThinkingLevel",
        "defaultModel",
        "arbitrary",
    ] {
        assert!(settings::write_control_key(&store, key, &serde_json::json!(true)).is_err());
    }
    assert!(
        settings::write_control_key(&store, "retryEnabled", &serde_json::json!("true")).is_err()
    );
    assert_eq!(*store.content.borrow(), "{}");
    let failing = Settings {
        content: RefCell::new("{}".into()),
        fail: true,
    };
    assert_eq!(
        settings::write_control_key(&failing, "retryEnabled", &serde_json::json!(true))
            .unwrap_err(),
        "write failed"
    );
    struct Unreadable;
    impl SettingsStore for Unreadable {
        fn read(&self) -> Result<String, String> {
            Err("read failed".into())
        }
        fn write(&self, _: &str) -> Result<(), String> {
            panic!("must not write after read failure")
        }
    }
    assert_eq!(
        settings::write_control_key(&Unreadable, "retryEnabled", &serde_json::json!(true))
            .unwrap_err(),
        "read failed"
    );
}

struct Settings {
    content: RefCell<String>,
    fail: bool,
}
impl SettingsStore for Settings {
    fn read(&self) -> Result<String, String> {
        Ok(self.content.borrow().clone())
    }
    fn write(&self, content: &str) -> Result<(), String> {
        if self.fail {
            return Err("write failed".into());
        }
        *self.content.borrow_mut() = content.into();
        Ok(())
    }
}
#[test]
fn settings_preserve_unknown_keys_and_propagate_failed_write() {
    let store = Settings {
        content: RefCell::new(r#"{"unknown":[1],"retryEnabled":true}"#.into()),
        fail: false,
    };
    write_settings_key(&store, "thinkingLevel", &serde_json::json!("high")).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&store.content.borrow()).unwrap(),
        serde_json::json!({"unknown":[1],"retryEnabled":true,"defaultThinkingLevel":"high"})
    );
    let failed = Settings {
        content: RefCell::new("{}".into()),
        fail: true,
    };
    assert_eq!(
        write_settings_key(&failed, "blockImages", &serde_json::json!(true)).unwrap_err(),
        "write failed"
    );
    assert_eq!(*failed.content.borrow(), "{}");
}
struct Images {
    size: usize,
    fail_decode: bool,
    writes: RefCell<Vec<(Option<String>, String)>>,
}
impl AttachmentStorage for Images {
    type Decoded = usize;
    fn decode(&self, _: &str) -> Result<usize, String> {
        if self.fail_decode {
            Err("decode failed".into())
        } else {
            Ok(self.size)
        }
    }
    fn byte_size(&self, image: &usize) -> usize {
        *image
    }
    fn create(
        &self,
        name: Option<String>,
        mime_type: String,
        image: &usize,
    ) -> Result<PiRpcTempImageAttachment, String> {
        self.writes
            .borrow_mut()
            .push((name.clone(), mime_type.clone()));
        Ok(PiRpcTempImageAttachment {
            id: "id".into(),
            name,
            mime_type,
            byte_size: *image as u64,
            temp_path: "temporary".into(),
        })
    }
    fn delete(&self, _: &str) -> Result<bool, String> {
        Err("foreign path".into())
    }
}
#[test]
fn attachment_rejection_is_before_storage_and_size_limit_is_inclusive() {
    let mut store = Images {
        size: 0,
        fail_decode: true,
        writes: RefCell::new(Vec::new()),
    };
    assert_eq!(
        create_temp_image_attachment(&store, None, "text/plain".into(), "").unwrap_err(),
        "Unsupported image attachment type: text/plain"
    );
    assert_eq!(
        create_temp_image_attachment(&store, None, "image/png".into(), "").unwrap_err(),
        "decode failed"
    );
    store.fail_decode = false;
    assert_eq!(
        create_temp_image_attachment(&store, None, "image/png".into(), "").unwrap_err(),
        "Pasted image attachment is empty"
    );
    store.size = MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES + 1;
    assert_eq!(
        create_temp_image_attachment(&store, None, "image/png".into(), "").unwrap_err(),
        "Pasted image attachment exceeds the 50 MiB temporary storage limit"
    );
    assert!(store.writes.borrow().is_empty());
    store.size -= 1;
    let image =
        create_temp_image_attachment(&store, Some(" fixture ".into()), "IMAGE/PNG".into(), "")
            .unwrap();
    assert_eq!(image.name.as_deref(), Some("fixture"));
    assert_eq!(image.mime_type, "IMAGE/PNG");
    assert_eq!(
        attachments::delete_temp_image_attachment(&store, "foreign").unwrap_err(),
        "foreign path"
    );
}
#[test]
fn picker_pages_bound_browse_io_but_search_all_candidates_and_cancel_between_files() {
    struct Catalog {
        reads: usize,
        cancel_after: usize,
    }
    impl SessionCatalog for Catalog {
        fn candidates(&self) -> Vec<PathBuf> {
            (0..1000)
                .map(|i| PathBuf::from(format!("session-{i:04}.jsonl")))
                .collect()
        }
        fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
            self.reads += 1;
            SessionCatalogMeta {
                label: path.to_string_lossy().into_owned(),
                session_id: Some("shared-id".into()),
                ..Default::default()
            }
        }
        fn cancelled(&self) -> bool {
            self.reads >= self.cancel_after
        }
    }
    let mut catalog = Catalog {
        reads: 0,
        cancel_after: usize::MAX,
    };
    let (rows, more) = session_page(&mut catalog, "", 0, 100).unwrap();
    assert_eq!(catalog.reads, 100);
    assert_eq!(rows.len(), 100);
    assert!(more);
    catalog.reads = 0;
    let (last, more) = session_page(&mut catalog, "", 900, 100).unwrap();
    assert_eq!(catalog.reads, 100);
    assert_eq!(last.len(), 100);
    assert!(!more);
    catalog.reads = 0;
    let (rows, more) = session_page(&mut catalog, "SHARED-ID", 900, 100).unwrap();
    assert_eq!(catalog.reads, 1000);
    assert_eq!(rows.len(), 100);
    assert!(!more);
    assert_eq!(
        session_page(&mut catalog, "session-0999", 0, 100)
            .unwrap()
            .0
            .len(),
        1
    );
    catalog.reads = 0;
    catalog.cancel_after = 5;
    assert!(session_page(&mut catalog, "shared", 0, 100).is_err());
    assert_eq!(catalog.reads, 5);
}

struct SearchCatalog {
    reads: usize,
}
impl SessionCatalog for SearchCatalog {
    fn candidates(&self) -> Vec<PathBuf> {
        (0..65)
            .map(|index| PathBuf::from(format!("workspace-{}/session-{index:03}.jsonl", index % 2)))
            .collect()
    }
    fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
        self.reads += 1;
        let label = if path.ends_with("session-064.jsonl") {
            "Older saved name"
        } else {
            "Duplicate label"
        };
        SessionCatalogMeta {
            label: label.into(),
            created_ts: "2026-01-01".into(),
            session_id: path
                .ends_with("session-064.jsonl")
                .then(|| "01a11a5b-26f9-75a4-b119-486b42ea7233".into()),
            ..Default::default()
        }
    }
}
#[test]
fn recent_catalog_cannot_find_older_session_outside_thirty_candidates() {
    let mut catalog = SearchCatalog { reads: 0 };
    let sessions = collect_sessions(&mut catalog, 30);
    assert_eq!(catalog.reads, 30);
    assert_eq!(sessions.len(), 30);
    assert!(!sessions
        .iter()
        .any(|session| session["label"] == "Older saved name"));
}

#[test]
fn search_covers_all_candidates_by_normalized_label_or_path_without_a_match_cap() {
    let mut catalog = SearchCatalog { reads: 0 };
    let older = search_sessions(&mut catalog, 30, "  OLDER saved  ");
    assert_eq!(catalog.reads, 65);
    assert_eq!(older.len(), 1);
    assert_eq!(older[0]["path"], "workspace-0/session-064.jsonl");
    let paths = search_sessions(&mut catalog, 30, "WORKSPACE-1/");
    assert_eq!(paths.len(), 32);
    let duplicates = search_sessions(&mut catalog, 30, "duplicate");
    assert_eq!(duplicates.len(), 64);
    assert_eq!(duplicates[0]["path"], "workspace-1/session-063.jsonl");
    assert!(search_sessions(&mut catalog, 30, "absent").is_empty());
    catalog.reads = 0;
    assert_eq!(search_sessions(&mut catalog, 30, " \t ").len(), 30);
    assert_eq!(catalog.reads, 30);
}

#[test]
fn search_matches_normalized_header_identity_beyond_recent_and_keeps_filename_identity() {
    let mut catalog = SearchCatalog { reads: 0 };
    let sessions = search_sessions(&mut catalog, 30, "  01A11A5B-26F9-75A4-B119-486B42EA7233  ");
    assert_eq!(catalog.reads, 65);
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0]["id"], "session-064");
    assert_eq!(sessions[0]["label"], "Older saved name");
    assert_eq!(search_sessions(&mut catalog, 30, "26F9-75A4"), sessions);
    assert!(search_sessions(&mut catalog, 30, "unknown-identity").is_empty());
}

#[test]
fn identifier_matches_do_not_deduplicate_paths_and_sort_by_timestamp_then_path() {
    struct Catalog;
    impl SessionCatalog for Catalog {
        fn candidates(&self) -> Vec<PathBuf> {
            vec![
                "kanban__workflow-example__attempt-1.jsonl".into(),
                "kanban__workflow-example__attempt-2.jsonl".into(),
                "archive.jsonl".into(),
            ]
        }
        fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
            SessionCatalogMeta {
                label: "Saved".into(),
                last_ts: if path == Path::new("archive.jsonl") {
                    "z"
                } else {
                    "a"
                }
                .into(),
                session_id: Some("shared-header-id".into()),
                ..Default::default()
            }
        }
    }
    let sessions = search_sessions(&mut Catalog, 1, "SHARED-HEADER-ID");
    assert_eq!(sessions.len(), 3);
    assert_eq!(sessions[0]["id"], "archive");
    assert_eq!(sessions[1]["id"], "kanban__workflow-example__attempt-2");
    let run = search_sessions(&mut Catalog, 1, " WORKFLOW-EXAMPLE ");
    assert_eq!(run.len(), 2);
    assert_ne!(run[0]["path"], run[1]["path"]);
}

#[test]
fn picker_page_boundaries_preserve_candidate_order_for_browse_and_search() {
    struct Catalog(usize);
    impl SessionCatalog for Catalog {
        fn candidates(&self) -> Vec<PathBuf> {
            (0..self.0)
                .map(|i| PathBuf::from(format!("run-{i:03}.jsonl")))
                .collect()
        }
        fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
            SessionCatalogMeta {
                label: "Match Ω".into(),
                last_ts: path.to_string_lossy().into_owned(),
                ..Default::default()
            }
        }
    }
    for count in [0, 1, 99, 100, 101] {
        for query in ["", " MATCH Ω "] {
            let (rows, more) = session_page(&mut Catalog(count), query, 0, 100).unwrap();
            assert_eq!(rows.len(), count.min(100));
            assert_eq!(more, count > 100);
            if count > 0 {
                assert_eq!(rows[0]["id"], "run-000");
            }
            if more {
                let (next, more) = session_page(&mut Catalog(count), query, 100, 100).unwrap();
                assert_eq!(next.len(), 1);
                assert_eq!(next[0]["id"], "run-100");
                assert!(!more);
            }
        }
    }
}

#[test]
fn catalog_bounds_before_metadata_and_uses_timestamp_order_inside_candidate_set() {
    struct Catalog {
        reads: Vec<String>,
    }
    impl SessionCatalog for Catalog {
        fn candidates(&self) -> Vec<PathBuf> {
            vec![
                "new-mtime.jsonl".into(),
                "old-mtime.jsonl".into(),
                "excluded.jsonl".into(),
            ]
        }
        fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
            self.reads.push(path.to_string_lossy().into_owned());
            SessionCatalogMeta {
                label: "label".into(),
                created_ts: "created".into(),
                last_ts: if path == Path::new("old-mtime.jsonl") {
                    "z"
                } else {
                    "a"
                }
                .into(),
                session_id: None,
            }
        }
    }
    let mut catalog = Catalog { reads: vec![] };
    let sessions = collect_sessions(&mut catalog, 2);
    assert_eq!(catalog.reads, vec!["new-mtime.jsonl", "old-mtime.jsonl"]);
    assert_eq!(
        sessions[0],
        serde_json::json!({"id":"old-mtime","path":"old-mtime.jsonl","label":"label","timestamp":"z","sortKey":"z"})
    );
}
