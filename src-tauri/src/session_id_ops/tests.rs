use super::*;

#[test]
fn test_rpc_session_registration_and_removal() {
    let state = SessionIdState::default();

    let first = state.register_rpc_session("uuid-1");
    let second = state.register_rpc_session("uuid-2");

    assert_eq!(first, 1);
    assert_eq!(second, 2);
    assert!(state.has_rpc_session(first));
    assert!(state.has_rpc_session(second));

    state.remove_rpc_session("uuid-1");
    assert!(!state.has_rpc_session(first));
    assert!(state.has_rpc_session(second));

    state.remove_rpc_session("missing");
    assert!(state.has_rpc_session(second));
}
