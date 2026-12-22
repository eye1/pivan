use super::*;

fn at(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

fn holding() -> Policy {
    let mut policy = Policy::default();
    policy.observe(1, Activity::Working, false);
    assert_eq!(policy.advance(true, at(0)), Some(Action::Acquire));
    policy.acquired();
    policy
}

#[test]
fn grace_and_notice_follow_the_last_working_session() {
    for (activity, interrupted, expected) in [
        (Activity::Idle, false, Notice::Finished),
        (Activity::Idle, true, Notice::Stopped),
        (
            Activity::Waiting { unfinished: true },
            false,
            Notice::Waiting(2),
        ),
    ] {
        let mut policy = holding();
        policy.observe(2, Activity::Working, false);
        policy.observe(1, activity, interrupted);
        assert_eq!(policy.advance(true, at(100)), None);
        assert_eq!(policy.deadline(), None);
        policy.observe(2, activity, false);
        assert_eq!(policy.advance(true, at(101)), None);
        assert_eq!(policy.deadline(), Some(at(131)));
        assert_eq!(policy.advance(true, at(130)), None);
        assert_eq!(
            policy.advance(true, at(131)),
            Some(Action::Notify {
                notice: expected,
                token: 1
            })
        );
        policy.posted(1, at(133));
        assert_eq!(policy.advance(true, at(137)), None);
        assert_eq!(policy.advance(true, at(138)), Some(Action::Release));
        assert_eq!(policy.advance(true, at(139)), None);
    }
}

#[test]
fn renewed_work_cancels_grace_and_invalidates_an_in_flight_post() {
    let mut policy = holding();
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, at(1));
    policy.observe(1, Activity::Working, false);
    assert_eq!(policy.advance(true, at(31)), None);
    assert_eq!(policy.deadline(), None);
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, at(32));
    assert_eq!(
        policy.advance(true, at(62)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 1
        })
    );
    policy.observe(1, Activity::Working, false);
    policy.posted(1, at(63));
    assert_eq!(policy.deadline(), None);
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, at(64));
    assert_eq!(
        policy.advance(true, at(94)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 2
        })
    );
    policy.posted(1, at(95));
    assert_eq!(policy.advance(true, at(101)), Some(Action::Release));
}

#[test]
fn disabling_releases_immediately_without_a_notice() {
    let mut policy = holding();
    assert_eq!(policy.advance(false, at(1)), Some(Action::Release));
    assert_eq!(policy.advance(false, at(100)), None);
    assert_eq!(policy.advance(true, at(100)), Some(Action::Acquire));
}

#[test]
fn an_idle_session_closing_does_not_replace_a_normal_outcome() {
    let mut policy = holding();
    policy.observe(1, Activity::Idle, false);
    policy.observe(1, Activity::Idle, true);
    policy.advance(true, at(1));
    assert_eq!(
        policy.advance(true, at(31)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 1
        })
    );
}

#[test]
fn an_unanswered_question_alone_never_acquires() {
    let mut policy = Policy::default();
    policy.observe(1, Activity::Waiting { unfinished: true }, false);
    assert_eq!(policy.advance(true, at(100)), None);
    assert_eq!(policy.deadline(), None);
}
