use super::*;

#[test]
fn competing_launches_get_one_lease_and_every_exit_frees_it() {
    let slots = Arc::new(Slots::default());
    assert!(slots.admit("/w", "E0005").is_err());
    assert!(slots.request("/w", "E0005", false));
    assert!(slots.request("/w", "E0005", true));
    assert_eq!(slots.requested("/w"), [("E0005".to_owned(), true)]);
    let lease = slots.admit("/w", "E0005").unwrap();
    assert!(slots.admit("/w", "E0005").is_err());
    assert!(!slots.request("/w", "E0005", false));
    assert!(slots.requested("/w").is_empty());
    slots.withdraw("/w", "E0005");
    assert!(!slots.request("/w", "E0005", false));
    drop(lease);
    assert!(slots.request("/w", "E0005", false));
    slots.withdraw("/w", "E0005");
    assert!(slots.requested("/w").is_empty());
    assert!(slots.request("/w", "E0006", false));
    assert!(slots.request("/other", "E0006", false));
}
