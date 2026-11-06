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
            path: "/fixture/tmp/root".into(),
            category: 5,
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
            non_shared_sample_bytes: [1, 2, 3, 4, 5, 6],
            shared: vec![Membership {
                node: Node {
                    directory: false,
                    regular: true,
                    ..node
                },
                category: 5,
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
    bad[path_at + 4 + path_len + 1] = 2; // strict container boolean
    assert!(decode(&scope, &bad, &flag).is_err());
    // A tiny byte stream cannot preallocate an otherwise admitted vector length.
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
    // Duplicate-key detection is later than decoding the second root. This must
    // hit the cumulative directory count before reserving its second vector.
    assert!(decode(&scope, &bytes, &flag).is_err());
}
