use super::*;
use std::thread;
use std::time::Duration;
use tempfile::tempdir;

fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

#[test]
fn append_state_log_line_writes_jsonl_entry() {
    let dir = tempdir().unwrap();
    tauri::async_runtime::block_on(append_state_log_line(
        dir.path().display().to_string(),
        "{\"kind\":\"test\"}".to_string(),
        None,
    ))
    .unwrap();

    let log_path = dir
        .path()
        .join(".pivan-state-log")
        .join(format!("{}.jsonl", today()));
    let content = fs::read_to_string(log_path).unwrap();
    assert_eq!(content, "{\"kind\":\"test\"}\n");
}

#[test]
fn append_failure_preserves_unrelated_and_obstructing_files() {
    let _env = crate::test_support::env_guard();
    let dir = tempdir().unwrap();
    let obstruction = dir.path().join(".pivan-state-log");
    fs::write(&obstruction, "not a directory").unwrap();
    let protected = dir.path().join("keep.txt");
    fs::write(&protected, "protected").unwrap();
    let error = tauri::async_runtime::block_on(append_state_log_line(
        dir.path().display().to_string(),
        "entry".into(),
        Some(true),
    ))
    .unwrap_err();
    assert!(error.starts_with("Failed to create log dir:"));
    assert_eq!(fs::read_to_string(obstruction).unwrap(), "not a directory");
    assert_eq!(fs::read_to_string(protected).unwrap(), "protected");
}

#[test]
fn state_log_dir_uses_env_override_when_set() {
    let _env = crate::test_support::env_guard();
    let dir = tempdir().unwrap();
    let override_dir = dir.path().join("custom-state-log");
    std::env::set_var("PIVAN_STATE_LOG_DIR", &override_dir);

    assert_eq!(state_log_dir("/workspace"), override_dir);

    std::env::remove_var("PIVAN_STATE_LOG_DIR");
}

#[test]
fn append_state_log_line_rotates_when_current_file_is_oversized() {
    let dir = tempdir().unwrap();
    let log_dir = dir.path().join(".pivan-state-log");
    fs::create_dir_all(&log_dir).unwrap();
    let date = today();
    let current = log_dir.join(format!("{}.jsonl", date));
    fs::write(
        &current,
        vec![b'x'; usize::try_from(MAX_LOG_SIZE).unwrap() + 1],
    )
    .unwrap();

    tauri::async_runtime::block_on(append_state_log_line(
        dir.path().display().to_string(),
        "after-rotate".to_string(),
        None,
    ))
    .unwrap();

    assert!(log_dir.join(format!("{}.1.jsonl", date)).exists());
    assert_eq!(fs::read_to_string(current).unwrap(), "after-rotate\n");
}

#[test]
fn rotate_log_file_uses_next_available_suffix() {
    let dir = tempdir().unwrap();
    let date = today();
    let current = dir.path().join(format!("{}.jsonl", date));
    let first_rotated = dir.path().join(format!("{}.1.jsonl", date));
    fs::write(&current, "current").unwrap();
    fs::write(&first_rotated, "older").unwrap();

    rotate_log_file(dir.path(), &date).unwrap();

    assert!(!current.exists());
    assert_eq!(
        fs::read_to_string(dir.path().join(format!("{}.2.jsonl", date))).unwrap(),
        "current"
    );
    assert_eq!(fs::read_to_string(first_rotated).unwrap(), "older");
}

#[test]
fn rotate_log_file_is_noop_when_current_file_is_missing() {
    let dir = tempdir().unwrap();
    rotate_log_file(dir.path(), &today()).unwrap();
}

#[test]
fn prune_old_logs_keeps_latest_jsonl_files_only() {
    let dir = tempdir().unwrap();
    for index in 0..(MAX_LOG_FILES + 2) {
        fs::write(
            dir.path().join(format!("2026-05-{:02}.jsonl", index)),
            format!("{index}"),
        )
        .unwrap();
        thread::sleep(Duration::from_millis(5));
    }
    fs::write(dir.path().join("keep.txt"), "not-a-log").unwrap();

    prune_old_logs(dir.path());

    let mut remaining: Vec<_> = fs::read_dir(dir.path())
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .collect();
    remaining.sort();

    assert_eq!(
        remaining
            .iter()
            .filter(|name| name.ends_with(".jsonl"))
            .count(),
        MAX_LOG_FILES
    );
    assert!(remaining.contains(&"keep.txt".to_string()));
    assert!(!remaining.contains(&"2026-05-00.jsonl".to_string()));
    assert!(!remaining.contains(&"2026-05-01.jsonl".to_string()));
}

#[test]
fn init_state_log_prunes_existing_log_directory() {
    let dir = tempdir().unwrap();
    let log_dir = dir.path().join(".pivan-state-log");
    fs::create_dir_all(&log_dir).unwrap();
    for index in 0..(MAX_LOG_FILES + 1) {
        fs::write(
            log_dir.join(format!("2026-06-{:02}.jsonl", index)),
            format!("{index}"),
        )
        .unwrap();
        thread::sleep(Duration::from_millis(5));
    }

    init_state_log(&dir.path().display().to_string());

    let count = fs::read_dir(&log_dir)
        .unwrap()
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "jsonl"))
        .count();
    assert_eq!(count, MAX_LOG_FILES);
}
