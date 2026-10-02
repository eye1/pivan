//! Small always-on native lifecycle journal; no prompts, transcript text, URLs or paths.
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const MAX_BYTES: u64 = 256 * 1024;
static WRITE: Mutex<()> = Mutex::new(());
static BOOT: OnceLock<String> = OnceLock::new();
static ROOT: OnceLock<PathBuf> = OnceLock::new();

pub(crate) fn record(event: &'static str, session: Option<&str>, worker: Option<u32>) {
    let Some(root) = ROOT.get() else {
        return;
    };
    let boot = BOOT.get_or_init(|| {
        format!(
            "{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_millis()
        )
    });
    let value = serde_json::json!({
        "schema": "pivan.lifecycle.v1", "at": chrono::Utc::now().to_rfc3339(),
        "boot": boot, "appPid": std::process::id(), "event": event,
        "session": session.map(|id| format!("{:x}", Sha256::digest(id.as_bytes()))[..16].to_owned()),
        "workerPid": worker,
    });
    let Ok(_guard) = WRITE.lock() else {
        return;
    };
    // Diagnostics must not turn a logging failure into a worker/UI failure.
    let _ = append(root, &value.to_string());
}

fn append(root: &Path, line: &str) -> std::io::Result<()> {
    fs::create_dir_all(root)?;
    let path = root.join("lifecycle.jsonl");
    if fs::symlink_metadata(&path).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(std::io::Error::other("Refusing redirected lifecycle log"));
    }
    if fs::metadata(&path).is_ok_and(|meta| meta.len() + line.len() as u64 + 1 > MAX_BYTES) {
        fs::rename(&path, root.join("lifecycle.previous.jsonl"))?;
    }
    let mut file = OpenOptions::new()
        .append(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)?;
    writeln!(file, "{line}")
}

pub(crate) fn configure<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    support_root: PathBuf,
) -> tauri::Builder<R> {
    let _ = ROOT.set(support_root.join("diagnostics"));
    let builder = builder.on_page_load(|_webview, payload| {
        record(
            match payload.event() {
                tauri::webview::PageLoadEvent::Started => "document_load_started",
                tauri::webview::PageLoadEvent::Finished => "document_load_finished",
            },
            None,
            None,
        );
    });
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let builder = builder.on_web_content_process_terminate(|webview| {
        record("webcontent_terminated", None, None);
        // Preserve Tauri's existing crash fallback, not a new wake/reload policy.
        // Native ownership survives this lost document; never kill/restart Pi here.
        if webview.reload().is_err() {
            record("webcontent_reload_failed", None, None);
        }
    });
    builder.on_window_event(|window, event| {
        if window.label() == "main" {
            match event {
                tauri::WindowEvent::Focused(true) => record("window_focused", None, None),
                tauri::WindowEvent::Focused(false) => record("window_unfocused", None, None),
                tauri::WindowEvent::Destroyed => record("window_destroyed", None, None),
                _ => (),
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn journal_rotates_and_refuses_symlinks() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("lifecycle.jsonl");
        fs::write(&path, vec![b'x'; MAX_BYTES as usize]).unwrap();
        append(tmp.path(), r#"{"event":"test"}"#).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"event\":\"test\"}\n");
        assert_eq!(
            fs::metadata(tmp.path().join("lifecycle.previous.jsonl"))
                .unwrap()
                .len(),
            MAX_BYTES
        );
        fs::remove_file(&path).unwrap();
        let foreign = tmp.path().join("foreign");
        fs::write(&foreign, "preserve").unwrap();
        std::os::unix::fs::symlink(&foreign, &path).unwrap();
        assert!(append(tmp.path(), "test").is_err());
        assert_eq!(fs::read_to_string(foreign).unwrap(), "preserve");
    }
}
