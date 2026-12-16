use super::*;
use std::os::unix::fs::{symlink, PermissionsExt};

#[test]
fn ui_reload_snapshot_excludes_startup_other_windows_and_non_start_events() {
    let counter = UiDocumentCounter(AtomicU64::new(0));
    assert_eq!(counter.reload_count(), 0);
    for expected in [0, 1, 2] {
        assert_eq!(
            counter.observe("main", Event::DocumentLoadStarted),
            (expected > 0).then_some(expected)
        );
        assert_eq!(counter.reload_count(), expected);
        for event in [
            Event::DocumentLoadFinished,
            Event::WindowFocused,
            Event::SystemDidWake,
            Event::NativeHeartbeat,
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            Event::WebcontentTerminated,
        ] {
            counter.observe("main", event);
        }
        counter.observe("other", Event::DocumentLoadStarted);
        assert_eq!(counter.reload_count(), expected);
        assert_eq!(counter.reload_count(), expected);
    }
    assert_eq!(UiDocumentCounter(AtomicU64::new(0)).reload_count(), 0);
}

#[test]
fn ui_reload_accounting_needs_no_journal_and_survives_write_failure() {
    let counter = UiDocumentCounter(AtomicU64::new(0));
    counter.observe("main", Event::DocumentLoadStarted);
    let tmp = tempfile::tempdir().unwrap();
    let invalid_root = tmp.path().join("file-not-directory");
    fs::write(&invalid_root, "preserve").unwrap();
    for expected in [1, 2] {
        counter.observe("main", Event::DocumentLoadStarted);
        assert!(append(&invalid_root, "test").is_err());
        assert_eq!(counter.reload_count(), expected);
    }
}

#[test]
fn ui_reload_accounting_preserves_concurrent_starts() {
    let counter = UiDocumentCounter(AtomicU64::new(0));
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                for _ in 0..1000 {
                    counter.observe("main", Event::DocumentLoadStarted);
                }
            });
        }
    });
    assert_eq!(counter.reload_count(), 7999);
}

#[test]
fn ui_reload_count_saturates_at_javascript_safe_integer() {
    let counter = UiDocumentCounter(AtomicU64::new(MAX_UI_RELOADS));
    for _ in 0..3 {
        counter.observe("main", Event::DocumentLoadStarted);
        assert_eq!(counter.reload_count(), MAX_UI_RELOADS);
    }
}

#[test]
fn fixed_record_shape_contains_only_lifecycle_facts() {
    let value = entry(
        Event::DocumentLoadFinished,
        "123-456",
        &Counters {
            sequence: 3,
            document_generation: 1,
        },
        Duration::from_millis(25),
    );
    let mut keys: Vec<_> = value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort();
    assert_eq!(
        keys,
        [
            "appPid",
            "at",
            "boot",
            "build",
            "documentGeneration",
            "event",
            "nativeUptimeMs",
            "schema",
            "sequence"
        ]
    );
    let mut build_keys: Vec<_> = value["build"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    build_keys.sort();
    assert_eq!(
        build_keys,
        ["arch", "mode", "os", "osVersion", "revision", "version"]
    );
    assert_eq!(value["documentGeneration"], 1);
    assert_eq!(value["sequence"], 3);
    assert_eq!(value["nativeUptimeMs"], 25);
    assert_eq!(value["build"]["version"], env!("CARGO_PKG_VERSION"));
    assert!(value.to_string().len() < MAX_RECORD_BYTES);
    assert_eq!(value["event"], "document_load_finished");
    assert_eq!(value["boot"], "123-456");
    assert_eq!(value["schema"], "pivan.lifecycle.v2");
    assert!(chrono::DateTime::parse_from_rfc3339(value["at"].as_str().unwrap()).is_ok());
}

#[test]
fn journal_rotates_to_only_two_bounded_private_generations() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("lifecycle.jsonl");
    let line = "x".repeat(MAX_RECORD_BYTES - 1);
    for _ in 0..usize::try_from(MAX_BYTES).unwrap() / MAX_RECORD_BYTES {
        append(tmp.path(), &line).unwrap();
    }
    assert_eq!(fs::metadata(&path).unwrap().len(), MAX_BYTES);
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    for _ in 0..usize::try_from(MAX_BYTES).unwrap() / MAX_RECORD_BYTES {
        append(tmp.path(), &line).unwrap();
    }
    append(tmp.path(), r#"{"event":"native_startup"}"#).unwrap();
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 2);
    assert_eq!(
        fs::metadata(tmp.path().join("lifecycle.previous.jsonl"))
            .unwrap()
            .len(),
        MAX_BYTES
    );
    assert!(fs::read_to_string(&path).unwrap().starts_with("{\"event\""));
    let before = fs::read(&path).unwrap();
    assert!(append(tmp.path(), &"x".repeat(MAX_RECORD_BYTES)).is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
}

#[test]
fn new_boot_appends_without_erasing_prior_boot_or_legacy_evidence() {
    let tmp = tempfile::tempdir().unwrap();
    let legacy = r#"{"schema":"pivan.lifecycle.v1","boot":"old","event":"native_startup"}"#;
    append(tmp.path(), legacy).unwrap();
    let mut counters = Counters::default();
    counters.advance(Event::NativeStartup);
    let current = entry(Event::NativeStartup, "new", &counters, Duration::ZERO);
    append(tmp.path(), &current.to_string()).unwrap();
    let text = fs::read_to_string(tmp.path().join("lifecycle.jsonl")).unwrap();
    let records: Vec<serde_json::Value> = text
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0]["boot"], "old");
    assert_eq!(records[0]["schema"], "pivan.lifecycle.v1");
    assert_eq!(records[1], current);
    assert_eq!(records[1]["sequence"], 1);
    assert_eq!(records[1]["documentGeneration"], 0);
}

