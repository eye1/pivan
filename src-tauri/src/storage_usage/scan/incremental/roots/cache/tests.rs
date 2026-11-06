use super::*;

#[test]
fn legacy_namespace_survives_failed_format_replacement_and_scope_eviction() {
    for version in [1, 2] {
        legacy_namespace(version);
    }
}
fn legacy_namespace(version: u8) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let workspace = root.join("workspace");
    std::fs::create_dir(&workspace).unwrap();
    let path = root.join("cache");
    let mut cache = Cache::open(&path, &workspace, None, None).unwrap();
    let mut legacy_scope = cache.scope.clone();
    legacy_scope.version = version;
    let legacy = Sha256::digest(serde_json::to_vec(&legacy_scope).unwrap())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let payload =
        serde_json::to_vec(&serde_json::json!({"scope": legacy_scope, "records": {}})).unwrap();
    let mut bytes = format!("PIVST{version:03}").into_bytes();
    bytes.extend_from_slice(&1u64.to_le_bytes());
    bytes.extend_from_slice(&digest(1, &payload));
    bytes.extend_from_slice(&payload);
    let old = path.join(format!("{legacy}.0.cache"));
    std::fs::write(&old, &bytes).unwrap();
    // Two unrelated warm scopes force the actual eviction path on replacement.
    for i in 0..2 {
        std::fs::write(path.join(format!("{:064x}.0.cache", i + 1)), &bytes).unwrap();
    }
    assert!(cache.load().unwrap().is_empty());
    assert_eq!(cache.state, "cold");
    cache.fault.point = Some("rename");
    cache.changed();
    assert_eq!(
        cache.checkpoint(&BTreeMap::new(), &AtomicBool::new(false), Instant::now()),
        Err("cache-rename")
    );
    assert_eq!(std::fs::read(&old).unwrap(), bytes);
    cache.fault.point = None;
    cache
        .checkpoint(
            &BTreeMap::new(),
            &AtomicBool::new(false),
            Instant::now() + Duration::from_secs(3601),
        )
        .unwrap();
    assert_eq!(cache.state, "persisted");
    assert!(cache.load().unwrap().is_empty());
    assert_eq!(cache.state, "loaded");
    assert_eq!(std::fs::read(&old).unwrap(), bytes);
    assert!(std::fs::read_dir(path).unwrap().count() <= MAX_FILES + 1); // includes writer lease
}
