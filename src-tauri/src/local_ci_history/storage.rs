use chrono::{NaiveDate, Utc};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
const LOCAL_CI_HISTORY_DIR: &str = "local-ci-history";
const LOCAL_CI_HISTORY_RETENTION_DAYS: i64 = 30;
static HISTORY_WRITE_LOCK: Mutex<()> = Mutex::new(());
pub(crate) fn init_local_ci_history(workspace_root: &str) {
    let today = Utc::now().date_naive();
    let _ = prune_history(&history_dir(workspace_root), today);
}

pub(super) fn workspace_identity(workspace_root: &str) -> String {
    fs::canonicalize(workspace_root.trim())
        .unwrap_or_else(|_| PathBuf::from(workspace_root.trim()))
        .to_string_lossy()
        .to_string()
}

pub(super) fn history_dir(workspace_root: &str) -> PathBuf {
    PathBuf::from(workspace_root)
        .join(".pivan-state-log")
        .join(LOCAL_CI_HISTORY_DIR)
}

pub(super) fn append_history_line(
    workspace_root: &str,
    timestamp: &str,
    line: &str,
) -> Result<(), String> {
    let parsed_timestamp = chrono::DateTime::parse_from_rfc3339(timestamp)
        .map_err(|error| format!("Invalid Local CI history timestamp: {error}"))?;
    let event_date = parsed_timestamp.date_naive();
    let log_dir = history_dir(workspace_root);
    let _guard = HISTORY_WRITE_LOCK
        .lock()
        .map_err(|error| format!("Local CI history write lock failed: {error}"))?;

    fs::create_dir_all(&log_dir)
        .map_err(|error| format!("Failed to create Local CI history directory: {error}"))?;
    prune_history(&log_dir, Utc::now().date_naive())?;

    let log_path = log_dir.join(format!("{}.jsonl", event_date.format("%Y-%m-%d")));
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|error| format!("Failed to open Local CI history file: {error}"))?;
    let _file_lock = lock_history_file(&file)?;
    let mut record = String::with_capacity(line.len() + 1);
    record.push_str(line);
    record.push('\n');
    file.write_all(record.as_bytes())
        .and_then(|_| file.flush())
        .map_err(|error| format!("Failed to append Local CI history: {error}"))
}

#[cfg(unix)]
struct HistoryFileLock(i32);

#[cfg(unix)]
impl Drop for HistoryFileLock {
    fn drop(&mut self) {
        // Best-effort unlock; append failures are reported before the guard drops.
        unsafe {
            libc::flock(self.0, libc::LOCK_UN);
        }
    }
}

#[cfg(unix)]
fn lock_history_file(file: &fs::File) -> Result<HistoryFileLock, String> {
    use std::os::fd::AsRawFd;
    let fd = file.as_raw_fd();
    let result = unsafe { libc::flock(fd, libc::LOCK_EX) };
    if result == 0 {
        Ok(HistoryFileLock(fd))
    } else {
        Err(format!(
            "Failed to lock Local CI history file: {}",
            std::io::Error::last_os_error()
        ))
    }
}

#[cfg(not(unix))]
struct HistoryFileLock;

#[cfg(not(unix))]
fn lock_history_file(_file: &fs::File) -> Result<HistoryFileLock, String> {
    Ok(HistoryFileLock)
}

pub(super) fn prune_history(log_dir: &Path, today: NaiveDate) -> Result<(), String> {
    let entries = match fs::read_dir(log_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => {
            return Err(format!(
                "Failed to read Local CI history directory: {error}"
            ))
        }
    };
    let oldest_retained = today - chrono::Duration::days(LOCAL_CI_HISTORY_RETENTION_DAYS);
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || path.extension().and_then(|value| value.to_str()) != Some("jsonl") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|value| value.to_str()) else {
            continue;
        };
        let Ok(date) = NaiveDate::parse_from_str(stem, "%Y-%m-%d") else {
            continue;
        };
        if date < oldest_retained {
            fs::remove_file(&path).map_err(|error| {
                format!(
                    "Failed to prune Local CI history file {}: {error}",
                    path.display()
                )
            })?;
        }
    }
    Ok(())
}
