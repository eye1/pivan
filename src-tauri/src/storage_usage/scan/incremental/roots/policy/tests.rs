use super::*;
#[test]
fn final_episode_expires_persists_and_reopen_rearms() {
    let mut p = Policy::default();
    p.hint(Life::Closed("one".into()), 10);
    let until = p.final_until;
    p.hint(Life::Closed("one".into()), 20);
    assert_eq!(p.final_until, until);
    let bytes = serde_json::to_vec(&p).unwrap();
    let mut p: Policy = serde_json::from_slice(&bytes).unwrap();
    p.complete();
    p.hint(Life::Closed("one".into()), 30);
    assert_eq!(p.final_until, None);
    p.hint(Life::Unknown, 31);
    p.hint(Life::Closed("one".into()), 32);
    assert_eq!(p.final_until, None);
    p.hint(Life::Active, 40);
    p.hint(Life::Closed("two".into()), 50);
    assert_eq!(p.final_until, Some(50 + FINAL_WINDOW));
}
