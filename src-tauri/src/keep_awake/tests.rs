use super::{lid::LidOwner, *};
use pivan_domain::keep_awake::lid::LidStatus;

fn without_lid() -> LidOwner {
    LidOwner::new(
        None,
        |_| Err(std::io::Error::other("no lid switch")),
        || {},
        Duration::ZERO,
    )
}

#[derive(Default)]
struct FakePower {
    holding: bool,
    fail_acquire: bool,
}

impl Power for FakePower {
    fn acquire(&mut self) -> Result<(), String> {
        if self.fail_acquire {
            return Err("test refusal".into());
        }
        assert!(!self.holding);
        self.holding = true;
        Ok(())
    }

    fn release(&mut self) -> Result<(), String> {
        assert!(self.holding);
        self.holding = false;
        Ok(())
    }
}

pub(crate) struct TestHold {
    controller: Controller<FakePower, LidOwner>,
    receiver: Receiver<Input>,
}

impl TestHold {
    pub(crate) fn new() -> (Self, Service) {
        let (sender, receiver) = mpsc::channel();
        let hold = Self {
            controller: Controller {
                power: FakePower::default(),
                lid: without_lid(),
                policy: Policy::default(),
                status: Status {
                    enabled: true,
                    ..Default::default()
                },
            },
            receiver,
        };
        (hold, Service(sender))
    }

    pub(crate) fn acquired(&mut self) {
        self.consume(Duration::ZERO);
        assert!(self.controller.status.holding);
        assert!(self.controller.power.holding);
    }

    pub(crate) fn ended(&mut self, expected: Notice) {
        self.consume(Duration::from_secs(1));
        assert!(self.controller.power.holding);
        let (notice, token) = self
            .controller
            .step(Duration::from_secs(31))
            .expect("the grace period expired");
        assert_eq!(notice, expected);
        self.controller
            .policy
            .posted(token, Duration::from_secs(33), false);
        assert_eq!(self.controller.step(Duration::from_secs(38)), None);
        assert!(!self.controller.power.holding);
        assert!(!self.controller.status.holding);
    }

    fn consume(&mut self, now: Duration) {
        let Input::Activity(id, activity, interrupted) =
            self.receiver.recv_timeout(Duration::from_secs(2)).unwrap()
        else {
            panic!("expected a session fact")
        };
        self.controller.policy.observe(id, activity, interrupted);
        assert_eq!(self.controller.step(now), None);
    }
}

#[test]
fn acquire_failure_is_visible_and_a_later_session_change_can_retry() {
    let (mut hold, service) = TestHold::new();
    let mut signal = service.session();
    hold.controller.power.fail_acquire = true;
    signal.update(Activity::Working, false);
    hold.consume(Duration::ZERO);
    assert!(!hold.controller.status.holding);
    assert_eq!(
        hold.controller.status.error.as_deref(),
        Some("test refusal")
    );
    assert_eq!(hold.controller.policy.deadline(), None);
    hold.controller.power.fail_acquire = false;
    let mut another = service.session();
    another.update(Activity::Working, false);
    hold.acquired();
    assert!(hold.controller.status.error.is_none());
}

#[test]
fn a_lid_failure_leaves_the_idle_hold_intact() {
    let directory = tempfile::tempdir().unwrap();
    let (mut hold, service) = TestHold::new();
    hold.controller.lid = LidOwner::new(
        Some(switch::Switch::fake(directory.path().to_path_buf())),
        |_| Ok(std::process::Command::new("/var/empty/no-helper")),
        || {},
        Duration::ZERO,
    );
    let mut signal = service.session();
    signal.update(Activity::Working, false);
    hold.acquired();
    let status = hold.controller.snapshot();
    assert!(status.holding);
    assert_eq!(status.lid, Some(LidStatus::Failed));
    assert_eq!(status.error.as_deref(), Some(lid::NOT_COVERED));

    signal.update(Activity::Idle, false);
    hold.ended(Notice::Finished);
    let status = hold.controller.snapshot();
    assert_eq!(status.lid, None);
    assert_eq!(status.error.as_deref(), Some(lid::NOT_COVERED));
    hold.controller.lid.dismiss();
    assert_eq!(hold.controller.snapshot().error, None);
}

fn with_fake_switch(directory: &std::path::Path) -> (TestHold, Service) {
    let (mut hold, service) = TestHold::new();
    hold.controller.lid = LidOwner::new(
        Some(switch::Switch::fake(directory.to_path_buf())),
        |switch| Ok(lid::tests::helper_command(switch)),
        || {},
        Duration::from_secs(20),
    );
    (hold, service)
}

fn fake(directory: &std::path::Path, name: &str) -> std::path::PathBuf {
    switch::Switch::fake(directory.to_path_buf()).file(name)
}

fn writes(directory: &std::path::Path) -> String {
    std::fs::read_to_string(fake(directory, "log")).unwrap_or_default()
}

