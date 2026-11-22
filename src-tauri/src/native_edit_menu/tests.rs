use super::*;
#[test]
fn availability_accepts_only_the_selection_flag() {
    let state: Availability = serde_json::from_str(r#"{"selectAll":true}"#).unwrap();
    assert!(state.select_all);
    for invalid in [
        r#"{}"#,
        r#"{"selectAll":"true"}"#,
        r#"{"selectAll":true,"undo":true}"#,
        r#"{"selectAll":true,"clipboard":"text"}"#,
    ] {
        assert!(serde_json::from_str::<Availability>(invalid).is_err());
    }
}
