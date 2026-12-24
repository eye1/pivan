use super::*;
use std::time::Instant;

fn scope() -> Scope {
    Scope {
        version: 2,
        semantics: 1,
        scratch: "physical-v1".into(),
        admission_policy: "fixture".into(),
        workspace: "/fixture".into(),
        workspace_identity: (1, 2, None),
        repositories: None,
        worktrees: None,
    }
}
fn record() -> Record {
    let node = Node {
        device: u64::MAX,
        inode: u64::MAX - 1,
        blocks: Some(4096),
        directory: true,
        regular: false,
        links: 1,
        stamp: [i64::MIN, i64::MAX, 1, 2, 3],
        birth: Some([i64::MIN, 999999999]),
    };
    Record {
        content_revision: 0,
        desc: Descriptor {
            path: "/fixture/scratch.noindex/root".into(),
            category: ScanCategory::OtherScratch,
            container: false,
            identity: node,
        },
        sample: Some(Sample {
            shallow: Some([17; 32]),
            identity: node,
            start: 1,
            end: 2,
            sequence: 3,
            clock_changed: true,
            non_shared_sample_bytes: [1, 2, 3, 4, 5, 6].into(),
            shared: vec![Membership {
                node: Node {
                    directory: false,
                    regular: true,
                    ..node
                },
                category: ScanCategory::OtherScratch,
                uncertain: true,
            }],
            directories: vec![(1, 2)],
            churn: true,
        }),
        policy: Policy {
            life: Life::Closed("x".repeat(128)),
            final_episode: Some("y".repeat(128)),
            final_until: Some(1234),
            selected: 5,
            dirty: true,
        },
        error: Some(RootFailure::CacheInvalid),
        last_attempt: Some(3),
        retry_at: Some(4),
        admitted: true,
        failure_stage: Some("walk"),
        resource_limit: Some("directories"),
        sampled_mono: Some(Instant::now()),
        age_at_bind: 11,
        retry_mono: None,
        final_mono: None,
    }
}
#[test]
fn workspace_capacity_refusals_keep_their_reason_across_reload() {
    let scope = scope();
    let flag = AtomicBool::new(false);
    for reason in [
        "directory-identities-full",
        "shared-identities-full",
        "shared-memberships-full",
    ] {
        let mut record = record();
        record.error = Some(RootFailure::from_reason(reason));
        let key = record.desc.key();
        let bytes = encode(&scope, &BTreeMap::from([(key.clone(), record)]), &flag).unwrap();
        let decoded = decode(&scope, &bytes, &flag).unwrap();
        assert_eq!(decoded[&key].error.unwrap().reason(), reason);
    }
}

