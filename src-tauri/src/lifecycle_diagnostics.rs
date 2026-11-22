//! Best-effort bounded native/WebKit facts, never provider content or worker authority.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, Once, OnceLock};
use std::time::{Duration, Instant};

const MAX_BYTES: u64 = 1024 * 1024;
const MAX_RECORD_BYTES: usize = 4096;
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(5 * 60);
static WRITE: Mutex<Counters> = Mutex::new(Counters {
    sequence: 0,
    document_generation: 0,
});
// Independent of journal configuration, locks and I/O; recreated with the native process.
static UI_DOCUMENTS: UiDocumentCounter = UiDocumentCounter(AtomicU64::new(0));
const MAX_UI_RELOADS: u64 = (1_u64 << 53) - 1;

struct UiDocumentCounter(AtomicU64);

impl UiDocumentCounter {
    fn observe(&self, label: &str, event: Event) -> Option<u64> {
        if label == "main" && event == Event::DocumentLoadStarted {
            // compare/exchange supports both older Rust and newer toolchains that
            // deprecate fetch_update; saturation must remain atomic under contention.
            let mut starts = self.0.load(Ordering::Relaxed);
            loop {
                let next = starts.saturating_add(1).min(MAX_UI_RELOADS + 1);
                match self.0.compare_exchange_weak(
                    starts,
                    next,
                    Ordering::Relaxed,
                    Ordering::Relaxed,
                ) {
                    Ok(_) => return (starts > 0 && next > starts).then_some(starts),
                    Err(current) => starts = current,
                }
            }
        }
        None
    }

    fn reload_count(&self) -> u64 {
        self.0.load(Ordering::Relaxed).saturating_sub(1)
    }
}

pub(crate) fn ui_reload_count() -> u64 {
    UI_DOCUMENTS.reload_count()
}

static START: Once = Once::new();
static CLOCK: OnceLock<Instant> = OnceLock::new();
static OS_VERSION: OnceLock<[i64; 3]> = OnceLock::new();
static BOOT: OnceLock<String> = OnceLock::new();
static ROOT: OnceLock<PathBuf> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Event {
    NativeStartup,
    NativeHeartbeatStarted,
    NativeHeartbeat,
    #[cfg(target_os = "macos")]
    MacosObserversStarted,
    #[cfg(any(target_os = "macos", test))]
    SystemWillSleep,
    #[cfg(any(target_os = "macos", test))]
    SystemDidWake,
    #[cfg(any(target_os = "macos", test))]
    DisplaysDidSleep,
    #[cfg(any(target_os = "macos", test))]
    DisplaysDidWake,
    #[cfg(any(target_os = "macos", test))]
    ApplicationDidBecomeActive,
    #[cfg(any(target_os = "macos", test))]
    ApplicationDidResignActive,
    #[cfg(any(target_os = "macos", test))]
    ApplicationDidHide,
    #[cfg(any(target_os = "macos", test))]
    ApplicationDidUnhide,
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

#[derive(Default)]
struct Counters {
    sequence: u64,
    document_generation: u64,
}

impl Counters {
    fn advance(&mut self, event: Event) {
        self.sequence = self.sequence.saturating_add(1);
        if event == Event::DocumentLoadStarted {
            self.document_generation = self.document_generation.saturating_add(1);
        }
    }
}

// The adapter sends a closed numeric vocabulary, never notification text or userInfo.
#[cfg(any(target_os = "macos", test))]
fn macos_event(code: u32) -> Option<Event> {
    match code {
        0 => Some(Event::SystemWillSleep),
        1 => Some(Event::SystemDidWake),
        2 => Some(Event::DisplaysDidSleep),
        3 => Some(Event::DisplaysDidWake),
        4 => Some(Event::ApplicationDidBecomeActive),
        5 => Some(Event::ApplicationDidResignActive),
        6 => Some(Event::ApplicationDidHide),
        7 => Some(Event::ApplicationDidUnhide),
        _ => None,
    }
}

fn build_revision() -> Option<&'static str> {
    let revision = option_env!("PIVAN_GIT_SHA")?;
    let sha = revision.strip_suffix("-dirty").unwrap_or(revision);
    (sha.len() == 40 && sha.bytes().all(|byte| byte.is_ascii_hexdigit())).then_some(revision)
}

