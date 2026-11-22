use super::*;
#[cfg(target_os = "macos")]
#[test]
fn live_pi_tree_uses_native_footprint_without_provider_or_per_pid_commands() {
    use std::os::unix::process::CommandExt;
    struct OwnedTree(std::process::Child);
    impl Drop for OwnedTree {
        fn drop(&mut self) {
            // The test created this fresh process group; never signal by name.
            unsafe {
                libc::kill(-(self.0.id() as i32), libc::SIGTERM);
            }
            let _ = self.0.wait();
        }
    }
    let temp = tempfile::tempdir().unwrap();
    let dir = temp
        .path()
        .join("Application Support/@earendil-works/pi-coding-agent");
    std::fs::create_dir_all(&dir).unwrap();
    let script = dir.join("cli.js");
    let ready = temp.path().join("ready");
    std::fs::write(&script, "const cp = require('child_process'); const fs = require('fs'); const tool = cp.spawn('/bin/sleep', ['30']); tool.on('spawn', () => fs.writeFileSync(process.argv[3], String(tool.pid)));").unwrap();
    let child = Command::new("node")
        .arg(&script)
        .arg("--fixture")
        .arg(&ready)
        .process_group(0)
        .spawn()
        .unwrap();
    let child = OwnedTree(child);
    let deadline = Instant::now() + Duration::from_secs(3);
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
    assert_eq!(calls, 2 * members.len() + 1);
    assert_eq!(table_reads, 1);
    println!("Pi native smoke: rows={} members={} extra_rusage_calls={} extra_table_reads={} original_table_ms={} secondary_duration_ms={} total_kb={}", rows.len(), members.len(), calls, table_reads, table_ms, pi.duration_ms, pi.total_kb.unwrap());
}

#[test]
fn pi_collection_is_complete_bounded_fresh_and_independent_of_primary() {
    let app = Ok(Usage {
        start: 1,
        footprint_kb: 999,
    });
    let rows = parse_ps_rows("10 1 01:00 S Pivan\n20 10 00:30 S pi\n21 20 00:10 S tool\n");
    let mut calls = Vec::new();
    let pi = collect_pi_memory(
        &rows,
        10,
        &app,
        |pid| {
            calls.push(pid);
            Ok(Usage {
                start: pid as u64,
                footprint_kb: 100,
            })
        },
        || Ok(rows.clone()),
    );
    // App birth must match the initial proof, not its footprint value.
    assert_eq!(pi.status, "unavailable");
    assert_eq!(pi.total_kb, None);
    let pi = collect_pi_memory(
        &rows,
        10,
        &app,
        |pid| {
            Ok(Usage {
                start: if pid == 10 { 1 } else { pid as u64 },
                footprint_kb: 100,
            })
        },
        || Ok(rows.clone()),
    );
    assert_eq!(pi.status, "available");
    assert_eq!(pi.total_kb, Some(200));
    assert_eq!(pi.process_count, 2);
    assert_eq!(pi.app_identity.as_deref(), Some("10:1"));
    assert_eq!(calls, [20, 21, 10, 20, 21]);
    let failed = collect_pi_memory(
        &rows,
        10,
        &app,
        |_| Err("denied".into()),
        || Ok(rows.clone()),
    );
    assert_eq!(failed.total_kb, None);
    assert_eq!(failed.measured_at_ms, None);
    let empty = &rows[..1];
    let zero = collect_pi_memory(
        empty,
        10,
        &app,
        |_| {
            Ok(Usage {
                start: 1,
                footprint_kb: 999,
            })
        },
        || Ok(empty.to_vec()),
    );
    assert_eq!(zero.status, "available");
    assert_eq!(zero.total_kb, Some(0));
    let over = (100..229).map(|pid| Row {
        pid,
        ppid: 10,
        elapsed_seconds: None,
        stat: "S".into(),
        command: "pi".into(),
    });
    let over = std::iter::once(rows[0].clone())
        .chain(over)
        .collect::<Vec<_>>();
    let capped = collect_pi_memory(
        &over,
        10,
        &app,
        |_| panic!("budget must reject before any probe"),
        || panic!("budget must reject before second table"),
    );
    assert_eq!(capped.status, "unavailable");
    let mut calls = 0;
    let max = &over[..129];
    let at_cap = collect_pi_memory(
        max,
        10,
        &app,
        |pid| {
            calls += 1;
            Ok(Usage {
                start: if pid == 10 { 1 } else { pid as u64 },
                footprint_kb: 1,
            })
        },
        || Ok(max.to_vec()),
    );
    assert_eq!(at_cap.status, "available");
    assert_eq!(calls, 257);
    let churn = collect_pi_memory(
        &rows,
        10,
        &app,
        |pid| {
            Ok(Usage {
                start: pid as u64,
                footprint_kb: 1,
            })
        },
        || Ok(empty.to_vec()),
    );
    assert_eq!(churn.total_kb, None);
    let timeout = collect_pi_memory(
        &rows,
        10,
        &app,
        |pid| {
            Ok(Usage {
                start: pid as u64,
                footprint_kb: 1,
            })
        },
        || Err("timed out".into()),
    );
    assert_eq!(timeout.total_kb, None);
    assert!(checked_ps_rows("10 1 00:10 S Pivan\nbroken row").is_err());
    assert!(checked_ps_rows("10 1 00:10 S").is_err());
    // Additive observation does not affect native history, including failed secondary.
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
        measured_at_ms: Some(20_000),
        app_identity: Some("10:1".into()),
        duration_ms: 1,
    };
    assert_eq!(snapshot.footprint_total_kb, Some(300));
    assert_eq!(history_point(&snapshot).unwrap().value_kb, 300);
    snapshot.pi_memory = PiMemory::unavailable();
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
