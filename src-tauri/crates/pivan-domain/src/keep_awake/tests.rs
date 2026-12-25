use super::*;

fn at(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

fn later(secs: u64) -> Duration {
    at(600 + secs)
}

fn holding() -> Policy {
    let mut policy = Policy::default();
    policy.observe(1, Activity::Working, false);
    assert_eq!(
        policy.advance(true, later(0), later(0)),
        Some(Action::Acquire)
    );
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
        assert_eq!(policy.advance(true, later(100), later(100)), None);
        assert_eq!(policy.deadline(), None);
        policy.observe(2, activity, false);
        assert_eq!(policy.advance(true, later(101), later(101)), None);
        assert_eq!(policy.deadline(), Some(later(131)));
        assert_eq!(policy.advance(true, later(130), later(130)), None);
        assert_eq!(
            policy.advance(true, later(131), later(131)),
            Some(Action::Notify {
                notice: expected,
                token: 1
            })
        );
        policy.posted(1, later(133), false);
        assert_eq!(policy.advance(true, later(137), later(137)), None);
        assert_eq!(
            policy.advance(true, later(138), later(138)),
            Some(Action::Release)
        );
        assert_eq!(policy.advance(true, later(139), later(139)), None);
    }
}

#[test]
fn renewed_work_cancels_grace_and_invalidates_an_in_flight_post() {
    let mut policy = holding();
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, later(1), later(1));
    policy.observe(1, Activity::Working, false);
    assert_eq!(policy.advance(true, later(31), later(31)), None);
    assert_eq!(policy.deadline(), None);
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, later(32), later(32));
    assert_eq!(
        policy.advance(true, later(62), later(62)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 1
        })
    );
    policy.observe(1, Activity::Working, false);
    policy.posted(1, later(63), false);
    assert_eq!(policy.deadline(), None);
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, later(64), later(64));
    assert_eq!(
        policy.advance(true, later(94), later(94)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 2
        })
    );
    policy.posted(1, later(95), false);
    assert_eq!(
        policy.advance(true, later(101), later(101)),
        Some(Action::Release)
    );
}

fn posting() -> Policy {
    let mut policy = holding();
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, later(1), later(1));
    assert_eq!(
        policy.advance(true, later(31), later(31)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 1
        })
    );
    policy
}

#[test]
fn settling_waits_for_both_sound_and_speech_but_never_past_the_speech_limit() {
    for (speech_ends, release) in [(Some(35), 38), (Some(45), 45), (None, 93)] {
        let mut policy = posting();
        assert!(policy.posted(1, later(33), true));
        assert_eq!(policy.deadline(), Some(later(93)));
        if let Some(ends) = speech_ends {
            assert_eq!(policy.advance(true, later(ends - 1), later(ends - 1)), None);
            assert!(!policy.spoken(2));
            assert!(policy.spoken(1));
            if ends < release {
                assert_eq!(
                    policy.advance(true, later(release - 1), later(release - 1)),
                    None
                );
            }
        } else {
            assert_eq!(
                policy.advance(true, later(release - 1), later(release - 1)),
                None
            );
        }
        assert_eq!(
            policy.advance(true, later(release), later(release)),
            Some(Action::Release)
        );
        assert!(!policy.spoken(1));
    }
}

#[test]
fn no_post_still_expires_at_the_posting_limit() {
    let mut policy = posting();
    assert_eq!(policy.advance(true, later(37), later(37)), None);
    assert_eq!(
        policy.advance(true, later(38), later(38)),
        Some(Action::Release)
    );
    assert!(!policy.posted(1, later(39), true));
}

#[test]
fn new_work_invalidates_speech_and_disabling_releases_even_during_speech() {
    let mut policy = posting();
    assert!(policy.posted(1, later(33), true));
    policy.observe(1, Activity::Working, false);
    assert!(!policy.spoken(1));
    assert_eq!(policy.advance(true, later(93), later(93)), None);
    assert!(policy.holding());
    policy.observe(1, Activity::Idle, false);
    policy.advance(true, later(100), later(100));
    assert_eq!(
        policy.advance(true, later(130), later(130)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 2
        })
    );
    assert!(policy.posted(2, later(131), true));
    assert!(!policy.spoken(1));
    assert_eq!(
        policy.advance(false, later(132), later(132)),
        Some(Action::Release)
    );
    assert!(!policy.spoken(2));
}

#[test]
fn disabling_releases_immediately_without_a_notice() {
    let mut policy = holding();
    assert_eq!(
        policy.advance(false, later(1), later(1)),
        Some(Action::Release)
    );
    assert_eq!(policy.advance(false, later(100), later(100)), None);
    assert_eq!(
        policy.advance(true, later(100), later(100)),
        Some(Action::Acquire)
    );
}

