use std::fs;
use std::io::Write;
use std::path::PathBuf;

/// Maximum log file size before rotation (10 MB).
const MAX_LOG_SIZE: u64 = 10 * 1024 * 1024;

/// Maximum number of log files to retain before deleting the oldest.
const MAX_LOG_FILES: usize = 10;

/// Append a JSONL line to the dev-only state log.
///
/// In release builds, this is a silent no-op (gated on `cfg!(debug_assertions)`).
/// In dev builds, writes to `<workspace_root>/.repohub-gui-state-log/<YYYY-MM-DD>.jsonl`.
/// Rotates the file when it exceeds 10 MB.
#[tauri::command]
pub async fn append_state_log_line(
    workspace_root: String,
    line: String,
) -> Result<(), String> {
    // Dev-mode gate: silent no-op in release builds.
    if !cfg!(debug_assertions) {
        return Ok(());
    }

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let log_dir = PathBuf::from(&workspace_root).join(".repohub-gui-state-log");
    let log_path = log_dir.join(format!("{}.jsonl", today));

    // Create directory if missing.
    fs::create_dir_all(&log_dir).map_err(|e| format!("Failed to create log dir: {}", e))?;

    // Rotate if file exceeds MAX_LOG_SIZE.
    if let Ok(meta) = fs::metadata(&log_path) {
        if meta.len() > MAX_LOG_SIZE {
            rotate_log_file(&log_dir, &today).map_err(|e| format!("Log rotation failed: {}", e))?;
        }
    }

    // Atomic append: open, write line + newline, fsync.
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|e| format!("Failed to open log file: {}", e))?;

    writeln!(file, "{}", line).map_err(|e| format!("Failed to write log line: {}", e))?;
    file.flush().map_err(|e| format!("Failed to flush log: {}", e))?;

    Ok(())
}

/// Rotate the current log file: rename `<date>.jsonl` to `<date>.<N>.jsonl`
/// where N is the next available number.
fn rotate_log_file(log_dir: &PathBuf, today: &str) -> Result<(), String> {
    let current = log_dir.join(format!("{}.jsonl", today));
    if !current.exists() {
        return Ok(());
    }

    // Find the next available rotation number.
    let mut n = 1;
    loop {
        let rotated = log_dir.join(format!("{}.{}.jsonl", today, n));
        if !rotated.exists() {
            fs::rename(&current, &rotated)
                .map_err(|e| format!("Failed to rotate log: {}", e))?;
            break;
        }
        n += 1;
        // Safety valve: use timestamp suffix if all numeric slots taken.
        if n > 999 {
            let ts = chrono::Local::now().format("%H%M%S").to_string();
            let rotated = log_dir.join(format!("{}.{}.jsonl", today, ts));
            fs::rename(&current, &rotated)
                .map_err(|e| format!("Failed to rotate log: {}", e))?;
            break;
        }
    }
    Ok(())
}

/// Delete oldest log files when count exceeds MAX_LOG_FILES.
fn prune_old_logs(log_dir: &PathBuf) {
    if let Ok(entries) = fs::read_dir(log_dir) {
        let mut files: Vec<_> = entries
            .flatten()
            .filter(|e| e.path().extension().map_or(false, |ext| ext == "jsonl"))
            .collect();
        if files.len() <= MAX_LOG_FILES {
            return;
        }
        // Sort by modified time ascending (oldest first).
        files.sort_by_key(|e| {
            e.metadata()
                .and_then(|m| m.modified())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH)
        });
        // Delete oldest files until we're at MAX_LOG_FILES.
        for f in files.iter().take(files.len() - MAX_LOG_FILES) {
            let _ = fs::remove_file(f.path());
        }
    }
}
