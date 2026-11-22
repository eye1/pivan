use super::*;

#[test]
fn saved_user_messages_count_records_not_content_fields_or_origin() {
    let mut projection = UserMessageProjection::default();
    for line in [
        r#"{"type":"session","id":"saved","version":3}"#,
        r#"{"type":"message","id":"initial","message":{"role":"user","content":"same"}}"#,
        r#"{"type":"message","id":"image","parentId":"other-branch","message":{"role":"user","content":[{"type":"image","data":"ignored"}]}}"#,
        r#"{"type":"message","id":"questionnaire","message":{"role":"user","content":[{"type":"text","text":"Questionnaire answers: a b"},{"type":"text","text":"comment"}]}}"#,
        r#"{"type":"message","id":"automated","message":{"role":"user","content":"same"}}"#,
        r#"{"type":"message","id":"automated","message":{"role":"user","content":"same"}}"#,
        r#"{"type":"message","id":"empty","message":{"role":"user","content":[]}}"#,
        r#"{"type":"message","id":"a","message":{"role":"assistant"}}"#,
        r#"{"type":"message","id":"t","message":{"role":"toolResult"}}"#,
        r#"{"type":"message","id":"t2","message":{"role":"tool_result"}}"#,
        r#"{"type":"message","id":"s","message":{"role":"system"}}"#,
        r#"{"type":"custom","id":"control","message":"answer without user record"}"#,
        r#"{"type":"compaction","id":"c"}"#,
    ] {
        assert_eq!(projection.observe(line.as_bytes()), Some(()));
    }
    assert_eq!(projection.count(), 5);
    for line in [
        r#"{"type":"message","id":"missing"}"#,
        r#"{"type":"message","id":"missing","message":{}}"#,
        r#"{"type":"message","id":"bad","message":{"role":5}}"#,
        r#"{"type":"message","id":"bad","message":{"role":""}}"#,
        r#"{"type":"message","id":" ","message":{"role":"user"}}"#,
    ] {
        assert!(projection.observe(line.as_bytes()).is_none());
    }
}

#[test]
fn structural_count_includes_retained_branches_and_deduplicates_ids() {
    let mut projection = CompactionProjection::default();
    for line in [
        r#"{"type":"session","id":"saved","version":3}"#,
        r#"{"type":"message","id":"m","message":{"content":"compaction failed"}}"#,
        r#"{"type":"compaction","id":"a","parentId":"m","summary":"manual","firstKeptEntryId":"m","tokensBefore":10}"#,
        r#"{"type":"compaction","id":"b","parentId":"other-branch","summary":"auto","firstKeptEntryId":"m","tokensBefore":20}"#,
        r#"{"type":"compaction","id":"a","summary":"manual","firstKeptEntryId":"m","tokensBefore":10}"#,
    ] {
        assert_eq!(projection.observe(line.as_bytes(), "saved"), Some(()));
    }
    assert_eq!(projection.count(), Some(2));
}

#[test]
fn rejects_foreign_unsupported_and_incomplete_records() {
    for line in [
        r#"{"type":"session","id":"foreign","version":3}"#,
        r#"{"type":"session","id":"saved","version":4}"#,
        r#"{"type":"message","id":"m"}"#,
        "{}",
        "null",
        "{",
    ] {
        assert!(CompactionProjection::default()
            .observe(line.as_bytes(), "saved")
            .is_none());
    }
    let mut projection = CompactionProjection::default();
    assert_eq!(projection.count(), None);
    projection
        .observe(br#"{"type":"session","id":"saved","version":3}"#, "saved")
        .unwrap();
    assert_eq!(projection.count(), Some(0));
    assert!(projection
        .observe(br#"{"type":"compaction","id":"a"}"#, "saved")
        .is_none());
}