#[test]
fn redirected_and_unwritable_logs_refuse_without_changing_foreign_bytes() {
    let tmp = tempfile::tempdir().unwrap();
    let foreign = tmp.path().join("foreign");
    fs::write(&foreign, "preserve").unwrap();
    let root = tmp.path().join("diagnostics");
    fs::create_dir(&root).unwrap();
    let path = root.join("lifecycle.jsonl");
    symlink(&foreign, &path).unwrap();
    assert!(append(&root, "test").is_err());
    fs::remove_file(&path).unwrap();
    fs::hard_link(&foreign, &path).unwrap();
    assert!(append(&root, "test").is_err());
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(append(&root, "test").is_err());
    let alias = tmp.path().join("alias");
    symlink(&root, &alias).unwrap();
    assert!(append(&alias, "test").is_err());
    assert!(append(&foreign, "test").is_err());
    assert_eq!(fs::read_to_string(foreign).unwrap(), "preserve");
}

#[test]
fn document_generation_only_advances_on_load_and_sequence_orders_all_facts() {
    let mut counters = Counters::default();
    let events = [
        Event::NativeStartup,
        Event::DocumentLoadStarted,
        Event::DocumentLoadFinished,
        Event::SystemWillSleep,
        Event::SystemDidWake,
        Event::NativeHeartbeat,
        Event::WindowFocused,
        Event::DocumentLoadStarted,
    ];
    let generations = [0, 1, 1, 1, 1, 1, 1, 2];
    for (index, event) in events.into_iter().enumerate() {
        counters.advance(event);
        assert_eq!(counters.sequence, index as u64 + 1);
        assert_eq!(counters.document_generation, generations[index]);
    }
    let fresh = Counters::default();
    assert_eq!((fresh.sequence, fresh.document_generation), (0, 0));
}

#[test]
fn macos_notifications_have_a_closed_fact_only_vocabulary() {
    let expected = [
        Event::SystemWillSleep,
        Event::SystemDidWake,
        Event::DisplaysDidSleep,
        Event::DisplaysDidWake,
        Event::ApplicationDidBecomeActive,
        Event::ApplicationDidResignActive,
        Event::ApplicationDidHide,
        Event::ApplicationDidUnhide,
    ];
    for (code, event) in expected.into_iter().enumerate() {
        assert_eq!(macos_event(u32::try_from(code).unwrap()), Some(event));
    }
    assert_eq!(macos_event(8), None);
    assert_eq!(macos_event(u32::MAX), None);
    assert_eq!(HEARTBEAT_INTERVAL, Duration::from_secs(300));
}

#[test]
fn main_window_uses_supported_background_mitigation() {
    let config: tauri::utils::config::Config =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let main = config
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .unwrap();
    assert!(matches!(
        main.background_throttling,
        Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
    ));
}

#[test]
fn process_uptime_measures_wall_clock_elapsed_and_refuses_backwards_clock() {
    use std::time::UNIX_EPOCH;
    let started = UNIX_EPOCH + Duration::from_secs(1_000);
    assert_eq!(uptime_ms_between(started, started), Some(0));
    assert_eq!(
        uptime_ms_between(started, started + Duration::from_millis(312_999)),
        Some(312_999)
    );
    assert_eq!(
        uptime_ms_between(started, started - Duration::from_secs(1)),
        None
    );
}
