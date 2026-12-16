use super::*;
use tempfile::tempdir;

fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let dir = tempdir().unwrap();
    let sessions = dir.path().join("sessions");
    fs::create_dir(&sessions).unwrap();
    let root = dir.path().join("pivan-session-catalog-v1");
    (dir, sessions, root)
}
fn load_all(sessions: &Path) -> (Vec<Entry>, ReadAccounting) {
    let mut reads = ReadAccounting::default();
    let entries = load(sessions, &|| false, &mut reads).unwrap();
    (entries, reads)
}
#[test]
fn absent_records_are_repaired_individually_after_prior_success_and_deletion() {
    let (_dir, sessions, root) = fixture();
    let intact = sessions.join("intact.jsonl");
    fs::write(&intact, "{\"type\":\"session_info\",\"name\":\"Keep\"}\n").unwrap();
    load_all(&sessions);
    fs::write(&intact, "not parsed again".repeat(300_000)).unwrap();
    for filename in ["old-writer.jsonl", "later-old-writer.jsonl"] {
        let path = sessions.join(filename);
        let raw = "{\"type\":\"session\",\"id\":\"old-writer\"}\n{\"type\":\"session_info\",\"name\":\"Recovered Ω\"}\n";
        fs::write(&path, raw).unwrap();
        let (entries, reads) = load_all(&sessions);
        assert_eq!((reads.opens, reads.bytes), (1, raw.len() as u64));
        assert_eq!(
            entries.iter().find(|e| e.path == path).unwrap().meta.label,
            "Recovered Ω"
        );
        assert_eq!(
            entries
                .iter()
                .find(|e| e.path == intact)
                .unwrap()
                .meta
                .label,
            "Keep"
        );
        assert_eq!(fs::read(&path).unwrap(), raw.as_bytes());
        assert_eq!(
            (load_all(&sessions).1.opens, load_all(&sessions).1.bytes),
            (0, 0)
        );
        fs::remove_file(record_path(&root, &path).unwrap()).unwrap();
        assert_eq!(load_all(&sessions).1.opens, 1);
        assert_eq!(load_all(&sessions).1.opens, 0);
    }
    fs::remove_file(&intact).unwrap();
    assert!(!load_all(&sessions).0.iter().any(|e| e.path == intact));
    fs::write(root.join("records/unrelated.json"), "{bad").unwrap();
    assert_eq!(load_all(&sessions).1.opens, 0);
}

#[test]
fn resolution_reloads_live_rename_and_clear_winners_and_preserves_later_replacements() {
    for name in [Some("Live Ω"), None] {
        let (_dir, sessions, root) = fixture();
        fs::create_dir_all(root.join("records")).unwrap();
        let path = sessions.join("race.jsonl");
        fs::write(&path, "{\"type\":\"session_info\",\"name\":\"Stale\"}\n").unwrap();
        let target = record_path(&root, &path).unwrap();
        let live = Record {
            schema_version: 1,
            path: path.to_str().unwrap().into(),
            session_id: None,
            name: name.map(str::to_owned),
            fallback: "Live fallback".into(),
            cwd: None,
        };
        let wrote = std::cell::Cell::new(false);
        let resolved = resolve_record(
            &root,
            &path,
            &|| {
                if !wrote.replace(true) {
                    publish(
                        &root.join("records"),
                        &target,
                        &serde_json::to_vec(&live).unwrap(),
                        false,
                    )
                    .unwrap();
                }
                false
            },
            &mut ReadAccounting::default(),
        )
        .unwrap();
        assert_eq!(resolved.name, live.name);
        assert_eq!(resolved.fallback, "Live fallback");
        fs::remove_file(&target).unwrap();
        resolve_record(&root, &path, &|| false, &mut ReadAccounting::default()).unwrap();
        publish(
            &root.join("records"),
            &target,
            &serde_json::to_vec(&live).unwrap(),
            false,
        )
        .unwrap();
        assert_eq!(
            load_all(&sessions).0[0].meta.label,
            name.unwrap_or("Live fallback")
        );
    }
}

#[test]
fn failed_persistence_does_not_claim_durable_repair() {
    let (_dir, sessions, root) = fixture();
    fs::create_dir_all(root.join("records")).unwrap();
    let path = sessions.join("a.jsonl");
    fs::write(&path, "{}\n").unwrap();
    let removed = std::cell::Cell::new(false);
    let mut reads = ReadAccounting::default();
    assert!(resolve_record(
        &root,
        &path,
        &|| {
            if !removed.replace(true) {
                fs::remove_dir(root.join("records")).unwrap();
            }
            false
        },
        &mut reads
    )
    .is_err());
    assert_eq!(reads.opens, 1);
    assert!(!record_path(&root, &path).unwrap().exists());
    assert_eq!(load_all(&sessions).1.opens, 1);
    assert_eq!(load_all(&sessions).1.opens, 0);
}

