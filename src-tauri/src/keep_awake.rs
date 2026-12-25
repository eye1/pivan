#[cfg(target_os = "macos")]
mod helper;
#[cfg(target_os = "macos")]
mod lid;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod switch;

use pivan_domain::keep_awake::{lid::LidStatus, Action, Activity, Notice, Policy};
use serde::Serialize;
use std::{
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

const STATUS_CHANGED: &str = "keep-awake:status-changed";
const UNAVAILABLE: &str = "Keep awake is unavailable on this platform.";

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub(crate) struct Status {
    enabled: bool,
    holding: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    lid: Option<LidStatus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

enum Input {
    Activity(u64, Activity, bool),
    Posted(u64, Duration, bool),
    Spoken(u64),
    #[cfg(target_os = "macos")]
    Lid,
    Get(Sender<Status>),
    Set(bool, Sender<Result<(), String>>),
    Exit(Sender<()>),
}

#[derive(Clone)]
pub(crate) struct Service(Sender<Input>);

pub(crate) struct SessionSignal {
    id: u64,
    producer: Sender<Input>,
    last: Activity,
    interrupted: bool,
}

impl SessionSignal {
    pub(crate) fn update(&mut self, activity: Activity, interrupted: bool) {
        let new_interruption = interrupted && !self.interrupted && activity.unfinished();
        if self.last != activity || new_interruption {
            self.producer
                .send(Input::Activity(self.id, activity, interrupted))
                .ok();
        }
        self.last = activity;
        self.interrupted = interrupted;
    }
}

impl Drop for SessionSignal {
    fn drop(&mut self) {
        self.update(Activity::Idle, self.last.unfinished());
    }
}

impl Service {
    pub(crate) fn install(app: &AppHandle) {
        let (sender, receiver) = mpsc::channel();
        let effects_app = app.clone();
        let completion = sender.clone();
        #[cfg(target_os = "macos")]
        let elapsed_including_sleep = {
            let start = macos::sleep_inclusive_time();
            move |_| macos::sleep_inclusive_time().saturating_sub(start)
        };
        #[cfg(not(target_os = "macos"))]
        let elapsed_including_sleep = |awake| awake;
        std::thread::spawn(move || run(receiver, completion, effects_app, elapsed_including_sleep));
        app.manage(Self(sender));
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn session(&self) -> SessionSignal {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(1);
        SessionSignal {
            id: NEXT.fetch_add(1, Ordering::Relaxed),
            producer: self.0.clone(),
            last: Activity::Idle,
            interrupted: false,
        }
    }

    pub(crate) fn status(&self) -> Result<Status, String> {
        self.request(Input::Get)
    }

    pub(crate) fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        self.request(|reply| Input::Set(enabled, reply))?
    }

    pub(crate) fn shutdown(&self) {
        self.request(Input::Exit).ok();
    }

    fn request<T>(&self, input: impl FnOnce(Sender<T>) -> Input) -> Result<T, String> {
        let (reply, result) = mpsc::channel();
        self.0
            .send(input(reply))
            .map_err(|error| format!("{UNAVAILABLE} {error}"))?;
        result
            .recv()
            .map_err(|error| format!("{UNAVAILABLE} {error}"))
    }
}

trait Power {
    fn acquire(&mut self) -> Result<(), String>;
    fn release(&mut self) -> Result<(), String>;
}

trait Lid {
    fn hold(&mut self);
    fn release(&mut self);
    fn dismiss(&mut self);
    #[cfg(target_os = "macos")]
    fn refresh(&mut self);
    fn status(&self) -> Option<LidStatus>;
    fn problem(&self) -> Option<&'static str>;
}

struct Controller<P, L> {
    power: P,
    lid: L,
    policy: Policy,
    status: Status,
}

impl<P: Power, L: Lid> Controller<P, L> {
    fn snapshot(&self) -> Status {
        let mut status = self.status.clone();
        status.lid = self.lid.status().filter(|_| status.holding);
        status.error = status
            .error
            .or_else(|| self.lid.problem().map(str::to_string));
        status
    }

    fn step(&mut self, now: Duration, elapsed: Duration) -> Option<(Notice, u64)> {
        match self.policy.advance(self.status.enabled, now, elapsed) {
            Some(Action::Acquire) => match self.power.acquire() {
                Ok(()) => {
                    self.policy.acquired();
                    self.status.holding = true;
                    self.status.error = None;
                    self.lid.hold();
                }
                Err(error) => self.status.error = Some(error),
            },
            Some(Action::Notify { notice, token }) => return Some((notice, token)),
            Some(Action::Release) => self.release(),
            None if !self.policy.holding() && self.status.holding => self.release(),
            None => {}
        }
        None
    }

    fn release(&mut self) {
        match self.power.release() {
            Ok(()) => {
                self.status.holding = false;
                self.status.error = None;
            }
            Err(error) => self.status.error = Some(error),
        }
        self.lid.release();
    }
}

fn run(
    receiver: Receiver<Input>,
    completion: Sender<Input>,
    app: AppHandle,
    elapsed_including_sleep: impl Fn(Duration) -> Duration,
) {
    #[cfg(target_os = "macos")]
    let power = macos::Assertion::default();
    #[cfg(not(target_os = "macos"))]
    let power = UnsupportedPower;
    #[cfg(target_os = "macos")]
    let lid = {
        let changed = completion.clone();
        lid::installed(move || {
            changed.send(Input::Lid).ok();
        })
    };
    #[cfg(not(target_os = "macos"))]
    let lid = UnsupportedLid;
    let mut controller = Controller {
        power,
        lid,
        policy: Policy::default(),
        status: load_status(),
    };
    controller.lid.release();
    let start = Instant::now();
    loop {
        let input = match controller.policy.deadline() {
            Some(deadline) => receiver.recv_timeout(deadline.saturating_sub(start.elapsed())),
            None => receiver
                .recv()
                .map_err(|mpsc::RecvError| RecvTimeoutError::Disconnected),
        };
        let before = controller.snapshot();
        let mut reply = None;
        match input {
            Ok(Input::Get(sender)) => {
                sender.send(controller.snapshot()).ok();
                continue;
            }
            Ok(Input::Activity(id, activity, interrupted)) => {
                controller.policy.observe(id, activity, interrupted);
            }
            Ok(Input::Posted(token, at, speaking)) => {
                controller.policy.posted(token, at, speaking);
            }
            Ok(Input::Spoken(token)) => {
                controller.policy.spoken(token);
            }
            #[cfg(target_os = "macos")]
            Ok(Input::Lid) => controller.lid.refresh(),
            Ok(Input::Set(enabled, sender)) => {
                let result = save_enabled(enabled);
                if result.is_ok() {
                    controller.status.enabled = enabled;
                    controller.status.error = None;
                    if !enabled {
                        controller.lid.release();
                        controller.lid.dismiss();
                    }
                } else {
                    sender.send(result).ok();
                    continue;
                }
                reply = Some(sender);
            }
            Ok(Input::Exit(sender)) => {
                controller.release();
                drop(controller);
                sender.send(()).ok();
                return;
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let now = start.elapsed();
        let elapsed = elapsed_including_sleep(now);
        if let Some((notice, token)) = controller.step(now, elapsed) {
            let completion = completion.clone();
            match std::thread::Builder::new()
                .name("keep-awake-notify".into())
                .spawn(move || {
                    report_notification(
                        &completion,
                        token,
                        start,
                        crate::needs_you::sessions_quiet(notice),
                    );
                }) {
                Ok(_) => controller
                    .policy
                    .notification_dispatched(notice, elapsed_including_sleep(start.elapsed())),
                Err(error) => eprintln!(
                    "[keep awake] Could not start completion notification: {}",
                    error.kind()
                ),
            }
        }
        if controller.snapshot() != before {
            app.emit(STATUS_CHANGED, ()).ok();
        }
        if let Some(sender) = reply {
            sender.send(Ok(())).ok();
        }
    }
}

fn report_notification(
    completion: &Sender<Input>,
    token: u64,
    start: Instant,
    speech: Option<Receiver<()>>,
) {
    if completion
        .send(Input::Posted(token, start.elapsed(), speech.is_some()))
        .is_err()
    {
        return;
    }
    if let Some(speech) = speech {
        speech.recv().ok();
        completion.send(Input::Spoken(token)).ok();
    }
}

#[cfg(not(target_os = "macos"))]
struct UnsupportedLid;

#[cfg(not(target_os = "macos"))]
impl Lid for UnsupportedLid {
    fn hold(&mut self) {}

    fn release(&mut self) {}

    fn dismiss(&mut self) {}

    fn status(&self) -> Option<LidStatus> {
        None
    }

    fn problem(&self) -> Option<&'static str> {
        None
    }
}

pub fn run_lid_helper_if_requested() -> bool {
    #[cfg(target_os = "macos")]
    {
        let mut arguments = std::env::args_os().skip(1);
        if arguments
            .next()
            .is_some_and(|argument| argument == helper::ARGUMENT)
        {
            if let Some(directory) = arguments.next() {
                helper::run(directory.into());
            }
            return true;
        }
    }
    false
}

#[cfg(not(target_os = "macos"))]
struct UnsupportedPower;

#[cfg(not(target_os = "macos"))]
impl Power for UnsupportedPower {
    fn acquire(&mut self) -> Result<(), String> {
        Err(UNAVAILABLE.into())
    }

    fn release(&mut self) -> Result<(), String> {
        Ok(())
    }
}

const SETTING_LABEL: &str = "keep-awake setting";

fn setting_path() -> Result<std::path::PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .filter(|root| root.is_absolute())
        .map(|dir| dir.join("keep-awake.json"))
        .ok_or_else(|| "Keep-awake settings storage is unavailable.".into())
}

fn load_status() -> Status {
    let loaded = if cfg!(target_os = "macos") {
        setting_path().and_then(|path| crate::app_bool_setting::read(&path, SETTING_LABEL, false))
    } else {
        Err(UNAVAILABLE.into())
    };
    match loaded {
        Ok(enabled) => Status {
            enabled,
            ..Default::default()
        },
        Err(error) => Status {
            error: Some(error),
            ..Default::default()
        },
    }
}

fn save_enabled(enabled: bool) -> Result<(), String> {
    if !cfg!(target_os = "macos") {
        return Err(UNAVAILABLE.into());
    }
    crate::app_bool_setting::save(&setting_path()?, SETTING_LABEL, enabled)
}

#[cfg(test)]
#[cfg(target_os = "macos")]
pub(crate) mod tests;
