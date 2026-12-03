use super::*;

#[test]
fn system_unknown_and_non_apple_event_termination_bypass() {
    let class = u32::from_be_bytes(*b"aevt");
    let quit = u32::from_be_bytes(*b"quit");
    assert!(is_user_terminate(class, quit, 0));
    for reason in [*b"quia", *b"shut", *b"rest", *b"logo", *b"rlgo", *b"????"] {
        assert!(!is_user_terminate(class, quit, u32::from_be_bytes(reason)));
    }
    assert!(!is_user_terminate(0, 0, 0));
    assert!(!is_user_terminate(class, 0, 0));
    assert!(!is_user_terminate(class, quit, u32::MAX));
}

#[test]
fn all_user_sources_ask() {
    for source in [Source::Menu, Source::Dock, Source::CloseButton] {
        assert_eq!(State::default().request(source, true), Decision::Ask(1));
    }
}

#[test]
fn repeat_quit_confirms_but_repeat_close_is_ignored() {
    let mut state = State::default();
    state.request(Source::CloseButton, true);
    assert_eq!(state.request(Source::CloseButton, true), Decision::Ignore);
    assert_eq!(state.request(Source::Menu, true), Decision::Exit);
    let mut state = State::default();
    state.request(Source::Menu, true);
    assert_eq!(state.request(Source::Dock, true), Decision::Exit);
}

#[test]
fn cancel_resets_and_old_responses_and_timers_cannot_exit() {
    let mut state = State::default();
    state.request(Source::Menu, true);
    assert!(!state.resolve(1, "cancel"));
    assert_eq!(state.request(Source::Menu, true), Decision::Ask(2));
    assert!(!state.resolve(1, "confirm"));
    assert!(!state.timeout(1));
    assert!(state.resolve(2, "confirm"));
    assert_eq!(state.request(Source::Menu, true), Decision::Exit);
}

#[test]
fn only_unacknowledged_current_request_times_out() {
    let mut state = State::default();
    state.request(Source::Menu, true);
    assert!(!state.timeout(2));
    state.resolve(1, "acknowledge");
    assert!(!state.timeout(1));
    state.resolve(1, "cancel");
    state.request(Source::Menu, true);
    assert!(state.timeout(2));
}

#[test]
fn missing_window_exits_immediately() {
    assert_eq!(
        State::default().request(Source::Menu, false),
        Decision::Exit
    );
}