#[test]
fn exact_tags_lengths_eof_scope_and_cancellation_are_bounded() {
    let scope = scope();
    let r = record();
    let records = BTreeMap::from([(r.desc.key(), r)]);
    let flag = AtomicBool::new(false);
    let bytes = encode(&scope, &records, &flag).unwrap();
    let decoded = decode(&scope, &bytes, &flag).unwrap();
    assert_eq!(
        serde_json::to_value(&decoded).unwrap(),
        serde_json::to_value(&records).unwrap()
    );
    for end in 0..bytes.len() {
        assert!(
            decode(&scope, &bytes[..end], &flag).is_err(),
            "truncation {end}"
        );
    }
    let mut extra = bytes.clone();
    extra.push(0);
    assert!(decode(&scope, &extra, &flag).is_err());
    let mut other = scope.clone();
    other.version = 99;
    assert!(matches!(
        decode(&other, &bytes, &flag),
        Err("cache-incompatible")
    ));
    flag.store(true, Ordering::Release);
    assert!(matches!(encode(&scope, &records, &flag), Err("cancelled")));
    assert!(matches!(decode(&scope, &bytes, &flag), Err("cancelled")));
    flag.store(false, Ordering::Release);
    let scope_len = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
    let roots_at = 4 + scope_len;
    let mut bad = bytes.clone();
    bad[roots_at..roots_at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(decode(&scope, &bad, &flag).is_err());
    let path_at = roots_at + 4;
    let mut bad = bytes.clone();
    bad[path_at..path_at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(decode(&scope, &bad, &flag).is_err());
    let path_len = u32::from_le_bytes(bytes[path_at..path_at + 4].try_into().unwrap()) as usize;
    let mut bad = bytes.clone();
    bad[path_at + 4 + path_len + 1] = 2;
    assert!(decode(&scope, &bad, &flag).is_err());
    let mut d = Decoder {
        bytes: &[0; 16],
        cancelled: &flag,
    };
    assert!(d.vector::<Node>(MAX_IDENTITIES, 70, |d| d.node()).is_err());
}

#[test]
fn duplicate_roots_memberships_and_global_counts_are_rejected() {
    let scope = scope();
    let flag = AtomicBool::new(false);
    let mut r = record();
    let membership = r.sample.as_ref().unwrap().shared[0].clone();
    r.sample.as_mut().unwrap().shared.push(membership);
    let records = BTreeMap::from([(r.desc.key(), r)]);
    let bytes = encode(&scope, &records, &flag).unwrap();
    assert!(decode(&scope, &bytes, &flag).is_err());
    let r = record();
    let records = BTreeMap::from([(r.desc.key(), r)]);
    let mut bytes = encode(&scope, &records, &flag).unwrap();
    let at = 4 + u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
    let row = bytes[at + 4..].to_vec();
    bytes[at..at + 4].copy_from_slice(&2u32.to_le_bytes());
    bytes.extend_from_slice(&row);
    assert!(decode(&scope, &bytes, &flag).is_err());
    let mut budget = Budget::default();
    charge(&mut budget.memberships, MAX_MEMBERSHIPS, MAX_MEMBERSHIPS).unwrap();
    assert!(charge(&mut budget.memberships, 1, MAX_MEMBERSHIPS).is_err());
    charge(
        &mut budget.directories,
        MAX_DIRECTORY_IDS,
        MAX_DIRECTORY_IDS,
    )
    .unwrap();
    assert!(charge(&mut budget.directories, 1, MAX_DIRECTORY_IDS).is_err());
    let mut e = Encoder {
        bytes: Vec::new(),
        cancelled: &flag,
    };
    assert_eq!(e.put(&vec![0; MAX_PAYLOAD + 1]), Err("cache-payload-bound"));
    assert!(e.bytes.is_empty());
    e.put(&[1, 2, 3]).unwrap();
    flag.store(true, Ordering::Release);
    assert_eq!(e.put(&[4]), Err("cancelled"));
    assert_eq!(e.bytes, [1, 2, 3]);
    flag.store(false, Ordering::Release);
    let mut d = Decoder {
        bytes: &[0, 1],
        cancelled: &flag,
    };
    assert_eq!(d.byte().unwrap(), 0);
    flag.store(true, Ordering::Release);
    assert_eq!(d.byte(), Err("cancelled"));
}

#[test]
fn global_vector_budgets_refuse_before_the_next_allocation() {
    let scope = scope();
    let flag = AtomicBool::new(false);
    let mut r = record();
    r.sample.as_mut().unwrap().directories = (0..MAX_DIRECTORY_IDS / 2 + 1)
        .map(|i| (1, i as u64))
        .collect();
    let records = BTreeMap::from([(r.desc.key(), r)]);
    let mut bytes = encode(&scope, &records, &flag).unwrap();
    let at = 4 + u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
    let row = bytes[at + 4..].to_vec();
    bytes[at..at + 4].copy_from_slice(&2u32.to_le_bytes());
    bytes.extend_from_slice(&row);
    assert!(decode(&scope, &bytes, &flag).is_err());
}

#[test]
fn encoded_cache_bytes_match_the_recorded_fixture() {
    let scope = scope();
    let r = record();
    let records = BTreeMap::from([(r.desc.key(), r)]);
    let bytes = encode(&scope, &records, &AtomicBool::new(false)).unwrap();
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(hex, GOLDEN_HEX);
}
const GOLDEN_HEX: &str = concat!(
    "ac0000007b2276657273696f6e223a322c2273656d616e74696373223a312c2273637261746368223a22706879736963",
    "616c2d7631222c2261646d697373696f6e5f706f6c696379223a2266697874757265222c22776f726b7370616365223a",
    "222f66697874757265222c22776f726b73706163655f6964656e74697479223a5b312c322c6e756c6c5d2c227265706f",
    "7369746f72696573223a6e756c6c2c22776f726b7472656573223a6e756c6c7d010000001d0000002f66697874757265",
    "2f736372617463682e6e6f696e6465782f726f6f740500fffffffffffffffffeffffffffffffff010010000000000000",
    "010001000000000000000000000000000080ffffffffffffff7f01000000000000000200000000000000030000000000",
    "0000010000000000000080ffc99a3b0000000001fffffffffffffffffeffffffffffffff010010000000000000010001",
    "000000000000000000000000000080ffffffffffffff7f01000000000000000200000000000000030000000000000001",
    "0000000000000080ffc99a3b000000000111111111111111111111111111111111111111111111111111111111111111",
    "110100000000000000020000000000000003000000000000000101000000000000000200000000000000030000000000",
    "00000400000000000000050000000000000006000000000000000101000000fffffffffffffffffeffffffffffffff01",
    "0010000000000000000101000000000000000000000000000080ffffffffffffff7f0100000000000000020000000000",
    "00000300000000000000010000000000000080ffc99a3b00000000050101000000010000000000000002000000000000",
    "000280000000787878787878787878787878787878787878787878787878787878787878787878787878787878787878",
    "787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878",
    "787878787878787878787878787878787878787878787878787878787878787878787878787801800000007979797979",
    "797979797979797979797979797979797979797979797979797979797979797979797979797979797979797979797979",
    "797979797979797979797979797979797979797979797979797979797979797979797979797979797979797979797979",
    "79797979797979797979797979797979797979797979797979797901d2040000000000000500000000000000010b0103",
    "00000000000000010400000000000000",
);
