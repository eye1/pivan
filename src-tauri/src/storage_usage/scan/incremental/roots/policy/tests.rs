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
    assert!(matches!(
        parse_life("## Status: gibberish\n"),
        Life::Unknown
    ));
    assert_eq!(
        parse_life("## Status: ✅ Done\n**Closed at:** 2026-01-01T01:00:00+01:00\n"),
        Life::Closed("1767225600000".into())
    );
    assert_eq!(
        parse_life("## Status: ✅ Done\n**Closed at:** 2026-01-01T00:00:00Z\n"),
        Life::Closed("1767225600000".into())
    );
    p.hint(Life::Active, 40);
    p.hint(Life::Closed("two".into()), 50);
    assert_eq!(p.final_until, Some(50 + FINAL_WINDOW));
}