#[test]
fn an_idle_session_closing_does_not_replace_a_normal_outcome() {
    let mut policy = holding();
    policy.observe(1, Activity::Idle, false);
    policy.observe(1, Activity::Idle, true);
    policy.advance(true, later(1), later(1));
    assert_eq!(
        policy.advance(true, later(31), later(31)),
        Some(Action::Notify {
            notice: Notice::Finished,
            token: 1
        })
    );
}

fn finish_period(
    policy: &mut Policy,
    notice: Notice,
    awake: u64,
    elapsed: u64,
    expected_token: Option<u64>,
) {
    policy.observe(1, Activity::Working, false);
    assert_eq!(
        policy.advance(true, at(awake - 31), at(elapsed - 31)),
        Some(Action::Acquire)
    );
    policy.acquired();
    policy.observe(1, Activity::Idle, notice == Notice::Stopped);
    if let Notice::Waiting(count) = notice {
        for id in 1..=count as u64 {
            policy.observe(id, Activity::Waiting { unfinished: true }, false);
        }
    }
    assert_eq!(policy.advance(true, at(awake - 30), at(elapsed - 30)), None);
    assert_eq!(policy.advance(true, at(awake - 1), at(elapsed - 1)), None);
    let action = policy.advance(true, at(awake), at(elapsed));
    if let Some(token) = expected_token {
        assert_eq!(action, Some(Action::Notify { notice, token }));
        policy.notification_dispatched(notice, at(elapsed));
        assert!(policy.posted(token, at(awake), false));
        assert_eq!(policy.advance(true, at(awake + 4), at(elapsed + 4)), None);
        assert_eq!(
            policy.advance(true, at(awake + 5), at(elapsed + 5)),
            Some(Action::Release)
        );
    } else {
        assert_eq!(action, Some(Action::Release), "{notice:?} at {elapsed}s");
    }
    assert!(!policy.holding());
    assert_eq!(policy.deadline(), None);
    if let Notice::Waiting(count) = notice {
        for id in 1..=count as u64 {
            policy.observe(id, Activity::Idle, false);
        }
    }
}

#[test]
fn startup_quiet_applies_to_every_notice_at_grace_expiry() {
    for notice in [Notice::Finished, Notice::Stopped, Notice::Waiting(1)] {
        for (awake, elapsed, token) in [
            (599, 599, None),
            (600, 600, Some(1)),
            (601, 601, Some(1)),
            (90, 600, Some(1)),
        ] {
            finish_period(&mut Policy::default(), notice, awake, elapsed, token);
        }
    }
}

#[test]
fn startup_skip_is_not_deferred_or_counted_as_a_repeat() {
    let mut policy = Policy::default();
    finish_period(&mut policy, Notice::Finished, 599, 599, None);
    assert_eq!(policy.advance(true, at(600), at(600)), None);
    assert_eq!(policy.advance(false, at(600), at(600)), None);
    finish_period(&mut policy, Notice::Finished, 631, 631, Some(1));
}

#[test]
fn repeat_window_uses_time_including_sleep_and_only_posting_restarts_it() {
    for (awake, elapsed, toggle_off, expected_token) in [
        (90, 90, false, None),
        (90, 630, false, None),
        (90, 631, false, Some(2)),
        (90, 700, false, Some(2)),
        (631, 631, false, Some(2)),
        (90, 90, true, None),
    ] {
        let mut policy = Policy::default();
        finish_period(&mut policy, Notice::Finished, 631, 631, Some(1));
        if toggle_off {
            assert_eq!(policy.advance(false, later(40), later(40)), None);
        }
        finish_period(
            &mut policy,
            Notice::Finished,
            600 + awake,
            600 + elapsed,
            expected_token,
        );
    }

    let mut policy = Policy::default();
    finish_period(&mut policy, Notice::Finished, 631, 631, Some(1));
    finish_period(&mut policy, Notice::Finished, 690, 690, None);
    finish_period(&mut policy, Notice::Finished, 1231, 1231, Some(2));
    finish_period(&mut policy, Notice::Finished, 1331, 1331, None);
}

#[test]
fn each_notification_text_has_an_independent_window() {
    let mut policy = Policy::default();
    for (when, notice, expected_token) in [
        (31, Notice::Waiting(1), Some(1)),
        (70, Notice::Waiting(2), Some(2)),
        (110, Notice::Waiting(1), None),
        (150, Notice::Stopped, Some(3)),
        (190, Notice::Finished, Some(4)),
        (230, Notice::Stopped, None),
        (270, Notice::Finished, None),
        (310, Notice::Waiting(2), None),
    ] {
        finish_period(&mut policy, notice, 600 + when, 600 + when, expected_token);
    }
}

#[test]
fn an_unanswered_question_alone_never_acquires() {
    let mut policy = Policy::default();
    policy.observe(1, Activity::Waiting { unfinished: true }, false);
    assert_eq!(policy.advance(true, at(100), at(100)), None);
    assert_eq!(policy.deadline(), None);
}
