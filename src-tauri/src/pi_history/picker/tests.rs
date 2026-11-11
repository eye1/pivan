use super::*;
use std::collections::HashSet;
use tempfile::tempdir;

#[test]
fn picker_metadata_cache_is_fresh_bounded_and_interruptible() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("large.jsonl");
    let body = "x".repeat(4096);
    let mut raw = String::new();
    for _ in 0..800 {
        raw.push_str(&format!(
            "{}\n",
            serde_json::json!({"type":"message","message":{"role":"assistant","content":body}})
        ));
    }
    raw.push_str("{\"type\":\"session_info\",\"name\":\"Late title\"}\n");
    fs::write(&path, &raw).unwrap();
    for phase in ["cold", "warm"] {
        let chunks = std::cell::Cell::new(0);
        let started = std::time::Instant::now();
        let meta = read_meta(&path, &|| {
            chunks.set(chunks.get() + 1);
            false
        })
        .unwrap();
        assert_eq!(meta.label, "Late title");
        eprintln!(
            "T1701 optimized {phase}: fixture_bytes={} cancellation_checkpoints={} elapsed_us={}",
            raw.len(),
            chunks.get(),
            started.elapsed().as_micros()
        );
        if phase == "warm" {
            assert_eq!(chunks.get(), 0, "unchanged hit must not read records");
        }
    }
    assert_eq!(fs::read_to_string(&path).unwrap(), raw);
    // Partial record is reparsed safely after append; no retained line/body or offset.
    use std::io::Write;
    let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
    write!(file, "{{\"type\":\"session_info\",\"name\":\"").unwrap();
    assert_eq!(read_meta(&path, &|| false).unwrap().label, "Late title");
    writeln!(file, "Appended title\"}}").unwrap();
    assert_eq!(read_meta(&path, &|| false).unwrap().label, "Appended title");
    fs::write(
        &path,
        "{\"type\":\"session_info\",\"name\":\"Truncated\"}\n",
    )
    .unwrap();
    assert_eq!(read_meta(&path, &|| false).unwrap().label, "Truncated");
    let replacement = dir.path().join("replacement");
    fs::write(
        &replacement,
        "{\"type\":\"session_info\",\"name\":\"Replaced!\"}\n",
    )
    .unwrap();
    fs::rename(replacement, &path).unwrap();
    assert_eq!(read_meta(&path, &|| false).unwrap().label, "Replaced!");
    fs::remove_file(&path).unwrap();
    assert!(read_meta(&path, &|| false).is_err());
    fs::write(&path, raw).unwrap();
    let chunks = std::cell::Cell::new(0);
    assert!(read_meta(&path, &|| {
        chunks.set(chunks.get() + 1);
        chunks.get() > 3
    })
    .is_err());
    assert_eq!(chunks.get(), 4);
    let cache = cache().lock().unwrap();
    assert!(cache.entries.len() <= CACHE_ENTRIES && cache.bytes <= CACHE_BYTES);
}

