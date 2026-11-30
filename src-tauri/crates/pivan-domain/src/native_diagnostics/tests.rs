use super::*;

fn row(pid: u32, ppid: u32, command: &str) -> Row {
    Row {
        pid,
        ppid,
        elapsed_seconds: None,
        stat: "S".into(),
        command: command.into(),
    }
}

#[test]
fn pi_membership_is_current_app_tree_only_with_dedup_and_bounded_work() {
    let rows = vec![
        row(10, 1, "Pivan"),
        row(11, 1, "Other Pivan"),
        row(
            20,
            10,
            "node /Applications/Pivan.app/@earendil-works/pi-coding-agent/cli.js --mode rpc",
        ),
        row(21, 20, "bash"),
        row(22, 21, "rg defunct"),
        row(23, 22, "pi"),
        row(24, 10, "pi"),
        row(25, 24, "python"),
        row(30, 11, "pi"),
        row(31, 30, "tool"),
        row(40, 10, "sleep 1"),
        row(41, 40, "pi"),
        row(50, 1, "pi"),
        row(51, 1, "detached tool"),
        Row {
            stat: "Z".into(),
            ..row(60, 10, "pi")
        },
        Row {
            stat: "Z".into(),
            ..row(61, 20, "zombie tool")
        },
    ];
    assert_eq!(
        pi_tree(&rows, 10).unwrap(),
        [(20, 10), (21, 20), (22, 21), (23, 22), (24, 10), (25, 24)]
    );
    assert_eq!(pi_tree(&[row(10, 1, "Pivan")], 10).unwrap(), []);
    let mut duplicate = rows.clone();
    duplicate.push(rows[2].clone());
    assert_eq!(
        pi_tree(&duplicate, 10),
        Err(PiMemoryUnavailable::ProcessTable)
    );
    assert_eq!(
        pi_tree(&[row(10, 10, "Pivan")], 10),
        Err(PiMemoryUnavailable::ProcessTable)
    );
    assert_eq!(
        pi_tree(&[row(20, 10, "pi")], 10),
        Err(PiMemoryUnavailable::AppIdentity)
    );
    // Disconnected cycles cannot acquire app ancestry or stall traversal.
    let mut cycle = rows.clone();
    cycle.extend([row(70, 71, "pi"), row(71, 70, "tool")]);
    assert_eq!(pi_tree(&cycle, 10).unwrap().len(), 6);
    let over_budget = std::iter::once(row(10, 1, "Pivan"))
        .chain((100..100 + PI_TREE_MAX_PROCESSES as u32 + 1).map(|pid| row(pid, 10, "pi")))
        .collect::<Vec<_>>();
    assert_eq!(
        pi_tree(&over_budget, 10),
        Err(PiMemoryUnavailable::ProcessLimit)
    );
    assert_eq!(
        pi_tree(&vec![row(10, 1, "Pivan"); PI_TREE_MAX_ROWS + 1], 10),
        Err(PiMemoryUnavailable::ProcessLimit)
    );
}

#[test]
fn pi_identity_requires_executable_or_node_script_not_arbitrary_arguments() {
    for command in [
        "echo pi",
        "bash -c pi",
        "python /path/pi",
        "node helper.js /@earendil-works/pi-coding-agent/cli.js",
        "node /path/helper.js /@earendil-works/pi-coding-agent/cli.js",
        "node /path/helper /pi",
        "node /path/helper /@earendil-works/pi-coding-agent/cli.js",
        "node --eval /@earendil-works/pi-coding-agent/cli.js",
        "ps -p pi",
    ] {
        assert!(!looks_like_pi_command(&row(20, 10, command)), "{command}");
    }
    assert!(looks_like_pi_command(&row(20,10,"/opt/bin/node /Library/Application Support/pivan/@earendil-works/pi-coding-agent/dist/cli.js --mode rpc")));
    assert!(looks_like_pi_command(&row(
        20,
        10,
        "node /opt/bin/pi --mode rpc"
    )));
}

fn observed(start: u64, footprint_kb: u64) -> Result<Usage, String> {
    Ok(Usage {
        start,
        footprint_kb,
    })
}