#[test]
fn changed_or_disappearing_transcripts_and_final_cancellation_never_publish() {
    let (_dir, sessions, root) = fixture();
    fs::create_dir_all(root.join("records")).unwrap();
    let path = sessions.join("a.jsonl");
    for disappear in [false, true] {
        fs::write(&path, "{}\n").unwrap();
        let changed = std::cell::Cell::new(false);
        assert!(resolve_record(
            &root,
            &path,
            &|| {
                if !changed.replace(true) {
                    if disappear {
                        fs::remove_file(&path).unwrap();
                    } else {
                        fs::write(&path, "{}\n{}\n").unwrap();
                    }
                }
                false
            },
            &mut ReadAccounting::default()
        )
        .is_err());
        assert!(!record_path(&root, &path).unwrap().exists());
    }
    fs::write(&path, "").unwrap();
    let checks = std::cell::Cell::new(0);
    assert!(resolve_record(
        &root,
        &path,
        &|| {
            checks.set(checks.get() + 1);
            checks.get() == 2
        },
        &mut ReadAccounting::default()
    )
    .is_err());
    assert!(!record_path(&root, &path).unwrap().exists());
}

#[cfg(unix)]
#[test]
fn linked_histories_and_records_are_not_absent_record_repair() {
    use std::os::unix::fs::symlink;
    let (dir, sessions, root) = fixture();
    let path = sessions.join("a.jsonl");
    fs::write(&path, "{}").unwrap();
    load_all(&sessions);
    let target = record_path(&root, &path).unwrap();
    fs::remove_file(&target).unwrap();
    symlink(&path, &target).unwrap();
    let mut reads = ReadAccounting::default();
    assert!(load(&sessions, &|| false, &mut reads).is_err());
    assert_eq!(reads.opens, 0);
    fs::remove_file(&target).unwrap();
    fs::remove_file(&path).unwrap();
    let outside = dir.path().join("outside");
    fs::write(&outside, "{}").unwrap();
    symlink(&outside, &path).unwrap();
    assert!(load(&sessions, &|| false, &mut reads).is_err());
    assert_eq!(reads.opens, 0);
}

#[test]
fn repair_streams_late_names_and_preserves_originals_and_restart_progress() {
    let (_dir, sessions, root) = fixture();
    let path = sessions.join("late.jsonl");
    let raw = format!(
        "malformed\n{}\n{}\n{}\n{}\n{{partial",
        serde_json::json!({"type":"session","id":"header Ω","version":3,"cwd":"/authored/workspace"}),
        serde_json::json!({"type":"message","message":{"role":"user","content":"Human fallback"}}),
        serde_json::json!({"type":"message","message":{"role":"assistant","content":"x".repeat(4 * 1024 * 1024)}}),
        serde_json::json!({"type":"session_info","name":"Late literal Ω []"})
    );
    fs::write(&path, &raw).unwrap();
    let (entries, reads) = load_all(&sessions);
    assert_eq!(entries[0].meta.label, "Late literal Ω []");
    assert_eq!(entries[0].meta.session_id.as_deref(), Some("header Ω"));
    assert_eq!((reads.opens, reads.bytes), (1, raw.len() as u64));
    assert_eq!(fs::read(&path).unwrap(), raw.as_bytes());
    let record = read_record(&record_path(&root, &path).unwrap()).unwrap();
    assert_eq!(record.fallback, "Human fallback");
    assert_eq!(record.cwd.as_deref(), Some("/authored/workspace"));
    assert!(!root.join("legacy-import-complete.json").exists());
    assert_eq!(load_all(&sessions).1.opens, 0);
    for marker in ["{\"schemaVersion\":1}\n", "{malformed"] {
        fs::write(root.join("legacy-import-complete.json"), marker).unwrap();
        fs::remove_file(record_path(&root, &path).unwrap()).unwrap();
        assert_eq!(load_all(&sessions).1.opens, 1);
        assert_eq!(load_all(&sessions).1.opens, 0);
        assert_eq!(
            fs::read_to_string(root.join("legacy-import-complete.json")).unwrap(),
            marker
        );
    }
}
#[test]
fn repair_imports_idless_v1_messages_without_rewriting_history() {
    let (_dir, sessions, root) = fixture();
    let path = sessions.join("old.jsonl");
    let transcript = concat!(
        "{\"type\":\"session\",\"version\":1,\"id\":\"old-header\",\"cwd\":\"/fixture\"}\n",
        "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"Original user label\"}}\n",
        "{\"type\":\"session_info\",\"name\":\"Superseded name\"}\n",
        "{\"type\":\"session_info\",\"name\":\"\"}\n",
    );
    fs::write(&path, transcript).unwrap();

    let (entries, reads) = load_all(&sessions);
    assert_eq!(entries[0].meta.label, "Original user label");
    assert_eq!(entries[0].meta.session_id.as_deref(), Some("old-header"));
    assert_eq!(reads.opens, 1);
    let stored = read_record(&record_path(&root, &path).unwrap()).unwrap();
    assert_eq!(stored.name, None);
    assert_eq!(stored.cwd.as_deref(), Some("/fixture"));
    assert_eq!(fs::read_to_string(path).unwrap(), transcript);
    assert_eq!(load_all(&sessions).1.opens, 0);
}

