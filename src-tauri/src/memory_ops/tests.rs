use super::*;
#[cfg(target_os = "macos")]
#[test]
fn live_pi_tree_uses_native_footprint_without_provider_or_per_pid_commands() {
    use std::os::unix::process::CommandExt;
    struct OwnedTree(std::process::Child);
    impl Drop for OwnedTree {
        fn drop(&mut self) {
            unsafe {
                libc::kill(-i32::try_from(self.0.id()).unwrap(), libc::SIGTERM);
            }
            let _reaped = self.0.wait();
        }
    }
    let temp = tempfile::tempdir().unwrap();
    let dir = temp
        .path()
        .join("Application Support/@earendil-works/pi-coding-agent");
    std::fs::create_dir_all(&dir).unwrap();
    let script = dir.join("cli.js");
    let ready = temp.path().join("ready");
    std::fs::write(&script, "const cp = require('child_process'); const fs = require('fs'); const tool = cp.spawn('/bin/sleep', ['30']); tool.on('spawn', () => { fs.writeFileSync(process.argv[3] + '.partial', String(tool.pid)); fs.renameSync(process.argv[3] + '.partial', process.argv[3]); });").unwrap();
    let child = Command::new("node")
        .arg(&script)
        .arg("--fixture")
        .arg(&ready)
        .process_group(0)
        .spawn()
        .unwrap();
    let child = OwnedTree(child);
    let deadline = Instant::now() + Duration::from_secs(30);
    while !ready.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(ready.exists(), "owned fixture failed to start");
    let tool_pid: u32 = std::fs::read_to_string(&ready).unwrap().parse().unwrap();
    let app_pid = std::process::id();
    let app = footprint::usage(app_pid);
    let table_started = Instant::now();
    let rows = read_process_rows().unwrap();
    let table_ms = table_started.elapsed().as_millis();
    let members = pi_tree(&rows, app_pid).unwrap();
    assert!(
        members.contains(&(child.0.id(), app_pid)),
        "root with spaced path must be recognized"
    );
    assert!(members.contains(&(tool_pid, child.0.id())));
    let mut calls = 0;
    let mut table_reads = 0;
    let pi = collect_pi_memory(
        &rows,
        app_pid,
        &app,
        |pid| {
            calls += 1;
            footprint::usage(pid)
        },
        || {
            table_reads += 1;
            read_process_rows()
        },
    );
    assert_eq!(pi.status, "available");
    assert!(pi.total_kb.unwrap() > 0);
    assert_eq!(pi.skipped_count, Some(0));
    assert_eq!(calls, 2 * members.len() + 1);
    assert_eq!(table_reads, 1);
    println!("Pi native smoke: rows={} members={} extra_rusage_calls={} extra_table_reads={} original_table_ms={} secondary_duration_ms={} total_kb={}", rows.len(), members.len(), calls, table_reads, table_ms, pi.duration_ms, pi.total_kb.unwrap());
}

const PI_ROWS: &str = "10 1 01:00 S Pivan\n20 10 00:30 S pi\n21 20 00:10 S tool\n";

fn pi_usage(pid: u32) -> Usage {
    Usage {
        start: u64::from(pid),
        footprint_kb: 100,
    }
}

fn assert_pi_unavailable(pi: PiMemory, reason: &str) {
    let wire = serde_json::to_value(pi).unwrap();
    assert_eq!(wire["status"], "unavailable");
    assert_eq!(wire["reason"], reason);
    assert!(wire["totalKb"].is_null());
    assert!(wire["measuredAtMs"].is_null());
    assert!(wire.get("skippedCount").is_none());
}

#[test]
fn pi_collection_measures_only_intersecting_edges_after_churn_and_stays_independent_of_primary() {
    let rows = checked_ps_rows(PI_ROWS).unwrap();
    let mut calls = Vec::new();
    let pi = collect_pi_memory(
        &rows,
        10,
        &Ok(pi_usage(10)),
        |pid| {
            calls.push(pid);
            Ok(pi_usage(pid))
        },
        || checked_ps_rows("10 1 01:00 S Pivan\n20 10 00:30 S pi\n22 20 00:01 S new tool"),
    );
    assert_eq!(calls, [20, 21, 10, 20]);
    let wire = serde_json::to_value(&pi).unwrap();
    assert_eq!(wire["status"], "available");
    assert_eq!(wire["totalKb"], 100);
    assert_eq!(wire["processCount"], 1);
    assert_eq!(wire["skippedCount"], 2);
    assert_eq!(wire["appIdentity"], "10:10");
    assert!(wire.get("reason").is_none());
    let mut snapshot = build_memory_snapshot(
        &[],
        10,
        Some("10:1".into()),
        &[],
        Sample::failed("primary unavailable".into()),
        Sample::failed("helper".into()),
        0,
    );
    snapshot.pi_memory = pi;
    assert_eq!(snapshot.pi_memory.status, "available");
    assert!(history_point(&snapshot).is_none());
}

