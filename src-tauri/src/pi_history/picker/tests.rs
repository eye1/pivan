use super::*;
use std::collections::HashSet;
use std::fs;
use tempfile::tempdir;

fn page(
    root: &Path,
    query: &str,
    cursor: Option<&str>,
    cancelled: &dyn Fn() -> bool,
) -> Result<JsonValue, String> {
    super::page(root, query, cursor, &PickerView::default(), cancelled)
}
fn page_with_accounting(
    root: &Path,
    query: &str,
    cursor: Option<&str>,
    cancelled: &dyn Fn() -> bool,
    accounting: &mut catalog::ReadAccounting,
) -> Result<JsonValue, String> {
    super::page_with_accounting(
        root,
        query,
        cursor,
        &PickerView::default(),
        cancelled,
        accounting,
    )
}

#[test]
fn catalog_pages_all_candidates_and_rejects_foreign_or_mutated_views() {
    let dir = tempdir().unwrap();
    let sessions = dir.path().join("sessions");
    fs::create_dir(&sessions).unwrap();
    for i in 0..205 {
        fs::write(sessions.join(format!("workflow-run-{i:03}.jsonl")), format!("{}\n", serde_json::json!({"type":"session", "id":format!("header-{i}"),"timestamp":"2026-11-11T00:00:00Z"}))).unwrap();
    }
    let mut cursor = None;
    let mut paths = HashSet::new();
    for expected in [100, 100, 5] {
        let result = page(&sessions, "", cursor.as_deref(), &|| false).unwrap();
        let rows = result["sessions"].as_array().unwrap();
        assert_eq!(rows.len(), expected);
        for row in rows {
            assert!(paths.insert(row["path"].as_str().unwrap().to_owned()));
        }
        cursor = result["nextCursor"].as_str().map(str::to_owned);
    }
    assert_eq!(paths.len(), 205);
    assert!(cursor.is_none());
    let search = page(&sessions, " HEADER- ", None, &|| false).unwrap();
    assert_eq!(search["sessions"].as_array().unwrap().len(), 100);
    let cursor = search["nextCursor"].as_str().unwrap();
    assert!(page(&sessions, "foreign", Some(cursor), &|| false).is_err());
    assert_eq!(
        page(&sessions, "header-204", None, &|| false).unwrap()["sessions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    fs::write(sessions.join("added.jsonl"), "{}").unwrap();
    let error = page(&sessions, "header-", Some(cursor), &|| false).unwrap_err();
    assert!(
        error.contains("changed"),
        "membership still invalidates cursors: {error}"
    );
    assert_eq!(
        page(&sessions, "added", None, &|| false).unwrap()["sessions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    fs::remove_file(sessions.join("added.jsonl")).unwrap();
    fs::remove_file(sessions.join("workflow-run-000.jsonl")).unwrap();
    assert!(page(&sessions, "header-", Some(cursor), &|| false)
        .unwrap_err()
        .contains("changed"));
    assert!(page(&sessions, "", Some("../../outside:100"), &|| false).is_err());
    assert!(page(&sessions, "", None, &|| true).is_err());
}

#[test]
fn fresh_picker_beyond_old_cache_limit_and_large_appends_never_read_transcripts() {
    let dir = tempdir().unwrap();
    let sessions = dir.path().join("sessions");
    fs::create_dir(&sessions).unwrap();
    for i in 0..4101 {
        fs::write(
            sessions.join(format!("run-{i:04}.jsonl")),
            format!(
                "{}\n{}\n",
                serde_json::json!({"type":"session","id":format!("header-{i}")}),
                serde_json::json!({"type":"session_info","name":format!("Name Ω {i}")})
            ),
        )
        .unwrap();
    }
    // Fixture production is separate from runtime discovery: all records are complete.
    let records = dir.path().join("pivan-session-catalog-v1/records");
    fs::create_dir_all(&records).unwrap();
    use sha2::{Digest, Sha256};
    for i in 0..4101 {
        let path = sessions.join(format!("run-{i:04}.jsonl"));
        let path = path.to_str().unwrap();
        fs::write(records.join(format!("{:x}.json", Sha256::digest(path.as_bytes()))),
            serde_json::to_vec(&serde_json::json!({"schemaVersion":1,"path":path,"sessionId":format!("header-{i}"),"name":format!("Name Ω {i}"),"fallback":"fixture","cwd":null})).unwrap()).unwrap();
    }
    use std::io::Write;
    let mut file = fs::OpenOptions::new()
        .append(true)
        .open(sessions.join("run-0000.jsonl"))
        .unwrap();
    writeln!(file, "{}", serde_json::json!({"type":"message","message":{"role":"assistant","content":"x".repeat(4 * 1024 * 1024)}})).unwrap();
    // No retained reader/cache object. Every call reconstructs its entire catalog.
    for query in ["", "Name Ω 0", "header-4100", "run-4099"] {
        let mut reads = catalog::ReadAccounting::default();
        let result = page_with_accounting(&sessions, query, None, &|| false, &mut reads).unwrap();
        assert!(!result["sessions"].as_array().unwrap().is_empty());
        assert_eq!((reads.opens, reads.bytes), (0, 0), "{query}");
        if let Some(cursor) = result["nextCursor"].as_str() {
            page_with_accounting(&sessions, query, Some(cursor), &|| false, &mut reads).unwrap();
            assert_eq!((reads.opens, reads.bytes), (0, 0));
        }
    }
}

#[test]
fn picker_scope_generations_cancel_only_their_own_work() {
    let request = |scope: &str, generation| PickerRequest {
        scope: scope.into(),
        generation,
        cursor: None,
        cancel: false,
        view: PickerView::default(),
    };
    let a = admit(&request("authored-a", 1)).unwrap();
    let b = admit(&request("authored-b", 1)).unwrap();
    let guard = tauri::async_runtime::block_on(a.gate.lock());
    assert!(a.gate.try_lock().is_err());
    assert!(b.gate.try_lock().is_ok());
    assert!(Arc::ptr_eq(&a, &admit(&request("authored-a", 3)).unwrap()));
    admit(&request("authored-a", 2)).unwrap();
    assert_eq!(a.generation.load(Ordering::SeqCst), 3);
    assert_eq!(b.generation.load(Ordering::SeqCst), 1);
    drop(guard);
    assert!(a.gate.try_lock().is_ok());
    assert!(admit(&request("", 1)).is_err());
    assert!(admit(&request("authored-a", 0)).is_err());
    let cancel: PickerRequest = serde_json::from_value(
        serde_json::json!({"scope":"authored-a","generation":4,"cancel":true}),
    )
    .unwrap();
    assert_eq!(
        tauri::async_runtime::block_on(snapshot(String::new(), cancel)).unwrap()["sessions"],
        serde_json::json!([])
    );
    assert_eq!(a.generation.load(Ordering::SeqCst), 4);
}
