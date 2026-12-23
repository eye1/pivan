#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod speech;

use pivan_domain::keep_awake::Notice;
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{mpsc::Receiver, Mutex},
};

type Delivery = (Outcome, Option<Receiver<()>>);

const LABEL: &str = "notification setting";
static PREFERENCE: Mutex<()> = Mutex::new(());
const SPEECH_LABEL: &str = "spoken notification setting";
const SPEECH_FILE: &str = "speak-notifications.json";
static SPEECH_PREFERENCE: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Target {
    pub(crate) workspace: String,
    pub(crate) session_id: String,
    pub(crate) task: Option<String>,
}

#[derive(Debug)]
pub(crate) struct Notification {
    pub(crate) target: Target,
    text: String,
}

enum Audience {
    NeedsYou(Target),
    SessionsQuiet,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", content = "message", rename_all = "kebab-case")]
enum Outcome {
    #[cfg(target_os = "macos")]
    Delivered(&'static str),
    Suppressed(&'static str),
    #[cfg(target_os = "macos")]
    NotPermitted(&'static str),
    Unknown(&'static str),
}

impl Notification {
    pub(crate) fn new(target: Target, raw: &str) -> Result<Self, String> {
        if raw.len() > 256 {
            return Err("Notification reason exceeds 256 UTF-8 bytes".into());
        }
        let plain: String = raw
            .chars()
            .map(|ch| if ch.is_control() { ' ' } else { ch })
            .collect();
        let text = plain.trim();
        if text.is_empty() {
            return Err("Supply a nonblank notification reason on stdin".into());
        }
        Ok(Self {
            target,
            text: text.to_owned(),
        })
    }

    pub(crate) fn deliver(self) -> serde_json::Value {
        self.deliver_with(enabled, deliver)
    }

    fn deliver_with(
        self,
        setting: impl FnOnce() -> Result<bool, String>,
        post: impl FnOnce(Audience, String) -> Delivery,
    ) -> serde_json::Value {
        let (outcome, _) = dispatch(Audience::NeedsYou(self.target), setting, |audience| {
            post(audience, self.text)
        });
        serde_json::json!(outcome)
    }
}

pub(crate) fn sessions_quiet(notice: Notice) -> Option<Receiver<()>> {
    let body = match notice {
        Notice::Waiting(count) => format!(
            "No sessions running, {count} waiting for your answer. Your Mac can go to sleep now."
        ),
        Notice::Finished => "All work done. Your Mac can go to sleep now.".to_owned(),
        Notice::Stopped => "No sessions running. Your Mac can go to sleep now.".to_owned(),
    };
    let (outcome, speech) = dispatch(Audience::SessionsQuiet, enabled, |audience| {
        deliver(audience, body)
    });
    eprintln!("[keep awake] Completion notification: {outcome:?}");
    speech
}

fn dispatch(
    audience: Audience,
    setting: impl FnOnce() -> Result<bool, String>,
    post: impl FnOnce(Audience) -> Delivery,
) -> Delivery {
    if matches!(&audience, Audience::NeedsYou(_)) {
        match setting() {
            Ok(true) => {}
            Ok(false) => {
                return (
                    Outcome::Suppressed("Needs-you notifications are off in Pivan Settings."),
                    None,
                );
            }
            Err(_) => {
                return (
                    Outcome::Unknown("Could not read the Pivan notification setting."),
                    None,
                )
            }
        }
    }
    post(audience)
}

#[cfg(target_os = "macos")]
fn deliver(audience: Audience, text: String) -> Delivery {
    macos::deliver(audience, text)
}

pub(crate) fn stop_speech() {
    #[cfg(target_os = "macos")]
    speech::shutdown();
}

#[cfg(not(target_os = "macos"))]
fn deliver(audience: Audience, _: String) -> Delivery {
    if let Audience::NeedsYou(target) = audience {
        drop(target);
    }
    (
        Outcome::Unknown("This platform does not support Pivan notifications."),
        None,
    )
}

#[cfg(target_os = "macos")]
pub(crate) fn install(app: &tauri::AppHandle) {
    macos::install(app);
}

fn path(file: &str) -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .filter(|root| root.is_absolute())
        .map(|dir| dir.join(file))
        .ok_or_else(|| "Notification settings storage is unavailable".into())
}

pub(crate) fn enabled() -> Result<bool, String> {
    crate::app_bool_setting::read(&path("needs-you-notifications.json")?, LABEL, true)
}

pub(crate) fn set_enabled(enabled: bool) -> Result<bool, String> {
    let _guard = PREFERENCE
        .lock()
        .map_err(|error| format!("Notification settings are unavailable: {error}"))?;
    crate::app_bool_setting::save(&path("needs-you-notifications.json")?, LABEL, enabled)?;
    Ok(enabled)
}

pub(crate) fn speech_enabled() -> Result<bool, String> {
    crate::app_bool_setting::read(&path(SPEECH_FILE)?, SPEECH_LABEL, false)
}

pub(crate) fn set_speech_enabled(enabled: bool) -> Result<bool, String> {
    let _guard = SPEECH_PREFERENCE
        .lock()
        .map_err(|error| format!("Notification settings are unavailable: {error}"))?;
    crate::app_bool_setting::save(&path(SPEECH_FILE)?, SPEECH_LABEL, enabled)?;
    Ok(enabled)
}

#[cfg(test)]
mod tests;
