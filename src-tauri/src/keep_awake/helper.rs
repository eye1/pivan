use super::{
    macos,
    switch::{note, Switch},
};
use pivan_domain::keep_awake::lid::{LidAction, LidInput, LidRule, PowerSource};
use std::{
    io::{BufRead, Write},
    path::PathBuf,
    sync::{
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
        OnceLock,
    },
    time::Instant,
};

pub(super) const ARGUMENT: &str = "--keep-awake-lid-helper";
pub(super) const HOLD: &str = "hold";
pub(super) const RELEASE: &str = "release";
const PREFIX: &str = "lid-state=";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Event {
    Hold,
    Release,
    Stop,
    Power,
    Disturbed,
    Slept,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Report {
    Covered,
    OnBattery,
    Refused,
    Released,
    Stuck,
    Slept,
}

impl Report {
    const ALL: [Self; 6] = [
        Self::Covered,
        Self::OnBattery,
        Self::Refused,
        Self::Released,
        Self::Stuck,
        Self::Slept,
    ];

    fn word(self) -> &'static str {
        match self {
            Self::Covered => "covered",
            Self::OnBattery => "battery",
            Self::Refused => "refused",
            Self::Released => "released",
            Self::Stuck => "stuck",
            Self::Slept => "slept",
        }
    }

    pub(super) fn parse(line: &str) -> Option<Self> {
        let (_, word) = line.split_once(PREFIX)?;
        Self::ALL.into_iter().find(|report| report.word() == word)
    }
}

struct Server<'a, W> {
    switch: &'a Switch,
    rule: LidRule,
    started: Instant,
    output: W,
}

impl<W: Write> Server<'_, W> {
    fn say(&mut self, report: Report) {
        if let Err(error) =
            writeln!(self.output, "{PREFIX}{}", report.word()).and_then(|()| self.output.flush())
        {
            note(format_args!(
                "Could not report the lid state: {}",
                error.kind()
            ));
        }
    }

    fn apply(&mut self, input: LidInput) {
        let source = self.switch.source();
        match self.rule.advance(input, source, self.started.elapsed()) {
            LidAction::Set => self.set(),
            LidAction::Clear => self.clear(),
            LidAction::Leave if input == LidInput::Hold => self.clear(),
            LidAction::Leave => {}
        }
    }

    fn set(&mut self) {
        if let Err(error) = self.switch.engage() {
            note(error);
            self.rule.refused();
            let report = if self.switch.disengage() {
                Report::Refused
            } else {
                Report::Stuck
            };
            self.say(report);
        } else {
            self.confirm();
        }
    }

    fn confirm(&mut self) {
        let source = self.switch.source();
        if source == PowerSource::Ac {
            self.say(Report::Covered);
        } else if self
            .rule
            .advance(LidInput::PowerChanged, source, self.started.elapsed())
            == LidAction::Clear
        {
            self.clear();
        }
    }

    fn clear(&mut self) {
        let report = if self.switch.disengage() {
            Report::OnBattery
        } else {
            Report::Stuck
        };
        self.say(report);
    }
}

pub(super) fn serve(events: &Receiver<Event>, switch: &Switch, rule: LidRule, output: impl Write) {
    let mut server = Server {
        switch,
        rule,
        started: Instant::now(),
        output,
    };
    loop {
        let event = match server.rule.deadline() {
            Some(deadline) => {
                events.recv_timeout(deadline.saturating_sub(server.started.elapsed()))
            }
            None => events
                .recv()
                .map_err(|mpsc::RecvError| RecvTimeoutError::Disconnected),
        };
        match event {
            Ok(Event::Hold) => server.apply(LidInput::Hold),
            Ok(Event::Power) => server.apply(LidInput::PowerChanged),
            Ok(Event::Disturbed) => server.apply(LidInput::Disturbed),
            Err(RecvTimeoutError::Timeout) => server.apply(LidInput::Settled),
            Ok(Event::Slept) => {
                if server.rule.engaged() {
                    server.say(Report::Slept);
                }
            }
            Ok(Event::Release) => {
                let report = if switch.disengage() {
                    Report::Released
                } else {
                    Report::Stuck
                };
                server.say(report);
                return;
            }
            Ok(Event::Stop) | Err(RecvTimeoutError::Disconnected) => {
                switch.disengage();
                return;
            }
        }
    }
}

static EVENTS: OnceLock<Sender<Event>> = OnceLock::new();

fn send(event: Event) {
    if let Some(events) = EVENTS.get() {
        events.send(event).ok();
    }
}

fn read_commands() {
    for line in std::io::stdin().lock().lines() {
        match line.as_deref() {
            Ok(HOLD) => send(Event::Hold),
            Ok(RELEASE) => send(Event::Release),
            Ok(_) => {}
            Err(_) => break,
        }
    }
    send(Event::Stop);
}

extern "C" fn watched(code: i32) {
    match code {
        macos::WATCH_READY => {
            std::thread::spawn(read_commands);
        }
        macos::WATCH_STOP => send(Event::Stop),
        macos::WATCH_POWER => send(Event::Power),
        macos::WATCH_DISTURBED => send(Event::Disturbed),
        macos::WATCH_SLEPT => send(Event::Slept),
        _ => {}
    }
}

pub(super) fn run(directory: PathBuf) -> ! {
    let Some(switch) = Switch::configured(directory) else {
        std::process::exit(1);
    };
    let (sender, events) = mpsc::channel();
    if EVENTS.set(sender).is_err() {
        std::process::exit(1);
    }
    let server = std::thread::spawn(move || {
        serve(&events, &switch, LidRule::default(), std::io::stdout());
        std::process::exit(0);
    });
    macos::watch(std::os::unix::process::parent_id(), watched);
    send(Event::Stop);
    server.join().ok();
    std::process::exit(1);
}

#[cfg(test)]
mod tests;
