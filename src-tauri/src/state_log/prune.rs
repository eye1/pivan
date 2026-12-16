use super::MAX_LOG_FILES;
use std::{fs, path::Path};

pub(super) fn prune_old_logs(log_dir: &Path) {
    let Ok(entries) = fs::read_dir(log_dir) else {
        return;
    };
    let mut files: Vec<_> = entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|ext| ext == "jsonl"))
        .collect();
    let excess = files.len().saturating_sub(MAX_LOG_FILES);
    if excess == 0 {
        return;
    }
    use std::time::SystemTime;
    files.sort_by_key(|e| {
        e.metadata()
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH)
    });
    for file in files.iter().take(excess) {
        if fs::remove_file(file.path()).is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound) {
            eprintln!("[state-log] Could not remove expired log");
        }
    }
}
