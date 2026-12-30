use super::*;

#[test]
fn competing_launches_get_one_lease_and_every_exit_frees_it() {
    let slots = Arc::new(Slots::default());
    assert!(slots.admit("/w", "E0005").is_err());
    assert!(slots.request("/w", "E0005"));
    assert!(slots.request("/w", "E0005"));
    assert_eq!(slots.requested("/w"), ["E0005"]);
    let lease = slots.admit("/w", "E0005").unwrap();
    assert!(slots.admit("/w", "E0005").is_err());
    assert!(!slots.request("/w", "E0005"));
    assert!(slots.requested("/w").is_empty());
    slots.withdraw("/w", "E0005");
    assert!(!slots.request("/w", "E0005"));
    drop(lease);
    assert!(slots.request("/w", "E0005"));
    slots.withdraw("/w", "E0005");
    assert!(slots.requested("/w").is_empty());
    assert!(slots.request("/w", "E0006"));
    assert!(slots.request("/other", "E0006"));
    let lease = slots.admit("/w", "E0006").unwrap();
    slots.withdraw_all();
    assert!(slots.requested("/other").is_empty());
    assert!(!slots.request("/w", "E0006"));
    drop(lease);
}

#[test]
fn a_resumed_conversation_takes_a_free_or_requested_place() {
    let slots = Arc::new(Slots::default());
    let mut free = slots.resume("/w", "E0005").unwrap();
    assert!(slots.resume("/w", "E0005").is_none());
    free.keep();
    drop(free);
    assert!(slots.requested("/w").is_empty());

    assert!(slots.request("/w", "E0005"));
    let failed = slots.resume("/w", "E0005").unwrap();
    assert!(slots.requested("/w").is_empty());
    drop(failed);
    assert_eq!(
        slots.requested("/w"),
        ["E0005"],
        "the launch is still wanted"
    );

    let mut live = slots.resume("/w", "E0005").unwrap();
    live.keep();
    drop(live);
    assert!(slots.requested("/w").is_empty());
}
