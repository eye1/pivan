use super::*;

#[test]
fn slot_is_bounded_latest_wins_and_never_grants_publication_or_replays_on_resume() {
    let root = tempfile::tempdir().unwrap();
    let origins = root.path().join("origins");
    let sessions = root.path().join("sessions");
    let runtime = root.path().join("runtime");
    fs::create_dir(&runtime).unwrap();
    let mut channel = Channel::provision(
        &origins,
        &sessions,
        root.path(),
        "guided-create-task-test",
        None,
    )
    .unwrap()
    .unwrap();
    let workspace = root.path().canonicalize().unwrap();
    channel.enable_creator_name(&runtime);
    assert!(!channel.directory.join(CAPABILITY).exists());
    fs::write(
        runtime.join("task-created-protocol.json"),
        br#"{"schemaVersion":1,"creatorName":1}"#,
    )
    .unwrap();
    channel.enable_creator_name(&runtime);
    let path = channel.directory.join(RECORD);
    let origin = channel.context.origin.clone();
    let write = |origin: &str, slug: &str| {
        let data =
            serde_json::to_vec(&json!({"schemaVersion":1,"origin":origin,"slug":slug})).unwrap();
        crate::atomic_file::replace(&path, &data).unwrap();
    };
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    write(&origin, "first");
    assert_eq!(
        channel.snapshot(&workspace).creator_slug.as_deref(),
        Some("first")
    );
    write(&origin, "latest");
    let snapshot = channel.snapshot(&workspace);
    assert_eq!(snapshot.creator_slug.as_deref(), Some("latest"));
    assert!(snapshot.receipts.is_empty());
    assert!(snapshot.pending_publications.is_empty());
    assert_eq!(snapshot.acknowledged_sequence, 0);
    assert!(channel
        .snapshot(&workspace.join("foreign"))
        .creator_slug
        .is_none());
    write("origin-foreign", "latest");
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    write(&origin, "NOT_VALID");
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    fs::write(&path, vec![b'x'; usize::try_from(LIMIT).unwrap() + 1]).unwrap();
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    fs::write(
        &path,
        br#"{"schemaVersion":2,"origin":"foreign","slug":"latest","extra":true}"#,
    )
    .unwrap();
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    fs::remove_file(&path).unwrap();
    let elsewhere = root.path().join("foreign.json");
    fs::write(
        &elsewhere,
        serde_json::to_vec(&json!({"schemaVersion":1,"origin":origin,"slug":"latest"})).unwrap(),
    )
    .unwrap();
    std::os::unix::fs::symlink(elsewhere, &path).unwrap();
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    fs::remove_file(&path).unwrap();
    write(&origin, "valid-but-expired");
    channel.creator_name_lease.as_mut().unwrap().expires_at = 0;
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    channel.creator_name_lease.as_mut().unwrap().expires_at = now() + 60;
    let capability = channel.directory.join(CAPABILITY);
    fs::rename(&capability, channel.directory.join("old-capability")).unwrap();
    fs::write(&capability, b"{}").unwrap();
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    channel.invalidate().unwrap();
    assert!(channel.snapshot(&workspace).creator_slug.is_none());
    let session_path = channel.session_path.clone();
    drop(channel);
    let mut resumed = Channel::provision(
        &origins,
        &sessions,
        &workspace,
        "resume-test",
        session_path.to_str(),
    )
    .unwrap()
    .unwrap();
    assert!(resumed.snapshot(&workspace).creator_slug.is_none());
}
