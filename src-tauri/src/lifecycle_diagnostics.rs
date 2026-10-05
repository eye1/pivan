//! Best-effort bounded native/WebKit facts, never provider content or worker authority.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const MAX_BYTES: u64 = 256 * 1024;
static WRITE: Mutex<()> = Mutex::new(());
static BOOT: OnceLock<String> = OnceLock::new();
static ROOT: OnceLock<PathBuf> = OnceLock::new();

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Event {
    NativeStartup,
    DocumentLoadStarted,
    DocumentLoadFinished,
    WindowFocused,
    WindowUnfocused,
    WindowDestroyed,
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    WebcontentTerminated,
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    WebcontentReloadFailed,
}

fn entry(event: Event, boot: &str) -> serde_json::Value {
    serde_json::json!({
        "schema": "pivan.lifecycle.v1",
        "at": chrono::Utc::now().to_rfc3339(),
        "boot": boot,
        "appPid": std::process::id(),
        "event": event,
    })
}

pub(crate) fn record(event: Event) {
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
    let Ok(_guard) = WRITE.lock() else {
        return;
    };
    // No logging error may change app/worker behavior or leak paths in an error log.
    let _ = append(root, &entry(event, boot).to_string());
}

fn append(root: &Path, line: &str) -> std::io::Result<()> {
    if line.len() as u64 + 1 > MAX_BYTES {
        return Err(std::io::Error::other("Lifecycle record exceeds bound"));
    }
    fs::create_dir_all(root)?;
    let metadata = fs::symlink_metadata(root)?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(std::io::Error::other(
            "Refusing redirected lifecycle directory",
        ));
    }
    let path = root.join("lifecycle.jsonl");
    match fs::symlink_metadata(&path) {
        Ok(meta) => {
            if !meta.is_file() || meta.nlink() != 1 {
                return Err(std::io::Error::other("Refusing redirected lifecycle log"));
            }
            if meta.len() + line.len() as u64 + 1 > MAX_BYTES {
                fs::rename(&path, root.join("lifecycle.previous.jsonl"))?;
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
        Err(error) => return Err(error),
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
    let builder = builder.on_page_load(|webview, payload| {
        if webview.label() == "main" {
            record(match payload.event() {
                tauri::webview::PageLoadEvent::Started => Event::DocumentLoadStarted,
                tauri::webview::PageLoadEvent::Finished => Event::DocumentLoadFinished,
            });
        }
    });
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let builder = builder.on_web_content_process_terminate(|webview| {
        if webview.label() == "main" {
            record(Event::WebcontentTerminated);
        }
        // Preserve Tauri's default crash fallback, never kill/restart Pi here.
        if webview.reload().is_err() && webview.label() == "main" {
            record(Event::WebcontentReloadFailed);
        }
    });
    builder.on_window_event(|window, event| {
        if window.label() == "main" {
            match event {
                tauri::WindowEvent::Focused(true) => record(Event::WindowFocused),
                tauri::WindowEvent::Focused(false) => record(Event::WindowUnfocused),
                tauri::WindowEvent::Destroyed => record(Event::WindowDestroyed),
                _ => (),
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn fixed_record_shape_contains_only_lifecycle_facts() {
        let value = entry(Event::DocumentLoadFinished, "123-456");
        let mut keys: Vec<_> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort();
        assert_eq!(keys, ["appPid", "at", "boot", "event", "schema"]);
        assert_eq!(value["event"], "document_load_finished");
        assert_eq!(value["boot"], "123-456");
        assert_eq!(value["schema"], "pivan.lifecycle.v1");
        assert!(chrono::DateTime::parse_from_rfc3339(value["at"].as_str().unwrap()).is_ok());
    }

    #[test]
    fn journal_rotates_to_only_two_bounded_private_generations() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("lifecycle.jsonl");
        let line = "x".repeat(MAX_BYTES as usize - 1);
        append(tmp.path(), &line).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().len(), MAX_BYTES);
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        append(tmp.path(), &line).unwrap();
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
        assert!(append(tmp.path(), &"x".repeat(MAX_BYTES as usize)).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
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
    fn main_window_uses_supported_background_mitigation() {
        let config: tauri::utils::config::Config =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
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
}
