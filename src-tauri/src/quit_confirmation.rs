use std::sync::Mutex;
#[cfg(target_os = "macos")]
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const ACK_TIMEOUT: Duration = Duration::from_millis(1500);
const REQUEST_EVENT: &str = "quit-confirmation-requested";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Source {
    Menu,
    Dock,
    CloseButton,
}

#[derive(Debug, PartialEq, Eq)]
enum Decision {
    Ask(u64),
    Ignore,
    Exit,
}

#[derive(Default)]
struct Pending {
    id: u64,
    acknowledged: bool,
}

#[derive(Default)]
struct State {
    generation: u64,
    pending: Option<Pending>,
    exiting: bool,
    loaded: bool,
}

impl State {
    fn request(&mut self, source: Source, window_available: bool) -> Decision {
        if self.exiting || !window_available {
            self.exiting = true;
            return Decision::Exit;
        }
        if self.pending.is_some() {
            return if source == Source::CloseButton {
                Decision::Ignore
            } else {
                self.exiting = true;
                Decision::Exit
            };
        }
        self.generation += 1;
        self.pending = Some(Pending {
            id: self.generation,
            acknowledged: false,
        });
        Decision::Ask(self.generation)
    }

    fn resolve(&mut self, id: u64, action: &str) -> bool {
        let Some(pending) = self.pending.as_mut().filter(|pending| pending.id == id) else {
            return false;
        };
        match action {
            "acknowledge" => pending.acknowledged = true,
            "cancel" => self.pending = None,
            "confirm" => {
                self.pending = None;
                self.exiting = true;
                return true;
            }
            _ => {}
        }
        false
    }

    fn timeout(&mut self, id: u64) -> bool {
        if self
            .pending
            .as_ref()
            .is_some_and(|pending| pending.id == id && !pending.acknowledged)
        {
            self.pending = None;
            self.exiting = true;
            return true;
        }
        false
    }
}

#[derive(Default)]
pub(crate) struct QuitConfirmation(Mutex<State>);

pub(crate) fn request(app: &AppHandle, source: Source) {
    let state = app.state::<QuitConfirmation>();
    let decision = match state.0.lock() {
        Ok(mut state) => {
            let available = state.loaded && app.get_webview_window("main").is_some();
            state.request(source, available)
        }
        Err(_) => Decision::Exit,
    };
    match decision {
        Decision::Exit => app.exit(0),
        Decision::Ignore => {}
        Decision::Ask(id) => {
            if app.emit_to("main", REQUEST_EVENT, id).is_err() {
                app.exit(0);
                return;
            }
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(ACK_TIMEOUT);
                let expired = app
                    .state::<QuitConfirmation>()
                    .0
                    .lock()
                    .map(|mut state| state.timeout(id))
                    .unwrap_or(true);
                if expired {
                    app.exit(0);
                }
            });
        }
    }
}

pub(crate) fn resolve(app: &AppHandle, id: u64, action: &str) -> Result<(), String> {
    if !matches!(action, "acknowledge" | "cancel" | "confirm") {
        return Err("Unknown quit confirmation action".into());
    }
    let exit = app
        .state::<QuitConfirmation>()
        .0
        .lock()
        .map_err(|_| "Quit confirmation state unavailable")?
        .resolve(id, action);
    if exit {
        app.exit(0);
    }
    Ok(())
}

pub(crate) fn dev_request(app: &AppHandle, source: &str) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("Quit fixture is development-only".into());
    }
    match source {
        "menu" => request(app, Source::Menu),
        "dock" => request(app, Source::Dock),
        "close-button" => {
            if let Some(window) = app.get_webview_window("main") {
                window.close().map_err(|error| error.to_string())?;
            }
        }
        _ => return Err("Unknown quit fixture source".into()),
    }
    Ok(())
}

#[cfg(target_os = "macos")]
static APP: OnceLock<AppHandle> = OnceLock::new();

#[cfg(any(target_os = "macos", test))]
fn is_user_terminate(event_class: u32, event_id: u32, reason: u32) -> bool {
    event_class == u32::from_be_bytes(*b"aevt")
        && event_id == u32::from_be_bytes(*b"quit")
        && reason == 0
}

#[cfg(target_os = "macos")]
extern "C" fn dock_quit(event_class: u32, event_id: u32, reason: u32) -> bool {
    if !is_user_terminate(event_class, event_id, reason) {
        return false;
    }
    if let Some(app) = APP.get() {
        let exiting = app
            .state::<QuitConfirmation>()
            .0
            .lock()
            .map(|state| state.exiting)
            .unwrap_or(true);
        if !exiting {
            request(app, Source::Dock);
            return true;
        }
    }
    false
}

pub(crate) fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("quit-confirmation")
        .on_page_load(|webview, payload| {
            if webview.label() != "main" {
                return;
            }
            let app = webview.app_handle();
            let exit = app
                .state::<QuitConfirmation>()
                .0
                .lock()
                .map(|mut state| {
                    state.loaded =
                        matches!(payload.event(), tauri::webview::PageLoadEvent::Finished);
                    !state.loaded && state.pending.is_some()
                })
                .unwrap_or(true);
            if exit {
                app.exit(0);
            }
        })
        .build()
}

pub(crate) fn install(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        extern "C" {
            fn pivan_quit_install(callback: extern "C" fn(u32, u32, u32) -> bool) -> bool;
        }
        let _ = APP.set(app.clone());
        if !unsafe { pivan_quit_install(dock_quit) } {
            return Err("Could not install native quit confirmation".into());
        }
    }
    let window = app
        .get_webview_window("main")
        .ok_or("Main window unavailable")?;
    let app = app.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            request(&app, Source::CloseButton);
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests;
