use super::*;
use std::sync::Arc;
fn fixture(root: &Path, name: &str) -> (recovery::Shared, String) {
    let path = root.join(format!("{name}.jsonl"));
    fs::write(
        &path,
        format!(
            "{}\n",
            serde_json::json!({"type":"session", "id":name,"cwd":root})
        ),
    )
    .unwrap();
    let mut owner = recovery::LiveRecovery::new(root.to_str().unwrap().into(), 1, None);
    owner.observe(serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}}), 200);
    (Arc::new(Mutex::new(owner)), path.to_str().unwrap().into())
}
fn totals(wait: f64) -> TimingTotals {
    TimingTotals {
        idle: 0.0,
        wait,
        stream: 30.0,
        tool: 40.0,
        split: None,
    }
}
fn input(read: &TimingRead, wait: f64) -> TimingWrite {
    TimingWrite {
        lease: read.lease.clone(),
        revision: read.revision,
        totals: totals(wait),
    }
}
#[test]
fn fine_split_round_trips_once_with_v1_legacy_and_rejects_corrupt_or_shrinking_split() {
    use pivan_domain::frontend_recovery::StreamSplit;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("timing");
    let (owner, path) = fixture(temp.path(), "split");
    let first = read(owner.clone(), &root, &path).unwrap();
    write(owner.clone(), &root, &path, input(&first, 20.0)).unwrap();
    let target = root.join(
        Identity::read(Path::new(&path), temp.path())
            .unwrap()
            .filename(),
    );
    let mut legacy: serde_json::Value =
        serde_json::from_slice(&fs::read(&target).unwrap()).unwrap();
    legacy["schemaVersion"] = 1.into();
    fs::write(&target, serde_json::to_vec(&legacy).unwrap()).unwrap();
    let restored = read(owner.clone(), &root, &path).unwrap();
    assert!(restored.totals.as_ref().unwrap().split.is_none());
    let mut update = input(&restored, 20.0);
    update.totals.split = Some(StreamSplit {
        thinking: 10.0,
        text: 10.0,
        arguments: 5.0,
    });
    write(owner.clone(), &root, &path, update).unwrap();
    let (restarted, _) = fixture(temp.path(), "split");
    let snapshot = read(restarted.clone(), &root, &path).unwrap();
    assert_eq!(snapshot.totals.unwrap().split.unwrap().thinking, 10.0);
    let current = read(restarted.clone(), &root, &path).unwrap();
    let bytes = fs::read(&target).unwrap();
    for thinking in [5.0, 40.0, f64::NAN] {
        let mut update = input(&current, 20.0);
        update.totals.split = Some(StreamSplit {
            thinking,
            text: 10.0,
            arguments: 5.0,
        });
        assert!(write(restarted.clone(), &root, &path, update).is_err());
        assert_eq!(fs::read(&target).unwrap(), bytes);
    }
}

#[test]
fn restart_identity_atomic_snapshot_and_revision_fencing() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("timing");
    let (owner, path) = fixture(temp.path(), "one");
    let original = fs::read(&path).unwrap();
    let first = read(owner.clone(), &root, &path).unwrap();
    assert!(first.totals.is_none());
    assert_eq!(
        write(owner.clone(), &root, &path, input(&first, 20.0)).unwrap(),
        1
    );
    assert!(write(owner.clone(), &root, &path, input(&first, 25.0)).is_err());
    let (restarted, _) = fixture(temp.path(), "one");
    let restored = read(restarted.clone(), &root, &path).unwrap();
    assert_eq!(restored.totals, Some(totals(20.0)));
    assert_eq!(
        write(restarted.clone(), &root, &path, input(&restored, 25.0)).unwrap(),
        2
    );
    let unchanged = read(restarted.clone(), &root, &path).unwrap();
    let target = root.join(
        Identity::read(Path::new(&path), temp.path())
            .unwrap()
            .filename(),
    );
    let modified = fs::metadata(&target).unwrap().modified().unwrap();
    for _ in 0..100 {
        assert_eq!(
            write(restarted.clone(), &root, &path, input(&unchanged, 25.0)).unwrap(),
            2
        );
    }
    assert_eq!(fs::metadata(&target).unwrap().modified().unwrap(), modified);
    let old = read(owner.clone(), &root, &path).unwrap();
    let new = read(owner.clone(), &root, &path).unwrap();
    assert!(write(owner.clone(), &root, &path, input(&old, 30.0)).is_err());
    assert!(write(owner.clone(), &root, &path, input(&new, 24.0)).is_err());
    assert_eq!(
        read(owner.clone(), &root, &path).unwrap().totals,
        Some(totals(25.0))
    );
    let (other, other_path) = fixture(temp.path(), "two");
    assert!(read(other, &root, &other_path).unwrap().totals.is_none());
    assert!(read(owner.clone(), &root, &other_path).is_err());
    assert_eq!(fs::read(&path).unwrap(), original);
    owner
        .lock()
        .unwrap()
        .command(&serde_json::json!({"type":"new_session"}));
    assert!(write(owner, &root, &path, input(&new, 50.0)).is_err());
}
#[test]
fn corrupt_unsupported_symlink_replaced_header_and_failed_write_preserve_bytes() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("timing");
    let (owner, path) = fixture(temp.path(), "one");
    let first = read(owner.clone(), &root, &path).unwrap();
    write(owner.clone(), &root, &path, input(&first, 20.0)).unwrap();
    let identity = Identity::read(Path::new(&path), temp.path()).unwrap();
    let target = root.join(identity.filename());
    let good = fs::read(&target).unwrap();
    for bytes in [
        b"broken".to_vec(),
        {
            let mut value: serde_json::Value = serde_json::from_slice(&good).unwrap();
            value["schemaVersion"] = 99.into();
            serde_json::to_vec(&value).unwrap()
        },
        vec![b'x'; usize::try_from(MAX_BYTES).unwrap() + 1],
    ] {
        fs::write(&target, &bytes).unwrap();
        assert!(read(owner.clone(), &root, &path).is_err());
        assert!(write(owner.clone(), &root, &path, input(&first, 30.0)).is_err());
        assert_eq!(fs::read(&target).unwrap(), bytes);
    }
    fs::write(&target, &good).unwrap();
    let current = read(owner.clone(), &root, &path).unwrap();
    assert!(write(owner.clone(), &root, &path, input(&current, f64::NAN)).is_err());
    assert_eq!(fs::read(&target).unwrap(), good);
    fs::remove_file(&target).unwrap();
    let outside = temp.path().join("outside");
    fs::write(&outside, &good).unwrap();
    std::os::unix::fs::symlink(&outside, &target).unwrap();
    assert!(read(owner.clone(), &root, &path).is_err());
    assert_eq!(fs::read(&outside).unwrap(), good);
    fs::write(
        &path,
        format!(
            "{}\n",
            serde_json::json!({"type":"session","id":"replacement","cwd":temp.path()})
        ),
    )
    .unwrap();
    assert!(write(owner, &root, &path, input(&current, 50.0)).is_err());
}
