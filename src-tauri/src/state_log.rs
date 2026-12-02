use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_LOG_SIZE: u64 = 10 * 1024 * 1024;

const MAX_LOG_FILES: usize = 10;

static WRITE_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn init_state_log(workspace_root: &str) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Ok(());
    }
    let log_dir = state_log_dir(workspace_root);
    prune_old_logs(&log_dir);
    Ok(())
}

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

    fs::create_dir_all(&log_dir).map_err(|e| format!("Failed to create log dir: {}", e))?;

    if let Ok(meta) = fs::metadata(&log_path) {
        if meta.len() > MAX_LOG_SIZE {
            rotate_log_file(&log_dir, &today).map_err(|e| format!("Log rotation failed: {}", e))?;
        }
    }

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
mod tests;
