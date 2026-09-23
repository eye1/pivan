use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Maximum log file size before rotation (10 MB).
const MAX_LOG_SIZE: u64 = 10 * 1024 * 1024;

/// Maximum number of log files to retain before deleting the oldest.
const MAX_LOG_FILES: usize = 10;

/// Serialise concurrent appends to the log file so `writeln!` calls never interleave.
static WRITE_LOCK: Mutex<()> = Mutex::new(());

/// Prune old log files at app startup — runs once, not on every append.
pub(crate) fn init_state_log(workspace_root: &str) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Ok(());
    }
    let log_dir = state_log_dir(workspace_root);
    prune_old_logs(&log_dir);
    Ok(())
}

/// Append a JSONL line to the state/perf log.
///
/// In release builds this is normally a silent no-op, but the frontend may pass
/// `force: true` for explicit operator-enabled diagnostics. In dev builds it
/// writes to `<workspace_root>/.pivan-state-log/<YYYY-MM-DD>.jsonl`.
/// Rotates the file when it exceeds 10 MB.
///
/// Writes are serialised via `WRITE_LOCK` — concurrent dispatches never interleave
/// their `writeln!` calls, preventing blank lines from partial overwrites.
#[tauri::command]
pub(crate) async fn append_state_log_line(
    workspace_root: String,
    line: String,
    force: Option<bool>,
) -> Result<(), String> {
    if !cfg!(debug_assertions) && force != Some(true) {
        return Ok(());
    }

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let log_dir = state_log_dir(&workspace_root);
    let log_path = log_dir.join(format!("{}.jsonl", today));

    // Create directory if missing.
    fs::create_dir_all(&log_dir).map_err(|e| format!("Failed to create log dir: {}", e))?;

    // Rotate if file exceeds MAX_LOG_SIZE.
    if let Ok(meta) = fs::metadata(&log_path) {
        if meta.len() > MAX_LOG_SIZE {
            rotate_log_file(&log_dir, &today).map_err(|e| format!("Log rotation failed: {}", e))?;
        }
    }

    // Serialise writes: concurrent async invocations must not interleave.
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|e| format!("Log lock error: {}", e))?;

    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|e| format!("Failed to open log file: {}", e))?;

    writeln!(file, "{}", line).map_err(|e| format!("Failed to write log line: {}", e))?;
    file.flush()
        .map_err(|e| format!("Failed to flush log: {}", e))?;

    Ok(())
}

/// Rotate the current log file: rename `<date>.jsonl` to `<date>.<N>.jsonl`
/// where N is the next available number.
fn state_log_dir(workspace_root: &str) -> PathBuf {
    std::env::var_os("PIVAN_STATE_LOG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(workspace_root).join(".pivan-state-log"))
}

fn rotate_log_file(log_dir: &Path, today: &str) -> Result<(), String> {
    let current = log_dir.join(format!("{}.jsonl", today));
    if !current.exists() {
        return Ok(());
    }

    let mut n = 1;
    loop {
        let rotated = log_dir.join(format!("{}.{}.jsonl", today, n));
        if !rotated.exists() {
            fs::rename(&current, &rotated).map_err(|e| format!("Failed to rotate log: {}", e))?;
            break;
        }
        n += 1;
        if n > 999 {
            let ts = chrono::Local::now().format("%H%M%S").to_string();
            let rotated = log_dir.join(format!("{}.{}.jsonl", today, ts));
            fs::rename(&current, &rotated).map_err(|e| format!("Failed to rotate log: {}", e))?;
            break;
        }
    }
    Ok(())
}

/// Delete oldest log files when count exceeds MAX_LOG_FILES.
fn prune_old_logs(log_dir: &Path) {
    if let Ok(entries) = fs::read_dir(log_dir) {
        let mut files: Vec<_> = entries
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "jsonl"))
            .collect();
        if files.len() <= MAX_LOG_FILES {
            return;
        }
        files.sort_by_key(|e| {
            e.metadata()
                .and_then(|m| m.modified())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH)
        });
        for f in files.iter().take(files.len() - MAX_LOG_FILES) {
            let _ = fs::remove_file(f.path());
        }
    }
}

#[cfg(test)]
mod tests {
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
        fs::write(&current, vec![b'x'; (MAX_LOG_SIZE as usize) + 1]).unwrap();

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

        init_state_log(&dir.path().display().to_string()).unwrap();

        let count = fs::read_dir(&log_dir)
            .unwrap()
            .flatten()
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "jsonl"))
            .count();
        assert_eq!(count, MAX_LOG_FILES);
    }
}