#[test]
fn picker_pages_all_candidates_and_rejects_foreign_or_mutated_views() {
    let dir = tempdir().unwrap();
    for i in 0..205 {
        fs::write(dir.path().join(format!("workflow-run-{i:03}.jsonl")), format!("{}\n", serde_json::json!({"type":"session", "id":format!("header-{i}"),"timestamp":"2026-11-11T00:00:00Z"}))).unwrap();
    }
    let mut cursor = None;
    let mut paths = HashSet::new();
    for expected in [100, 100, 5] {
        let result = page(dir.path(), "", cursor.as_deref(), &|| false).unwrap();
        let rows = result["sessions"].as_array().unwrap();
        assert_eq!(rows.len(), expected);
        for row in rows {
            assert!(paths.insert(row["path"].as_str().unwrap().to_owned()));
        }
        cursor = result["nextCursor"].as_str().map(str::to_owned);
    }
    assert_eq!(paths.len(), 205);
    assert!(cursor.is_none());
    let search = page(dir.path(), " HEADER- ", None, &|| false).unwrap();
    assert_eq!(search["sessions"].as_array().unwrap().len(), 100);
    let cursor = search["nextCursor"].as_str().unwrap();
    assert!(page(dir.path(), "foreign", Some(cursor), &|| false).is_err());
    assert_eq!(
        page(dir.path(), "header-204", None, &|| false).unwrap()["sessions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    fs::write(dir.path().join("added.jsonl"), "{}").unwrap();
    assert!(page(dir.path(), "header-", Some(cursor), &|| false).is_err());
    assert!(page(dir.path(), "", Some("../../outside:100"), &|| false).is_err());
    assert!(page(dir.path(), "", None, &|| true).is_err());
}

#[test]
fn picker_mutation_during_read_is_not_cached_as_fresh() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("mutation.jsonl");
    fs::write(&path, "{\"type\":\"session_info\",\"name\":\"Before\"}\n").unwrap();
    let checks = std::cell::Cell::new(0);
    let result = read_meta(&path, &|| {
        checks.set(checks.get() + 1);
        if checks.get() == 2 {
            fs::write(&path, "{\"type\":\"session_info\",\"name\":\"After\"}\n").unwrap();
        }
        false
    });
    assert!(result.unwrap_err().contains("changed"));
    assert_eq!(read_meta(&path, &|| false).unwrap().label, "After");
}

#[test]
fn picker_cache_eviction_is_lru_and_roots_are_independent() {
    let mut cache = MetadataCache::default();
    let fingerprint = Fingerprint {
        len: 1,
        modified: None,
        #[cfg(unix)]
        identity: (1, 1, 1, 1),
    };
    for index in 0..CACHE_ENTRIES {
        cache.insert(
            PathBuf::from(format!("/authored-root/{index}")),
            fingerprint.clone(),
            SessionCatalogMeta {
                label: index.to_string(),
                ..Default::default()
            },
        );
    }
    assert!(cache
        .get(Path::new("/authored-root/0"), &fingerprint)
        .is_some());
    cache.insert(
        PathBuf::from("/other-root/0"),
        fingerprint.clone(),
        SessionCatalogMeta {
            label: "other".into(),
            ..Default::default()
        },
    );
    assert_eq!(cache.entries.len(), CACHE_ENTRIES);
    assert!(cache
        .get(Path::new("/authored-root/1"), &fingerprint)
        .is_none());
    assert_eq!(
        cache
            .get(Path::new("/authored-root/0"), &fingerprint)
            .unwrap()
            .label,
        "0"
    );
    assert_eq!(
        cache
            .get(Path::new("/other-root/0"), &fingerprint)
            .unwrap()
            .label,
        "other"
    );
}

#[test]
fn picker_scope_generations_cancel_only_their_own_work_and_gate_scans() {
    // Admission's real per-scope mutex serializes scans; generations supersede
    // an active reader without acquiring that mutex or cancelling other scopes.
    let request = |scope: &str, generation| PickerRequest {
        scope: scope.into(),
        generation,
        cursor: None,
        cancel: false,
    };
    let a = admit(&request("authored-a", 1)).unwrap();
    let b = admit(&request("authored-b", 1)).unwrap();
    let guard = tauri::async_runtime::block_on(a.gate.lock());
    assert!(a.gate.try_lock().is_err());
    assert!(b.gate.try_lock().is_ok());
    assert!(Arc::ptr_eq(&a, &admit(&request("authored-a", 3)).unwrap()));
    admit(&request("authored-a", 2)).unwrap(); // delayed obsolete admission cannot revive work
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

#[test]
fn picker_large_single_record_cancels_between_chunks_and_preserves_parser_compatibility() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("large-single-record.jsonl");
    let raw = format!(
        "malformed\n{}\n{}\n{}\n{{partial",
        serde_json::json!({"type":"message","message":{"role":"user","content":"Human fallback"}}),
        serde_json::json!({"type":"message","message":{"role":"assistant","content":"x".repeat(8 * 1024 * 1024)}}),
        serde_json::json!({"type":"session_info","name":"Late authoritative name"})
    );
    fs::write(&path, &raw).unwrap();
    let checks = std::cell::Cell::new(0);
    assert!(read_meta(&path, &|| {
        checks.set(checks.get() + 1);
        checks.get() == 8
    })
    .is_err());
    assert_eq!(checks.get(), 8);
    let fresh = read_meta(&path, &|| false).unwrap();
    let legacy = super::super::read_session_meta(&path);
    assert_eq!(fresh.label, legacy.label);
    assert_eq!(fresh.label, "Late authoritative name");
    assert_eq!(fs::read_to_string(&path).unwrap(), raw);
}
