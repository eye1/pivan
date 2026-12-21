use super::*;

fn settings(id: &str, level: &str) -> Settings {
    Settings {
        model: StartModel {
            provider: "fixture".into(),
            id: id.into(),
        },
        level: level.into(),
    }
}

#[test]
fn a_lost_ack_distinguishes_the_requested_original_partial_and_unavailable_settings() {
    let prior = settings("original", "off");
    let selection = StartSelection {
        model: Some(settings("target", "high").model),
        thinking_level: Some("high".into()),
    };
    for (state, expected) in [
        (Some(settings("target", "high")), "switched"),
        (Some(settings("original", "off")), "unchanged"),
        (Some(settings("target", "off")), "unknown"),
        (None, "unknown"),
    ] {
        assert_eq!(reported_state(state.as_ref(), &prior, &selection), expected);
    }
    let level_only = StartSelection {
        model: None,
        thinking_level: Some("high".into()),
    };
    assert_eq!(
        reported_state(Some(&settings("target", "high")), &prior, &level_only),
        "unknown"
    );
    assert_eq!(
        reported_state(Some(&settings("original", "high")), &prior, &level_only),
        "switched"
    );
}

#[test]
fn read_back_requires_the_exact_transcript_and_valid_settings() {
    let response = json!({"data":{"sessionFile":"/old.jsonl","model":{"provider":"fixture","id":"chosen"},"thinkingLevel":"high"}});
    assert!(Settings::read(&response, "/new.jsonl").is_none());
    let read = Settings::read(&response, "/old.jsonl").unwrap();
    assert_eq!(
        read.receipt(),
        json!({"model":"fixture/chosen","thinkingLevel":"high"})
    );
}
