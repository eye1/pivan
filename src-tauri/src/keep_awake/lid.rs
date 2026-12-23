use super::{
    helper::{self, Report},
    switch::Switch,
    Lid,
};
use pivan_domain::keep_awake::lid::LidStatus;
use std::{
    io::{self, BufRead, BufReader, Write},
    os::unix::process::CommandExt,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver},
    time::{Duration, Instant},
};

pub(super) const PATIENCE: Duration = Duration::from_secs(5);
pub(super) const NOT_COVERED: &str = "Could not keep the Mac awake with the lid closed.";
pub(super) const SLEPT: &str = "Your Mac slept with the lid closed while sessions were working.";
pub(super) const STUCK: &str =
    "Could not restore lid-closed sleep. Restart the Mac if it will not sleep.";

type HelperCommand = Box<dyn Fn(&Switch) -> io::Result<Command> + Send>;

struct Helper {
    child: Child,
    input: ChildStdin,
    reports: Receiver<Option<Report>>,
}

impl Helper {
    fn start(mut command: Command, changed: impl Fn() + Send + 'static) -> io::Result<Self> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .process_group(0)
            .spawn()?;
        let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
            crate::child_process::reap(&mut child, true, "keep awake")?;
            return Err(io::Error::other("the lid helper has no pipes"));
        };
        let (sender, reports) = mpsc::channel();
        let reader = std::thread::Builder::new()
            .name("keep-awake-lid".into())
            .spawn(move || {
                for line in BufReader::new(output).lines().map_while(Result::ok) {
                    if let Some(report) = Report::parse(&line) {
                        sender.send(Some(report)).ok();
                        changed();
                    }
                }
                sender.send(None).ok();
                changed();
            });
        if let Err(error) = reader {
            crate::child_process::reap(&mut child, true, "keep awake")?;
            return Err(error);
        }
        Ok(Self {
            child,
            input,
            reports,
        })
    }

    fn ask(
        &mut self,
        command: &str,
        acknowledges: fn(Report) -> bool,
        patience: Duration,
    ) -> Option<Vec<Report>> {
        writeln!(self.input, "{command}").ok()?;
        let deadline = Instant::now() + patience;
        let mut reports = Vec::new();
        loop {
            let report = self
                .reports
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .ok()??;
            reports.push(report);
            if acknowledges(report) {
                return Some(reports);
            }
        }
    }

    fn stop(self, patience: Duration) {
        let Self {
            mut child, input, ..
        } = self;
        drop(input);
        let deadline = Instant::now() + patience;
        while matches!(child.try_wait(), Ok(None)) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        let running = matches!(child.try_wait(), Ok(None));
        crate::child_process::reap(&mut child, running, "keep awake").ok();
    }
}

pub(super) struct LidOwner {
    switch: Option<Switch>,
    command: HelperCommand,
    changed: std::sync::Arc<dyn Fn() + Send + Sync>,
    helper: Option<Helper>,
    patience: Duration,
    status: Option<LidStatus>,
    problem: Option<&'static str>,
}

impl LidOwner {
    pub(super) fn new(
        switch: Option<Switch>,
        command: impl Fn(&Switch) -> io::Result<Command> + Send + 'static,
        changed: impl Fn() + Send + Sync + 'static,
        patience: Duration,
    ) -> Self {
        Self {
            switch,
            command: Box::new(command),
            changed: std::sync::Arc::new(changed),
            helper: None,
            patience,
            status: None,
            problem: None,
        }
    }

    fn start(&self, switch: &Switch) -> io::Result<Helper> {
        let changed = self.changed.clone();
        Helper::start((self.command)(switch)?, move || changed())
    }

    fn restore(&mut self) -> bool {
        let restored = self.switch.as_ref().is_none_or(Switch::disengage);
        if !restored {
            self.problem = Some(STUCK);
        } else if self.problem == Some(STUCK) {
            self.problem = None;
        }
        restored
    }

    fn fail(&mut self) {
        if let Some(helper) = self.helper.take() {
            helper.stop(Duration::ZERO);
        }
        self.status = Some(LidStatus::Failed);
        if self.restore() {
            self.problem = Some(NOT_COVERED);
        }
    }

    fn take_report(&mut self, report: Report) {
        match report {
            Report::Covered => self.status = Some(LidStatus::Covered),
            Report::OnBattery => self.status = Some(LidStatus::OnBattery),
            Report::Refused => {
                self.status = Some(LidStatus::Failed);
                self.problem = Some(NOT_COVERED);
            }
            Report::Stuck => self.fail(),
            Report::Slept => self.problem = Some(SLEPT),
            Report::Released => {}
        }
    }
}

impl Lid for LidOwner {
    fn hold(&mut self) {
        let Some(switch) = self.switch.clone() else {
            return;
        };
        self.problem = None;
        let mut helper = match self.start(&switch) {
            Ok(helper) => helper,
            Err(error) => {
                eprintln!(
                    "[keep awake] Could not start the lid helper: {}",
                    error.kind()
                );
                self.fail();
                return;
            }
        };
        let answer = helper.ask(
            helper::HOLD,
            |report| report != Report::Slept,
            self.patience,
        );
        self.helper = Some(helper);
        match answer {
            Some(reports) => reports
                .into_iter()
                .for_each(|report| self.take_report(report)),
            None => self.fail(),
        }
    }

    fn release(&mut self) {
        if let Some(mut helper) = self.helper.take() {
            let answer = helper.ask(
                helper::RELEASE,
                |report| matches!(report, Report::Released | Report::Stuck),
                self.patience,
            );
            if answer
                .as_ref()
                .is_some_and(|reports| reports.contains(&Report::Slept))
            {
                self.problem = Some(SLEPT);
            }
            helper.stop(if answer.is_some() {
                self.patience
            } else {
                Duration::ZERO
            });
        }
        self.status = None;
        self.restore();
    }

    fn dismiss(&mut self) {
        if self.problem != Some(STUCK) {
            self.problem = None;
        }
    }

    fn refresh(&mut self) {
        while let Some(message) = self
            .helper
            .as_ref()
            .and_then(|helper| helper.reports.try_recv().ok())
        {
            match message {
                Some(report) => self.take_report(report),
                None => self.fail(),
            }
        }
    }

    fn status(&self) -> Option<LidStatus> {
        self.status
    }

    fn problem(&self) -> Option<&'static str> {
        self.problem
    }
}

pub(super) fn installed(changed: impl Fn() + Send + Sync + 'static) -> LidOwner {
    let switch = crate::app_paths::pivan_app_support_dir()
        .filter(|root| root.is_absolute())
        .and_then(Switch::configured);
    LidOwner::new(
        switch,
        |switch| {
            let mut command = Command::new(std::env::current_exe()?);
            command.arg(helper::ARGUMENT).arg(switch.directory());
            Ok(command)
        },
        changed,
        PATIENCE,
    )
}

#[cfg(test)]
pub(super) mod tests;
