use super::*;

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
    controller: Controller<FakePower>,
    receiver: Receiver<Input>,
}

impl TestHold {
    pub(crate) fn new() -> (Self, Service) {
        let (sender, receiver) = mpsc::channel();
        let hold = Self {
            controller: Controller {
                power: FakePower::default(),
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
            .posted(token, Duration::from_secs(33));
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
