use super::{Audience, Delivery, Outcome, Target};
use std::{
    ffi::{c_char, c_int, CStr, CString},
    sync::{mpsc::Receiver, OnceLock},
    time::Instant,
};
use tauri::{Emitter, Manager};

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

extern "C" {
    fn pivan_needs_you_install(clicked: extern "C" fn(*const c_char));
    fn pivan_needs_you_post(
        title: *const c_char,
        body: *const c_char,
        target: *const c_char,
    ) -> c_int;
}

pub(super) fn install(app: &tauri::AppHandle) {
    if APP.set(app.clone()).is_ok() {
        unsafe { pivan_needs_you_install(clicked) };
    }
}

extern "C" fn clicked(payload: *const c_char) {
    let Some(app) = APP.get() else { return };
    let target: Option<Target> = if payload.is_null() {
        None
    } else {
        serde_json::from_slice(unsafe { CStr::from_ptr(payload) }.to_bytes()).ok()
    };
    report_click_failure(
        "schedule navigation",
        app.run_on_main_thread(move || {
            let Some(window) = app.get_webview_window("main") else {
                return;
            };
            report_click_failure("show Pivan", app.show());
            report_click_failure("show the main window", window.show());
            report_click_failure("restore the main window", window.unminimize());
            report_click_failure("focus the main window", window.set_focus());
            if let Some(target) = target {
                report_click_failure(
                    "send the click to the main window",
                    window.emit("needs-you-clicked", target),
                );
            }
        }),
    );
}

fn report_click_failure(action: &str, result: tauri::Result<()>) {
    if let Err(error) = result {
        eprintln!("[needs-you] Could not {action}: {error}");
    }
}

pub(super) fn deliver(audience: Audience, text: String) -> Delivery {
    deliver_with(
        audience,
        text,
        |title, body, payload| {
            let payload_ptr = payload.map_or(std::ptr::null(), CStr::as_ptr);
            unsafe { pivan_needs_you_post(title.as_ptr(), body.as_ptr(), payload_ptr) }
        },
        super::speech_enabled,
        super::speech::enqueue,
    )
}

fn deliver_with(
    audience: Audience,
    text: String,
    post: impl FnOnce(&CStr, &CStr, Option<&CStr>) -> c_int,
    speech_enabled: impl FnOnce() -> Result<bool, String>,
    enqueue: impl FnOnce(&str, Instant) -> Option<Receiver<()>>,
) -> Delivery {
    let (title, body, payload) = match encode(audience, text) {
        Ok(parts) => parts,
        Err(outcome) => return (outcome, None),
    };
    let outcome = native_result(post(title, &body, payload.as_deref()));
    let accepted_at = Instant::now();
    let speech = if matches!(outcome, Outcome::Delivered(_)) && matches!(speech_enabled(), Ok(true))
    {
        body.to_str()
            .ok()
            .and_then(|text| enqueue(text, accepted_at))
    } else {
        None
    };
    (outcome, speech)
}

fn encode(
    audience: Audience,
    text: String,
) -> Result<(&'static CStr, CString, Option<CString>), Outcome> {
    let error = || Outcome::Unknown("Could not encode the Pivan notification.");
    let Audience::NeedsYou(target) = audience else {
        return Ok((c"Pivan", CString::new(text).ok().ok_or_else(error)?, None));
    };
    let task_id = target
        .task
        .as_deref()
        .and_then(|path| path.rsplit('/').next())
        .and_then(pivan_domain::task::identity::task_parts)
        .map(|(id, _)| id);
    let body = match task_id {
        Some(id) => format!("{id} — {text}"),
        None => text,
    };
    let payload = serde_json::to_string(&target).ok().ok_or_else(error)?;
    Ok((
        c"Pivan needs you",
        CString::new(body).ok().ok_or_else(error)?,
        Some(CString::new(payload).ok().ok_or_else(error)?),
    ))
}

fn native_result(code: c_int) -> Outcome {
    match code {
        0 => Outcome::Delivered("macOS accepted the notification."),
        1 => Outcome::NotPermitted("macOS notification permission has not been granted yet."),
        2 => Outcome::NotPermitted("Allow Pivan notifications in macOS System Settings."),
        3 => Outcome::Unknown("This Pivan build has no macOS notification bundle identity."),
        4 => Outcome::Unknown("Could not confirm macOS notification permission."),
        6 => Outcome::Unknown("This macOS version does not support Pivan notifications."),
        _ => Outcome::Unknown("macOS did not confirm notification delivery."),
    }
}

#[cfg(test)]
mod tests;