#[test]
fn the_lid_stays_covered_through_the_completion_sound() {
    let directory = tempfile::tempdir().unwrap();
    let (mut hold, service) = with_fake_switch(directory.path());
    let mut signal = service.session();
    signal.update(Activity::Working, false);
    hold.acquired();
    assert_eq!(hold.controller.snapshot().lid, Some(LidStatus::Covered));

    signal.update(Activity::Idle, false);
    hold.consume(Duration::from_secs(1));
    let (_, token) = hold.controller.step(Duration::from_secs(31)).unwrap();
    hold.controller
        .policy
        .posted(token, Duration::from_secs(33), false);
    assert_eq!(writes(directory.path()), "set\n");
    assert_eq!(hold.controller.step(Duration::from_secs(38)), None);
    assert_eq!(writes(directory.path()), "set\nclear\n");
    assert!(!fake(directory.path(), "marker").exists());
    assert_eq!(hold.controller.snapshot().lid, None);
}

#[test]
fn a_completion_signal_releases_both_holds_after_speech() {
    let directory = tempfile::tempdir().unwrap();
    let (mut hold, service) = with_fake_switch(directory.path());
    let mut signal = service.session();
    signal.update(Activity::Working, false);
    hold.acquired();
    signal.update(Activity::Idle, false);
    hold.consume(Duration::from_secs(1));
    let (_, token) = hold.controller.step(Duration::from_secs(31)).unwrap();
    let (finished, speech) = mpsc::channel();
    let completion = service.0.clone();
    let start = Instant::now() - Duration::from_secs(33);
    let reporting =
        std::thread::spawn(move || report_notification(&completion, token, start, Some(speech)));
    let Input::Posted {
        token,
        at,
        speaking,
    } = hold.receiver.recv_timeout(Duration::from_secs(2)).unwrap()
    else {
        panic!("expected a post acknowledgment before speech ends");
    };
    assert!(speaking);
    assert!(hold.controller.policy.posted(token, at, speaking));
    let after_sound = at + Duration::from_secs(6);
    hold.controller.step(after_sound);
    assert!(hold.controller.power.holding);
    assert_eq!(writes(directory.path()), "set\n");

    drop(finished);
    reporting.join().unwrap();
    let Input::Spoken(spoken) = hold.receiver.recv_timeout(Duration::from_secs(2)).unwrap() else {
        panic!("expected speech settlement after its channel closed");
    };
    assert_eq!(spoken, token);
    assert!(hold.controller.policy.spoken(spoken));
    hold.controller.step(after_sound);
    assert!(!hold.controller.power.holding);
    assert_eq!(writes(directory.path()), "set\nclear\n");
}

#[test]
fn turning_off_or_exiting_clears_the_lid_switch() {
    for turn_off in [true, false] {
        let directory = tempfile::tempdir().unwrap();
        let (mut hold, service) = with_fake_switch(directory.path());
        let mut signal = service.session();
        signal.update(Activity::Working, false);
        hold.acquired();
        if turn_off {
            hold.controller.status.enabled = false;
            assert_eq!(hold.controller.step(Duration::ZERO), None);
        } else {
            hold.controller.release();
        }
        assert!(!hold.controller.power.holding, "turn off: {turn_off}");
        assert_eq!(writes(directory.path()), "set\nclear\n");
        assert!(!fake(directory.path(), "marker").exists());
    }
}

#[test]
fn battery_refusals_keep_the_idle_hold_and_say_what_the_lid_does() {
    for (file, value, lid_status, problem, log) in [
        ("power", "battery", LidStatus::OnBattery, None, ""),
        (
            "refuse-set",
            "",
            LidStatus::Failed,
            Some(lid::NOT_COVERED),
            "clear\n",
        ),
    ] {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(fake(directory.path(), file), value).unwrap();
        let (mut hold, service) = with_fake_switch(directory.path());
        let mut signal = service.session();
        signal.update(Activity::Working, false);
        hold.acquired();
        let status = hold.controller.snapshot();
        assert_eq!(status.lid, Some(lid_status), "{file}");
        assert_eq!(status.error.as_deref(), problem, "{file}");
        assert_eq!(writes(directory.path()), log, "{file}");
    }
}

#[test]
fn a_refused_clear_is_reported_and_keeps_the_marker() {
    let directory = tempfile::tempdir().unwrap();
    let (mut hold, service) = with_fake_switch(directory.path());
    let mut signal = service.session();
    signal.update(Activity::Working, false);
    hold.acquired();
    std::fs::write(fake(directory.path(), "refuse-clear"), []).unwrap();
    hold.controller.release();
    let status = hold.controller.snapshot();
    assert!(!status.holding);
    assert_eq!(status.error.as_deref(), Some(lid::STUCK));
    assert!(fake(directory.path(), "marker").exists());
}