#[test]
fn pi_collection_distinguishes_empty_from_all_skipped() {
    let rows = checked_ps_rows(PI_ROWS).unwrap();
    let empty = &rows[..1];
    for (before, skipped) in [(empty, 0), (rows.as_slice(), 2)] {
        let pi = collect_pi_memory(
            before,
            10,
            &Ok(pi_usage(10)),
            |pid| Ok(pi_usage(pid)),
            || Ok(empty.to_vec()),
        );
        assert_eq!(pi.status, "available");
        assert_eq!(pi.total_kb, Some(0));
        assert_eq!(pi.process_count, 0);
        assert_eq!(pi.skipped_count, Some(skipped));
    }
}

#[test]
fn pi_collection_enforces_row_and_member_caps_in_each_cut() {
    use pivan_domain::native_diagnostics::{PI_TREE_MAX_PROCESSES, PI_TREE_MAX_ROWS};

    let rows = checked_ps_rows(PI_ROWS).unwrap();
    let member_cut = |count| {
        let mut cut = vec![rows[0].clone()];
        cut.extend((100..).take(count).map(|pid| Row {
            pid,
            ppid: 10,
            command: "pi".into(),
            ..rows[0].clone()
        }));
        cut
    };
    let mut calls = 0;
    let max = member_cut(PI_TREE_MAX_PROCESSES);
    let at_cap = collect_pi_memory(
        &max,
        10,
        &Ok(pi_usage(10)),
        |pid| {
            calls += 1;
            Ok(pi_usage(pid))
        },
        || Ok(max.clone()),
    );
    assert_eq!(at_cap.status, "available");
    assert_eq!(calls, 2 * PI_TREE_MAX_PROCESSES + 1);
    for over in [
        member_cut(PI_TREE_MAX_PROCESSES + 1),
        vec![rows[0].clone(); PI_TREE_MAX_ROWS + 1],
    ] {
        let first = collect_pi_memory(
            &over,
            10,
            &Ok(pi_usage(10)),
            |_| panic!("first cut must reject before any probe"),
            || panic!("first cut must reject before the second cut"),
        );
        assert_pi_unavailable(first, "process-limit");
        let mut calls = Vec::new();
        let second = collect_pi_memory(
            &rows,
            10,
            &Ok(pi_usage(10)),
            |pid| {
                calls.push(pid);
                Ok(pi_usage(pid))
            },
            || Ok(over),
        );
        assert_eq!(
            calls,
            [20, 21],
            "no second-cut probes after an over-limit table"
        );
        assert_pi_unavailable(second, "process-limit");
    }
}

#[test]
fn pi_collection_returns_closed_reasons_without_partial_totals() {
    let rows = checked_ps_rows(PI_ROWS).unwrap();
    for second_cut in [
        Err("timed out".into()),
        Err("read failed".into()),
        checked_ps_rows("10 1 00:10 S Pivan\nbroken row"),
        checked_ps_rows("10 1 00:10 S"),
        Ok(vec![rows[0].clone(); 2]),
    ] {
        let pi = collect_pi_memory(
            &rows,
            10,
            &Ok(pi_usage(10)),
            |pid| Ok(pi_usage(pid)),
            || second_cut,
        );
        assert_pi_unavailable(pi, "process-table");
    }
    let no_app = &rows[1..];
    for (first, last) in [(no_app, rows.as_slice()), (rows.as_slice(), no_app)] {
        let pi = collect_pi_memory(
            first,
            10,
            &Ok(pi_usage(10)),
            |pid| Ok(pi_usage(pid)),
            || Ok(last.to_vec()),
        );
        assert_pi_unavailable(pi, "app-identity");
    }
    let changed = collect_pi_memory(
        &rows,
        10,
        &Ok(pi_usage(11)),
        |pid| Ok(pi_usage(pid)),
        || Ok(rows.clone()),
    );
    assert_pi_unavailable(changed, "app-identity");
    let overflow = collect_pi_memory(
        &rows,
        10,
        &Ok(pi_usage(10)),
        |pid| {
            Ok(Usage {
                footprint_kb: u64::MAX,
                ..pi_usage(pid)
            })
        },
        || Ok(rows.clone()),
    );
    assert_pi_unavailable(overflow, "overflow");
}