#[test]
fn pi_sum_skips_arrivals_exits_reuse_denial_and_changed_parent_edges() {
    let shared = [
        row(10, 1, "Pivan"),
        row(20, 10, "pi"),
        row(21, 20, "stable tool"),
        row(22, 20, "reused pid"),
        row(23, 20, "denied"),
        row(24, 20, "unknown birth"),
    ];
    let mut first_cut = shared.to_vec();
    first_cut.extend([row(25, 20, "pi"), row(26, 25, "reparented tool")]);
    let mut second_cut = shared.to_vec();
    second_cut.extend([row(26, 20, "reparented tool"), row(27, 20, "new tool")]);
    let comparison = PiTreeComparison::between(
        &pi_tree(&first_cut, 10).unwrap(),
        &pi_tree(&second_cut, 10).unwrap(),
    );
    assert_eq!(
        comparison.stable_pids().collect::<Vec<_>>(),
        [20, 21, 22, 23, 24]
    );
    let first = BTreeMap::from([
        (10, observed(1, 999)),
        (20, observed(2, 100)),
        (21, observed(3, 200)),
        (22, observed(4, 500)),
        (23, observed(5, 600)),
        (24, observed(0, 700)),
    ]);
    let mut last = first.clone();
    last.insert(21, observed(3, 250)); // keep the first footprint
    last.insert(22, observed(9, 500));
    last.insert(23, Err("permission denied".into()));
    assert_eq!(
        comparison.footprint(10, &first, &last).unwrap(),
        PiFootprint {
            total_kb: 300,
            process_count: 2,
            skipped_count: 7
        },
    );
}

#[test]
fn pi_sum_distinguishes_all_skipped_from_verified_empty() {
    let measured = BTreeMap::from([(10, observed(1, 999))]);
    for (members, skipped_count) in [(&[][..], 0), (&[(20, 10)][..], 1)] {
        let comparison = PiTreeComparison::between(members, members);
        assert_eq!(
            comparison.footprint(10, &measured, &measured).unwrap(),
            PiFootprint {
                total_kb: 0,
                process_count: 0,
                skipped_count
            },
        );
    }
}

#[test]
fn pi_sum_rejects_app_birth_loss_or_change_and_overflow_without_partial_values() {
    let members = [(20, 10), (21, 20)];
    let comparison = PiTreeComparison::between(&members, &members);
    let before = BTreeMap::from([
        (10, observed(1, 999)),
        (20, observed(2, 100)),
        (21, observed(3, 200)),
    ]);
    for app_after in [
        None,
        Some(Err("denied".into())),
        Some(observed(0, 999)),
        Some(observed(9, 999)),
    ] {
        let mut after = before.clone();
        after.remove(&10);
        after.extend(app_after.map(|app| (10, app)));
        assert_eq!(
            comparison.footprint(10, &before, &after),
            Err(PiMemoryUnavailable::AppIdentity)
        );
    }
    let mut overflow = before;
    overflow.insert(20, observed(2, u64::MAX));
    assert_eq!(
        comparison.footprint(10, &overflow, &overflow),
        Err(PiMemoryUnavailable::Overflow)
    );
}

#[test]
fn classification_identifies_pi_and_defunct_rows() {
    let rows = [
        (
            1,
            10,
            "S",
            "node /bundle/pi-coding-agent/dist/bundle/cli.js",
        ),
        (2, 99, "S", "pi"),
        (3, 10, "Z", "pi"),
        (4, 10, "S", "sleep 30"),
        (5, 10, "S", "(pi) defunct"),
        (6, 10, "S", "'/path/pi' --mode rpc"),
        (7, 10, "S", "node /@earendil-works/pi-coding-agent/cli.js"),
    ]
    .map(|(pid, ppid, stat, command)| Row {
        pid,
        ppid,
        stat: stat.into(),
        command: command.into(),
        elapsed_seconds: None,
    });
    assert_eq!(
        rows.iter()
            .filter(|row| looks_like_pi_command(row) && !looks_defunct(row))
            .map(|row| row.pid)
            .collect::<Vec<_>>(),
        [1, 2, 6, 7]
    );
}

#[test]
fn stable_measurements_preserve_first_values_and_reject_unavailable_or_reused_identity() {
    let cohort = [Process {
        pid: 10,
        kind: Kind::App,
        service: "pid/10".into(),
    }];
    let before = [(
        10,
        Ok(Usage {
            start: 1,
            footprint_kb: 100,
        }),
    )]
    .into();
    let mut after = [(
        10,
        Ok(Usage {
            start: 1,
            footprint_kb: 200,
        }),
    )]
    .into();
    assert_eq!(
        stable_values(&cohort, &cohort, &before, &after).unwrap()[&10].footprint_kb,
        100
    );
    after.insert(10, Err("probe denied".into()));
    assert_eq!(
        stable_values(&cohort, &cohort, &before, &after).unwrap_err(),
        "incomplete footprint or changed identity for PID 10"
    );
    after.insert(
        10,
        Ok(Usage {
            start: 2,
            footprint_kb: 200,
        }),
    );
    assert!(stable_values(&cohort, &cohort, &before, &after).is_err());
    assert!(stable_values(&cohort, &[], &before, &before).is_err());
    let duplicate = [cohort[0].clone(), cohort[0].clone()];
    assert_eq!(
        stable_values(&duplicate, &duplicate, &before, &before).unwrap_err(),
        "duplicate process measurement"
    );
}
