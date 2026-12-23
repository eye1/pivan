use super::*;
use std::{
    sync::{Arc, Mutex},
    thread::JoinHandle,
    time::Duration,
};

#[derive(Clone, Default)]
struct Output(Arc<Mutex<Vec<u8>>>);

impl Write for Output {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

struct Served {
    _directory: tempfile::TempDir,
    switch: Switch,
    events: Sender<Event>,
    output: Output,
    thread: Option<JoinHandle<()>>,
}

impl Served {
    fn new() -> Self {
        let directory = tempfile::tempdir().unwrap();
        let switch = Switch::fake(directory.path().to_path_buf());
        let (events, receiver) = mpsc::channel();
        let output = Output::default();
        let server = (switch.clone(), output.clone());
        let thread = std::thread::spawn(move || {
            let rule = LidRule::settling_after(Duration::from_millis(50));
            serve(&receiver, &server.0, rule, server.1);
        });
        Self {
            _directory: directory,
            switch,
            events,
            output,
            thread: Some(thread),
        }
    }

    fn write(&self, name: &str, value: &str) {
        std::fs::write(self.switch.file(name), value).unwrap();
    }

    fn reports(&self) -> Vec<Report> {
        String::from_utf8(self.output.0.lock().unwrap().clone())
            .unwrap()
            .lines()
            .filter_map(Report::parse)
            .collect()
    }

    fn send(&self, event: Event, expected: &[Report]) {
        self.events.send(event).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while self.reports() != expected && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(self.reports(), expected);
    }

    fn writes(&self) -> String {
        std::fs::read_to_string(self.switch.file("log")).unwrap_or_default()
    }

    fn marked(&self) -> bool {
        self.switch.file("marker").exists()
    }
}

#[test]
fn the_switch_follows_ac_power_until_release() {
    use Report::{Covered, OnBattery, Released};
    let mut served = Served::new();
    served.send(Event::Hold, &[Covered]);
    assert!(served.marked());
    served.write("power", "battery");
    served.send(Event::Power, &[Covered, OnBattery]);
    assert!(!served.marked());
    served.send(Event::Slept, &[Covered, OnBattery]);
    served.write("power", "ac");
    served.send(Event::Power, &[Covered, OnBattery, Covered]);
    served.send(Event::Release, &[Covered, OnBattery, Covered, Released]);
    served.thread.take().unwrap().join().unwrap();
    assert_eq!(served.writes(), "set\nclear\nset\nclear\n");
    assert!(!served.marked());
}

#[test]
fn a_hold_on_battery_clears_what_an_earlier_hold_left_set() {
    let served = Served::new();
    served.write("power", "battery");
    served.write("marker", "");
    served.send(Event::Hold, &[Report::OnBattery]);
    assert_eq!(served.writes(), "clear\n");
    assert!(!served.marked());
}

#[test]
fn an_unplug_during_the_set_clears_it_again() {
    let served = Served::new();
    served.write("power-after-set", "battery");
    served.send(Event::Hold, &[Report::OnBattery]);
    assert_eq!(served.writes(), "set\nclear\n");
    assert!(!served.marked());
}

#[test]
fn a_wake_or_display_change_sets_the_switch_again_once_it_settles() {
    let served = Served::new();
    served.send(Event::Hold, &[Report::Covered]);
    served.send(Event::Disturbed, &[Report::Covered, Report::Covered]);
    assert_eq!(served.writes(), "set\nset\n");
}

#[test]
fn sleep_while_covered_is_reported() {
    let served = Served::new();
    served.send(Event::Hold, &[Report::Covered]);
    served.send(Event::Slept, &[Report::Covered, Report::Slept]);
}

#[test]
fn a_refused_set_is_reported_and_left_clear() {
    let served = Served::new();
    served.write("refuse-set", "");
    served.send(Event::Hold, &[Report::Refused]);
    assert_eq!(served.writes(), "clear\n");
    assert!(!served.marked());
}

#[test]
fn a_clear_refused_on_power_loss_is_reported() {
    let served = Served::new();
    served.send(Event::Hold, &[Report::Covered]);
    served.write("refuse-clear", "");
    served.write("power", "battery");
    served.send(Event::Power, &[Report::Covered, Report::Stuck]);
}
