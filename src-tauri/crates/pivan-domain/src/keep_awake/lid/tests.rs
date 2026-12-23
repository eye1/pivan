use super::*;
use LidAction::{Clear, Leave, Set};
use LidInput::{Disturbed, Hold, PowerChanged, Settled};
use PowerSource::{Ac, Battery, Unknown, Ups};

fn at(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

#[test]
fn only_ac_power_sets_the_switch() {
    for (source, expected, engaged) in [
        (Ac, Set, true),
        (Battery, Leave, false),
        (Ups, Leave, false),
        (Unknown, Leave, false),
    ] {
        let mut rule = LidRule::default();
        assert_eq!(rule.advance(Hold, source, at(0)), expected, "{source:?}");
        assert_eq!(rule.engaged(), engaged, "{source:?}");
    }
}

#[test]
fn losing_ac_clears_at_once_and_its_return_sets_again() {
    for lost in [Battery, Ups, Unknown] {
        let mut rule = LidRule::default();
        for (input, source, expected) in [
            (Hold, Ac, Set),
            (PowerChanged, Ac, Leave),
            (PowerChanged, lost, Clear),
            (PowerChanged, lost, Leave),
            (PowerChanged, Ac, Set),
            (Disturbed, lost, Clear),
        ] {
            assert_eq!(rule.advance(input, source, at(0)), expected, "{lost:?}");
        }
    }
}

#[test]
fn a_hold_begun_on_battery_is_covered_once_ac_arrives() {
    let mut rule = LidRule::default();
    assert_eq!(rule.advance(Hold, Battery, at(0)), Leave);
    assert_eq!(rule.advance(PowerChanged, Ac, at(1)), Set);
}

#[test]
fn a_wake_or_display_change_sets_again_only_after_it_settles() {
    let mut rule = LidRule::default();
    rule.advance(Hold, Ac, at(0));
    assert_eq!(rule.deadline(), None);
    assert_eq!(rule.advance(Settled, Ac, at(100)), Leave);
    assert_eq!(rule.advance(Disturbed, Ac, at(100)), Leave);
    assert_eq!(rule.advance(Disturbed, Ac, at(105)), Leave);
    assert_eq!(rule.deadline(), Some(at(120)));
    assert_eq!(rule.advance(Settled, Ac, at(119)), Leave);
    assert_eq!(rule.advance(Settled, Ac, at(120)), Set);
    assert_eq!(rule.deadline(), None);
    assert_eq!(rule.advance(Settled, Ac, at(200)), Leave);
}

#[test]
fn nothing_is_retried_after_a_refusal_until_the_next_hold() {
    let mut rule = LidRule::default();
    rule.advance(Hold, Ac, at(0));
    rule.refused();
    for input in [PowerChanged, Disturbed, Settled] {
        assert_eq!(rule.advance(input, Ac, at(100)), Leave);
    }
    assert_eq!(rule.deadline(), None);
    assert_eq!(rule.advance(Hold, Ac, at(101)), Set);
}