#[test]
fn history_only_accepts_complete_verified_primary_not_helper_failures() {
    let mut snapshot = build_memory_snapshot(
        &[],
        10,
        Some("10:1".into()),
        &[process(10, Kind::App), process(20, Kind::WebContent)],
        Sample {
            status: "available".into(),
            error: None,
            values: BTreeMap::from([
                (
                    10,
                    Usage {
                        start: 1,
                        footprint_kb: 100,
                    },
                ),
                (
                    20,
                    Usage {
                        start: 2,
                        footprint_kb: 200,
                    },
                ),
            ]),
            collected_at: Instant::now(),
            measured_at_ms: 10_000,
        },
        Sample::failed("optional helper".into()),
        0,
    );
    let point = history_point(&snapshot).unwrap();
    assert_eq!(
        (point.value_kb, point.backend_kb, point.frontend_kb),
        (300, 100, 200)
    );
    assert_eq!(point.collected_at_ms, 10_000);
    snapshot.pi_memory = PiMemory {
        scope: "pi-and-tools",
        status: "available",
        total_kb: Some(999_999),
        process_count: 2,
        skipped_count: Some(3),
        reason: None,
        measured_at_ms: Some(20_000),
        app_identity: Some("10:1".into()),
        duration_ms: 1,
    };
    assert_eq!(snapshot.footprint_total_kb, Some(300));
    assert_eq!(history_point(&snapshot).unwrap().value_kb, 300);
    snapshot.pi_memory = PiMemory::unavailable(Some(PiMemoryUnavailable::ProcessTable));
    assert_eq!(snapshot.footprint_total_kb, Some(300));
    assert_eq!(snapshot.app_footprint_kb, Some(100));
    assert_eq!(snapshot.web_content_footprint.total_kb, Some(200));
    assert_eq!(history_point(&snapshot).unwrap().value_kb, 300);
    snapshot.web_content_footprint.count = 0;
    assert!(history_point(&snapshot).is_none());
    snapshot.web_content_footprint.count = 1;
    snapshot.attribution_status = "unavailable".into();
    assert!(history_point(&snapshot).is_none());
}

fn process(pid: u32, kind: Kind) -> Process {
    Process {
        pid,
        kind,
        service: format!("service-{pid}"),
    }
}
fn measurements() -> Measurements {
    [
        (
            10,
            Ok(Usage {
                start: 1,
                footprint_kb: 100,
            }),
        ),
        (
            20,
            Ok(Usage {
                start: 2,
                footprint_kb: 200,
            }),
        ),
    ]
    .into()
}
#[test]
fn complete_primary_rejects_missing_duplicate_changed_or_reused_processes() {
    let cohort = vec![process(10, Kind::App), process(20, Kind::WebContent)];
    let before = measurements();
    assert!(stable_sample(&cohort, &cohort, &before, &before).available());
    let mut after = measurements();
    after.remove(&20);
    assert!(!stable_sample(&cohort, &cohort, &before, &after).available());
    after.insert(
        20,
        Ok(Usage {
            start: 99,
            footprint_kb: 300,
        }),
    );
    assert!(!stable_sample(&cohort, &cohort, &before, &after).available());
    assert!(!stable_sample(&cohort, &cohort[..1], &before, &before).available());
    let duplicate = vec![cohort[0].clone(), cohort[0].clone()];
    assert!(!stable_sample(&duplicate, &duplicate, &before, &before).available());
}
#[test]
fn cache_keeps_measurement_provenance_and_invalidates_birth_or_service_changes() {
    let cache = OnceLock::new();
    let cohort = vec![process(10, Kind::App), process(20, Kind::WebContent)];
    let before = measurements();
    let first = cached_sample(
        &cohort,
        stable_sample(&cohort, &cohort, &before, &before),
        &cache,
    );
    let repeat = cached_sample(
        &cohort,
        stable_sample(&cohort, &cohort, &before, &before),
        &cache,
    );
    assert_eq!(first.collected_at, repeat.collected_at);
    let mut changed = measurements();
    changed.get_mut(&20).unwrap().as_mut().unwrap().start = 7;
    let fresh = cached_sample(
        &cohort,
        stable_sample(&cohort, &cohort, &changed, &changed),
        &cache,
    );
    assert_eq!(fresh.values[&20].start, 7);
    let failed = cached_sample(&cohort, Sample::failed("permission denied".into()), &cache);
    assert!(!failed.available());
    assert!(cached_sample(
        &cohort,
        stable_sample(&cohort, &cohort, &before, &before),
        &cache
    )
    .available());
}
#[test]
fn helper_failure_preserves_primary_and_nested_snapshot_has_no_resident_fields() {
    let cohort = vec![
        process(10, Kind::App),
        process(20, Kind::WebContent),
        process(30, Kind::Gpu),
    ];
    let values = measurements();
    let primary = stable_sample(&cohort[..2], &cohort[..2], &values, &values);
    let rows = parse_ps_rows("10 1 01:00 S /Applications/Pivan\n20 1 00:30 S com.apple.WebKit.WebContent\n40 10 00:10 S node /bundle/pi-coding-agent/dist/bundle/cli.js\n41 10 00:01 Z (pi)\n42 10 00:01 S ps -p 40\n");
    let snapshot = build_memory_snapshot(
        &rows,
        10,
        Some("10:1".into()),
        &cohort,
        primary,
        Sample::failed("helper unavailable".into()),
        2,
    );
    assert_eq!(snapshot.primary_footprint_status, "available");
    assert_eq!(snapshot.footprint_total_kb, Some(300));
    assert_eq!(snapshot.web_kit_gpu_footprint.total_kb, None);
    assert_eq!(snapshot.direct_pi_children.count, 1);
    assert_eq!(snapshot.defunct_direct_pi_children, 1);
    assert_eq!(snapshot.other_direct_children.count, 1);
    let json = serde_json::to_string(&snapshot).unwrap().to_lowercase();
    assert!(!json.contains("rss"));
    assert!(!json.contains("resident"));
    assert!(!json.contains("/bundle/"));
}