#[test]
fn repair_retains_completed_records_when_other_input_is_unsupported() {
    let (_dir, sessions, root) = fixture();
    let completed = sessions.join("completed.jsonl");
    fs::write(
        &completed,
        "{\"type\":\"session_info\",\"name\":\"Saved\"}\n",
    )
    .unwrap();
    load_all(&sessions);
    let future = sessions.join("future.jsonl");
    fs::write(&future, "{\"type\":\"session\",\"version\":999}\n").unwrap();
    assert!(load(&sessions, &|| false, &mut ReadAccounting::default())
        .unwrap_err()
        .contains("Unsupported"));
    assert!(!root.join("legacy-import-complete.json").exists());
    assert_eq!(
        read_record(&record_path(&root, &completed).unwrap())
            .unwrap()
            .name
            .as_deref(),
        Some("Saved")
    );
    fs::write(&future, "{\"type\":\"session\",\"version\":3}\n").unwrap();
    assert_eq!(load_all(&sessions).1.opens, 1);
}
#[test]
fn importer_live_publication_race_is_create_only_and_duplicate_ids_stay_distinct() {
    let (_dir, sessions, root) = fixture();
    let path = sessions.join("same-id-a.jsonl");
    let other = sessions.join("same-id-b.jsonl");
    for path in [&path, &other] {
        fs::write(path, "{\"type\":\"session\",\"id\":\"same\"}\n{\"type\":\"session_info\",\"name\":\"Old\"}\n").unwrap();
    }
    let target = record_path(&root, &path).unwrap();
    fs::create_dir_all(root.join("records")).unwrap();
    let wrote = std::cell::Cell::new(false);
    let imported = import_record(
        &path,
        &|| {
            if !wrote.replace(true) {
                let live = Record {
                    schema_version: 1,
                    path: path.to_str().unwrap().into(),
                    session_id: Some("same".into()),
                    name: Some("Live Ω".into()),
                    fallback: "fallback".into(),
                    cwd: None,
                };
                publish(
                    &root.join("records"),
                    &target,
                    &serde_json::to_vec(&live).unwrap(),
                    false,
                )
                .unwrap();
            }
            false
        },
        &mut ReadAccounting::default(),
    )
    .unwrap();
    publish(
        &root.join("records"),
        &target,
        &serde_json::to_vec(&imported).unwrap(),
        true,
    )
    .unwrap();
    let (entries, _) = load_all(&sessions);
    assert_eq!(entries.len(), 2);
    assert_eq!(
        entries
            .iter()
            .find(|entry| entry.path == path)
            .unwrap()
            .meta
            .label,
        "Live Ω"
    );
    assert!(!publish(&root.join("records"), &target, b"stale", true).unwrap());
    assert_eq!(
        read_record(&target).unwrap().name.as_deref(),
        Some("Live Ω")
    );
}
#[test]
fn malformed_name_records_do_not_erase_the_last_valid_legacy_name() {
    let (_dir, sessions, _) = fixture();
    fs::write(sessions.join("name.jsonl"), "{\"type\":\"session_info\",\"name\":\"Keep valid name\"}\n{\"type\":\"session_info\",\"name\":42}\n{\"type\":\"session_info\"}\n").unwrap();
    let (entries, _) = load_all(&sessions);
    assert_eq!(entries[0].meta.label, "Keep valid name");
}

