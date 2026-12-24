use super::accounting::MAX_MEMBERSHIPS;
use super::*;

#[test]
fn a_full_shared_identity_limit_keeps_the_previous_sizes() {
    full_shared_limit(false, "shared-identities-full");
}

#[test]
fn a_full_shared_membership_limit_keeps_the_previous_sizes() {
    full_shared_limit(true, "shared-memberships-full");
}

fn fill_shared_samples(session: &mut RootSession, now: i64, memberships: bool) -> (usize, usize) {
    let keys: Vec<_> = session
        .records
        .iter()
        .filter(|(_, r)| !r.desc.container && r.sample.is_some())
        .map(|(key, _)| key.clone())
        .collect();
    let width = if memberships {
        MAX_IDENTITIES - 1
    } else {
        MAX_IDENTITIES
    };
    let count = if memberships {
        MAX_MEMBERSHIPS
    } else {
        MAX_IDENTITIES
    };
    let prototype = session.records[&keys[0]].sample.as_ref().unwrap().identity;
    for (index, key) in keys[..count.div_ceil(width)].iter().enumerate() {
        let record = &session.records[key];
        let mut sample = record.sample.clone().unwrap();
        sample.shared = (index * width..((index + 1) * width).min(count))
            .map(|i| Membership {
                node: Node {
                    inode: (i % width) as u64 + 1,
                    device: u64::MAX,
                    directory: false,
                    regular: true,
                    links: 3,
                    blocks: Some(4096),
                    ..prototype
                },
                category: record.desc.category,
                uncertain: false,
            })
            .collect();
        session.commit(key, sample, now, Instant::now()).unwrap();
    }
    (width, count)
}

fn full_shared_limit(memberships: bool, cause: &str) {
    let fixture = Fixture::new();
    let now = 1_000_000;
    let mut session = RootSession::default();
    fixture.finish(&mut session, now, 4096);
    let (width, count) = fill_shared_samples(&mut session, now, memberships);
    let previous = fixture.cycle(&mut session, now, 0);
    assert!(
        previous.rows[ScanCategory::MainRepos]
            .allocated_bytes
            .unwrap()
            > 0
    );

    let path = fixture.repos.join("extra");
    fs::create_dir_all(path.join(".git")).unwrap();
    fs::write(path.join("data"), [1; 8192]).unwrap();
    fs::hard_link(path.join("data"), path.join("alias")).unwrap();
    let desc = Descriptor {
        identity: Node::file(&pin(&path).unwrap()).unwrap(),
        category: ScanCategory::MainRepos,
        container: false,
        path,
    };
    let key = desc.key();
    session.admit(desc).unwrap();
    let mut cursor = session.start(&key, now).unwrap();
    let binding = ScanBinding::new(
        &fixture.workspace,
        1,
        Some(&fixture.repos),
        Some(&fixture.trees),
    );
    let cancelled = AtomicBool::new(false);
    for _ in 0..16 {
        let result =
            cursor
                .walker
                .cycle_with_budget(binding, &cancelled, 1, Duration::from_secs(2));
        assert_eq!(result.outcome, "incomplete");
        if !cursor.walker.shared.is_empty() {
            break;
        }
    }
    assert_eq!(cursor.walker.shared.len(), 1);
    session.cursors.push(cursor);
    let partial = fixture.cycle(&mut session, now, 0);
    let finished = fixture.cycle(&mut session, now, 4096);
    let warning = finished.refresh.as_ref().unwrap();
    assert_eq!(partial.outcome, "incomplete");
    let waiting = partial.refresh.unwrap();
    assert_eq!((waiting.pending, waiting.warned), (1, 0));
    for capacity in [&waiting.capacity, &warning.capacity] {
        assert_eq!(
            (capacity.shared_files.used, capacity.shared_files.limit),
            (width, MAX_IDENTITIES)
        );
        assert_eq!(
            (capacity.shared_entries.used, capacity.shared_entries.limit),
            (count, MAX_MEMBERSHIPS)
        );
        assert_eq!(capacity.folders.used, session.records.len());
        assert_eq!(
            capacity.directories.used,
            session
                .records
                .values()
                .filter_map(|r| r.sample.as_ref())
                .map(|s| s.directories.len())
                .sum::<usize>()
        );
    }
    assert_eq!(finished.outcome, "incomplete");
    assert_eq!(warning.warned, 1);
    assert_eq!(warning.warning_cause, Some(cause));
    for category in [ScanCategory::MainRepos, ScanCategory::Worktrees] {
        assert_eq!(
            partial.rows[category].allocated_bytes,
            previous.rows[category].allocated_bytes
        );
        assert_eq!(
            finished.rows[category].allocated_bytes,
            previous.rows[category].allocated_bytes
        );
    }
    assert!(session.records[&key].sample.is_none());
}
