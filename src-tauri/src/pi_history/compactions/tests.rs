use super::*;
use std::io::Write;

#[test]
fn saved_compaction_count_is_read_only_and_refreshes_append_truncate_replace() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("saved.jsonl");
    let header = "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}\n";
    let compaction = "{\"type\":\"compaction\",\"id\":\"a\",\"summary\":\"short\",\"firstKeptEntryId\":\"m\",\"tokensBefore\":100}\n";
    fs::write(&path, header).unwrap();
    let mut cache = SavedSessionCounts::default();
    let p = path.to_str().unwrap();
    let counts = |compactions| {
        Some(SessionCounts {
            compactions,
            user_messages: Some(0),
        })
    };
    assert_eq!(cache.read(p, "saved"), counts(0));
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(compaction.as_bytes())
        .unwrap();
    let bytes = fs::read(&path).unwrap();
    assert_eq!(cache.read(p, "saved"), counts(1));
    assert_eq!(cache.read(p, "saved"), counts(1));
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert_eq!(cache.read(p, "foreign"), None);
    assert_eq!(cache.read(p, "saved"), counts(1));
    fs::write(&path, header).unwrap();
    assert_eq!(cache.read(p, "saved"), counts(0));
    let replacement = dir.path().join("replacement");
    fs::write(&replacement, format!("{header}{compaction}")).unwrap();
    fs::rename(replacement, &path).unwrap();
    assert_eq!(cache.read(p, "saved"), counts(1));
}

#[test]
fn saved_users_share_bounded_read_only_scan_and_refresh_exact_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("users.jsonl");
    let p = path.to_str().unwrap();
    let header = "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}\n";
    let user =
        "{\"type\":\"message\",\"id\":\"u\",\"message\":{\"role\":\"user\",\"content\":[]}}\n";
    let mut cache = SavedSessionCounts::default();
    fs::write(&path, header).unwrap();
    assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(0));
    fs::write(&path, format!("{header}{user}{user}")).unwrap();
    let original = fs::read(&path).unwrap();
    assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(1));
    assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(1));
    assert_eq!(fs::read(&path).unwrap(), original);
    let stamp = Stamp::of(fs::metadata(&path).unwrap()).unwrap();
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(user.replace("\"u\"", "\"v\"").as_bytes())
        .unwrap();
    assert_eq!(read_complete_count(&path, "saved", &stamp), None);
    assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(2));
    assert_eq!(cache.read(p, "foreign"), None);
    let replacement = dir.path().join("replacement");
    fs::write(&replacement, format!("{header}{user}")).unwrap();
    fs::rename(replacement, &path).unwrap();
    assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(1));
    fs::write(&path, header).unwrap();
    assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(0));
    // A malformed message does not change the established compaction contract.
    fs::write(
        &path,
        format!("{header}{{\"type\":\"message\",\"id\":\"bad\"}}\n"),
    )
    .unwrap();
    assert_eq!(
        cache.read(p, "saved"),
        Some(SessionCounts {
            compactions: 0,
            user_messages: None
        })
    );
}

#[test]
fn saved_compaction_count_never_certifies_partial_invalid_or_unreadable_totals() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("saved.jsonl");
    let mut cache = SavedSessionCounts::default();
    let p = path.to_str().unwrap();
    assert_eq!(cache.read(p, "saved"), None);
    for body in [
        "",
        "null\n",
        "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}",
        "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}\n{\n",
    ] {
        fs::write(&path, body).unwrap();
        assert_eq!(cache.read(p, "saved"), None);
        assert_eq!(fs::read_to_string(&path).unwrap(), body);
    }
    fs::write(&path, vec![b' '; MAX_LINE_BYTES as usize + 1]).unwrap();
    assert_eq!(cache.read(p, "saved"), None);
    let file = fs::File::create(&path).unwrap();
    file.set_len(MAX_FILE_BYTES + 1).unwrap();
    assert_eq!(cache.read(p, "saved"), None);
    assert_eq!(cache.read(dir.path().to_str().unwrap(), "saved"), None);
}