fn entry(event: Event, boot: &str, counters: &Counters, uptime: Duration) -> serde_json::Value {
    serde_json::json!({
        "schema": "pivan.lifecycle.v2",
        "at": chrono::Utc::now().to_rfc3339(),
        "boot": boot,
        "appPid": std::process::id(),
        "event": event,
        "sequence": counters.sequence,
        "documentGeneration": counters.document_generation,
        "nativeUptimeMs": uptime.as_millis().min(u64::MAX as u128) as u64,
        "build": {
            "version": env!("CARGO_PKG_VERSION"),
            "revision": build_revision(),
            "mode": if cfg!(debug_assertions) { "development" } else { "production" },
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "osVersion": OS_VERSION.get(),
        },
    })
}

/// Start process-lifetime observers only once, from native app setup on the main thread.
/// None of these observations authorize UI reload, session recovery or worker cleanup.
pub(crate) fn start() {
    START.call_once(|| {
        #[cfg(target_os = "macos")]
        {
            extern "C" {
                fn pivan_lifecycle_os_version(major: *mut i64, minor: *mut i64, patch: *mut i64);
            }
            let (mut major, mut minor, mut patch) = (0, 0, 0);
            // NSProcessInfo supplies numeric OS identity, without spawning a command.
            unsafe { pivan_lifecycle_os_version(&mut major, &mut minor, &mut patch) };
            let _ = OS_VERSION.set([major, minor, patch]);
        }
        record(Event::NativeStartup);
        #[cfg(target_os = "macos")]
        {
            extern "C" {
                fn pivan_lifecycle_observe(callback: extern "C" fn(u32));
            }
            extern "C" fn observe(code: u32) {
                if let Some(event) = macos_event(code) {
                    record(event);
                }
            }
            // The Objective-C adapter retains process-lifetime notification tokens.
            unsafe { pivan_lifecycle_observe(observe) };
            record(Event::MacosObserversStarted);
        }
        // A native heartbeat is not a renderer-health check. Sleep once per iteration:
        // waking after a long gap must never generate a backlog/catch-up burst.
        let observer = crate::scheduler_observations::observe("heartbeat", None, true, "5 min");
        let _ = std::thread::Builder::new()
            .name("pivan-lifecycle".into())
            .spawn(move || {
                record(Event::NativeHeartbeatStarted);
                loop {
                    std::thread::sleep(HEARTBEAT_INTERVAL);
                    let attempt = observer.start();
                    observer.finish(
                        attempt,
                        if record_result(Event::NativeHeartbeat) {
                            "success"
                        } else {
                            "failure"
                        },
                    );
                }
            });
    });
}

pub(crate) fn record(event: Event) {
    let _ = record_result(event);
}

fn record_result(event: Event) -> bool {
    let Some(root) = ROOT.get() else {
        return false;
    };
    let boot = BOOT.get_or_init(|| {
        format!(
            "{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_millis()
        )
    });
    let Ok(mut counters) = WRITE.lock() else {
        return false;
    };
    counters.advance(event);
    let uptime = CLOCK.get_or_init(Instant::now).elapsed();
    // Sequence numbers include attempted writes; gaps are not invented success.
    // No logging error may change app/worker behavior or leak paths in an error log.
    append(root, &entry(event, boot, &counters, uptime).to_string()).is_ok()
}

fn append(root: &Path, line: &str) -> std::io::Result<()> {
    if line.len() + 1 > MAX_RECORD_BYTES {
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
    support_root: Option<PathBuf>,
) -> tauri::Builder<R> {
    if let Some(support_root) = support_root {
        let _ = ROOT.set(support_root.join("diagnostics"));
    }
    let _ = CLOCK.set(Instant::now());
    let builder = builder.on_page_load(|webview, payload| {
        let event = match payload.event() {
            tauri::webview::PageLoadEvent::Started => Event::DocumentLoadStarted,
            tauri::webview::PageLoadEvent::Finished => Event::DocumentLoadFinished,
        };
        if let Some(sequence) = UI_DOCUMENTS.observe(webview.label(), event) {
            crate::memory_history::reload(sequence);
        }
        if webview.label() == "main" {
            if event == Event::DocumentLoadStarted {
                crate::frontend_recovery::document_started();
            }
            record(event);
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
mod tests;