#[test]
fn clear_names_fall_back_without_reviving_old_names_and_empty_histories_remain_visible() {
    let (_dir, sessions, root) = fixture();
    let path = sessions.join("clear.jsonl");
    fs::write(&path, "{\"type\":\"session_info\",\"name\":\"Old\"}\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"Fallback Ω\"}}\n{\"type\":\"session_info\",\"name\":\"\"}\n").unwrap();
    fs::write(sessions.join("empty.jsonl"), "{partial").unwrap();
    let (entries, _) = load_all(&sessions);
    assert_eq!(
        entries
            .iter()
            .find(|entry| entry.path == path)
            .unwrap()
            .meta
            .label,
        "Fallback Ω"
    );
    assert!(entries.iter().any(|entry| entry.meta.label == "empty"));
    let record = read_record(&record_path(&root, &path).unwrap()).unwrap();
    assert!(record.name.is_none());
}
#[test]
fn invalid_existing_records_and_failed_publication_remain_truthful_errors() {
    let (_dir, sessions, root) = fixture();
    let path = sessions.join("a.jsonl");
    fs::write(&path, "{}").unwrap();
    load_all(&sessions);
    let target = record_path(&root, &path).unwrap();
    let original = fs::read(&target).unwrap();
    fs::write(&target, "{partial").unwrap();
    let mut reads = ReadAccounting::default();
    assert!(load(&sessions, &|| false, &mut reads)
        .unwrap_err()
        .contains("invalid"));
    assert_eq!((reads.opens, reads.bytes), (0, 0));
    fs::write(&target, original).unwrap();
    fs::write(
        &target,
        vec![b' '; usize::try_from(MAX_RECORD_BYTES).unwrap() + 1],
    )
    .unwrap();
    assert!(load(&sessions, &|| false, &mut reads)
        .unwrap_err()
        .contains("too large"));
    assert_eq!(reads.opens, 0);
    let blocked = root.join("blocked");
    fs::create_dir(&blocked).unwrap();
    assert!(publish(&root, &blocked, b"{}", false).is_err());
    assert!(blocked.is_dir());
}
#[test]
fn image_context_import_uses_human_fallback_and_external_records_do_not_expand_scope() {
    let (_dir, sessions, root) = fixture();
    let image = pivan_domain::pi_history::attachments::PiRpcTempImageAttachment {
        id: "image".into(),
        name: None,
        temp_path: "/authored/image.png".into(),
        mime_type: "image/png".into(),
        byte_size: 1,
    };
    let text = pivan_domain::pi_history::attachments::prompt_with_image_sources(
        "Human image prompt Ω",
        &[image],
    )
    .unwrap();
    let path = sessions.join("image.jsonl");
    fs::write(
        &path,
        format!(
            "{}\n",
            serde_json::json!({"type":"message","message":{"role":"user","content":text}})
        ),
    )
    .unwrap();
    let (entries, _) = load_all(&sessions);
    assert_eq!(entries[0].meta.label, "Human image prompt Ω");
    let external = Record {
        schema_version: 1,
        path: "/outside-discovery/never-stat.jsonl".into(),
        session_id: None,
        name: None,
        fallback: "external".into(),
        cwd: None,
    };
    let target = record_path(&root, Path::new(&external.path)).unwrap();
    publish(
        &root.join("records"),
        &target,
        &serde_json::to_vec(&external).unwrap(),
        false,
    )
    .unwrap();
    let (entries, reads) = load_all(&sessions);
    assert_eq!(entries.len(), 1);
    assert_eq!((reads.opens, reads.bytes), (0, 0));
}

#[cfg(unix)]
#[test]
fn linked_catalog_directories_and_records_refuse_without_content_repair() {
    use std::os::unix::fs::symlink;
    let (dir, sessions, root) = fixture();
    let outside = dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    symlink(&outside, &root).unwrap();
    assert!(load(&sessions, &|| false, &mut ReadAccounting::default())
        .unwrap_err()
        .contains("link"));
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
}

#[test]
fn cancelled_repair_does_not_publish_partial_metadata_or_completion() {
    let (_dir, sessions, root) = fixture();
    fs::write(sessions.join("large.jsonl"), format!("{}\n", serde_json::json!({"type":"message","message":{"role":"assistant","content":"x".repeat(2 * 1024 * 1024)}}))).unwrap();
    let checks = std::cell::Cell::new(0);
    let mut reads = ReadAccounting::default();
    assert!(load(
        &sessions,
        &|| {
            checks.set(checks.get() + 1);
            checks.get() > 10
        },
        &mut reads
    )
    .is_err());
    assert_eq!(reads.opens, 1);
    assert!(reads.bytes < 2 * 1024 * 1024);
    assert!(!root.join("legacy-import-complete.json").exists());
    assert_eq!(fs::read_dir(root.join("records")).unwrap().count(), 0);
    assert_eq!(load_all(&sessions).1.opens, 1);
}
