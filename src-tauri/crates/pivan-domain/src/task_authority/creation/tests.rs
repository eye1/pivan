use super::*;
use serde_json::Value;
fn request(input: Value) -> Result<Request, String> {
    Request::decode(serde_json::json!({"version":1,"id":"a".repeat(32),"input":input}))
}
#[test]
fn defaults_and_independent_overrides_are_strict_data() {
    let default =
        request(serde_json::json!({"epicId":"E0005","idea":"quotes `x` $()\nremain data"}))
            .unwrap();
    assert!(default.validate().is_ok());
    assert!(!default.input.autostart_implementation);
    assert_eq!(default.input.slug, None);
    assert_eq!(default.input.brief, None);
    let input = serde_json::json!({"epicId":"E0005","idea":"idea","planningOverrides":{"thinkingLevel":"max"},"autostartImplementation":true,"implementationOverrides":{"model":{"provider":"openai","id":"gpt-6-sol"},"thinkingLevel":"off"}});
    let explicit = request(input).unwrap();
    assert!(explicit.validate().is_ok());
    assert_ne!(
        explicit.input.planning_overrides,
        explicit.input.implementation_overrides
    );
}
#[test]
fn built_in_types_survive_serialized_request_round_trip_without_execution_consent() {
    for category in [
        "general",
        "friction-scan",
        "epic-retrospective",
        "improve-code-abstraction-refactoring",
        "improve-documentation",
        "improve-architectural-guardrails",
        "optimize-ci",
        "remove-dormant-code",
        "dependency-audit",
    ] {
        let mut input = serde_json::json!({"epicId":"E0005","idea":"one investment\n`literal`","taskType":category});
        if category == "friction-scan" {
            input["frictionLookbackSessions"] = serde_json::json!(5);
        }
        let original = request(input).unwrap();
        assert!(original.validate().is_ok(), "{category}");
        let decoded: Request =
            serde_json::from_slice(&serde_json::to_vec(&original).unwrap()).unwrap();
        assert_eq!(decoded, original);
        assert_eq!(decoded.input.task_type.as_deref(), Some(category));
        assert!(!decoded.input.autostart_implementation);
    }
}
#[test]
fn optional_slug_uses_task_folder_syntax_and_bounds() {
    for slug in [
        Value::Null,
        "a".into(),
        "billing-r2".into(),
        "9".repeat(64).into(),
    ] {
        let parsed =
            request(serde_json::json!({"epicId":"E0005","idea":"idea","slug":slug})).unwrap();
        assert_eq!(parsed.validate(), Ok(()));
        assert_eq!(parsed.input.slug.as_deref(), slug.as_str());
        assert_eq!(
            serde_json::to_value(&parsed.input).unwrap().get("slug"),
            slug.as_str().map(|_| &slug)
        );
    }
    for slug in [
        Value::from(""),
        "UPPER".into(),
        "-edge".into(),
        "edge-".into(),
        "double--hyphen".into(),
        "private_value".into(),
        "å".into(),
        "word\n".into(),
        "x".repeat(65).into(),
        42.into(),
    ] {
        let result = request(serde_json::json!({"epicId":"E0005","idea":"idea","slug":slug}))
            .and_then(|parsed| parsed.validate());
        assert_eq!(result, Err(SLUG_ERROR.into()));
    }
}
#[test]
fn optional_brief_has_independent_text_and_utf8_bounds() {
    let idea = "  Keep `billing` literal.\nSecond line.";
    for brief in [
        Value::Null,
        "Keep <billing> readable.".into(),
        "é".repeat(160).into(),
    ] {
        let parsed =
            request(serde_json::json!({"epicId":"E0005","idea":idea,"brief":brief})).unwrap();
        assert_eq!(parsed.validate(), Ok(()));
        assert_eq!(parsed.input.idea, idea);
        assert_eq!(parsed.input.brief.as_deref(), brief.as_str());
        assert_eq!(
            serde_json::to_value(&parsed.input).unwrap().get("brief"),
            brief.as_str().map(|_| &brief)
        );
    }
    for invalid in [
        Value::from(""),
        "\u{2003}".into(),
        "two\nlines".into(),
        "two\u{2028}lines".into(),
        "é".repeat(161).into(),
        42.into(),
    ] {
        let result = request(serde_json::json!({"epicId":"E0005","idea":idea,"brief":invalid}))
            .and_then(|parsed| parsed.validate());
        assert_eq!(result, Err(BRIEF_ERROR.into()));
    }
}
#[test]
fn rejects_invalid_schema_type_preset_and_implicit_execution() {
    for extra in [
        serde_json::json!({"unknown":true}),
        serde_json::json!({"autostartImplementation":1}),
        serde_json::json!({"planningOverrides":{"unknown":true}}),
    ] {
        let mut input = serde_json::json!({"epicId":"E0005","idea":"idea"});
        input
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        assert!(request(input).is_err());
    }
    for extra in [
        serde_json::json!({"idea":" "}),
        serde_json::json!({"taskType":"epic-retrospective","idea":" "}),
        serde_json::json!({"taskType":"epic-retrospective","epicId":"new"}),
        serde_json::json!({"epicId":"E99999"}),
        serde_json::json!({"taskType":"unknown"}),
        serde_json::json!({"taskType":"increase-test-coverage"}),
        serde_json::json!({"taskType":"epic:E0006:foreign"}),
        serde_json::json!({"taskType":"friction-scan"}),
        serde_json::json!({"implementationOverrides":{}}),
        serde_json::json!({"planningOverrides":{"model":{"provider":"bad space","id":"x"}}}),
    ] {
        let mut input = serde_json::json!({"epicId":"E0005","idea":"idea"});
        input
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        assert!(request(input).unwrap().validate().is_err());
    }
    assert!(request(
        serde_json::json!({"epicId":"E0005","idea":"idea","taskType":"epic:E0005:valid-preset"})
    )
    .unwrap()
    .validate()
    .is_ok());
}
