use super::*;
fn sample(inode: u64, category: u8, bytes: u64) -> Sample {
    let node = Node {
        device: 1,
        inode,
        blocks: Some(bytes),
        directory: false,
        regular: true,
        links: 2,
        stamp: [0; 5],
        birth: None,
    };
    Sample {
        shallow: None,
        identity: Node {
            directory: true,
            regular: false,
            ..node
        },
        start: 1,
        end: 2,
        sequence: 1,
        clock_changed: false,
        non_shared_sample_bytes: ByCategory::default(),
        shared: vec![Membership {
            node,
            category: ScanCategory::try_from(category).unwrap(),
            uncertain: false,
        }],
        directories: vec![],
        churn: false,
    }
}
#[test]
fn earliest_surviving_sample_and_ambiguous_identity_are_independent_of_owner_order() {
    let mut newer = sample(1, 0, 8192);
    newer.sequence = 20;
    let mut older = sample(1, 5, 4096);
    older.sequence = 10;
    for entries in [
        [("a", &newer), ("b", &older)],
        [("b", &older), ("a", &newer)],
    ] {
        let result = aggregate(entries.into_iter()).unwrap();
        assert_eq!(result.bytes[0], 4096);
        assert_eq!(result.bytes[5], 0);
        assert_eq!(result.uncertain, 1);
    }
    older.shared[0].uncertain = true;
    assert_eq!(
        aggregate([("b", &older)].into_iter()).unwrap().bytes,
        [0; 6]
    );
    older.shared[0].uncertain = false;
    older.shared[0].node.birth = Some([1, 2]);
    assert_eq!(
        aggregate([("a", &newer), ("b", &older)].into_iter())
            .unwrap()
            .bytes,
        [0; 6]
    );
    let mut decoder = serde_json::Deserializer::from_str("[1,2,3,4]");
    assert!(limited_vec::<_, u8, 3>(&mut decoder).is_err());
}
#[test]
fn independent_replacement_removal_transfer_and_overflow_are_transactional() {
    let a = sample(1, 0, 4096);
    let mut b = sample(1, 5, 8192);
    let both = aggregate([("a", &a), ("b", &b)].into_iter()).unwrap();
    assert_eq!(both.bytes, [4096, 0, 0, 0, 0, 0]);
    assert!(both.churn && both.uncertain > 0);
    let removed = aggregate([("b", &b)].into_iter()).unwrap();
    assert_eq!(removed.bytes[5], 8192);
    b.shared[0].node.regular = false;
    let uncertain = aggregate([("a", &a), ("b", &b)].into_iter()).unwrap();
    assert_eq!(uncertain.bytes, [0; 6]);
    b.non_shared_sample_bytes[0] = MAX_BYTES;
    b.shared[0].node.regular = true;
    assert!(aggregate([("a", &a), ("b", &b)].into_iter()).is_err());
    assert_eq!(a.shared[0].node.blocks, Some(4096));
}
