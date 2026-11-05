//! Additive guided creator input values. No task publication or Start authority.
use serde::{Deserialize, Serialize};

pub const RECORD_LIMIT: u64 = 32768;
pub const CAPACITY: usize = 64;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Model {
    pub provider: String,
    pub id: String,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Overrides {
    pub model: Option<Model>,
    pub thinking_level: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub epic_id: String,
    pub idea: String,
    pub task_type: Option<String>,
    pub friction_lookback_sessions: Option<u8>,
    pub planning_overrides: Option<Overrides>,
    #[serde(default)]
    pub autostart_implementation: bool,
    pub implementation_overrides: Option<Overrides>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub version: u8,
    pub id: String,
    pub input: Input,
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn identifier(value: &str, max: usize) -> bool {
    !value.is_empty()
        && value.len() <= max
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-/:@+".contains(&c))
}
impl Request {
    pub fn validate(&self) -> Result<(), String> {
        let input = &self.input;
        let epic = &input.epic_id;
        if self.version != 1
            || !valid_id(&self.id)
            || epic.len() != 5
            || !epic.starts_with('E')
            || !epic[1..].bytes().all(|c| c.is_ascii_digit())
            || input.idea.trim().is_empty()
            || input.idea.len() > 24000
        {
            return Err(
                "Invalid creator version, ID, epicId or idea (maximum 24000 UTF-8 bytes)".into(),
            );
        }
        let category = input.task_type.as_deref().unwrap_or("general");
        let preset = category.strip_prefix(&format!("epic:{epic}:"));
        if !matches!(
            category,
            "general"
                | "friction-scan"
                | "increase-test-coverage"
                | "improve-code-abstraction-refactoring"
                | "improve-documentation"
                | "optimize-ci"
        ) && !preset.is_some_and(|name| {
            !name.is_empty()
                && name.len() <= 80
                && name
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
        }) {
            return Err(
                "Unsupported taskType; choose an existing creator type or epic preset".into(),
            );
        }
        if input
            .friction_lookback_sessions
            .is_some_and(|n| ![5, 10, 20].contains(&n))
            || category == "friction-scan" && input.friction_lookback_sessions.is_none()
        {
            return Err("friction-scan requires lookback 5, 10 or 20".into());
        }
        if input.implementation_overrides.is_some() && !input.autostart_implementation {
            return Err(
                "implementationOverrides requires explicit autostartImplementation: true".into(),
            );
        }
        for selection in [&input.planning_overrides, &input.implementation_overrides]
            .into_iter()
            .flatten()
        {
            if selection
                .model
                .as_ref()
                .is_some_and(|m| !identifier(&m.provider, 128) || !identifier(&m.id, 256))
                || selection
                    .thinking_level
                    .as_ref()
                    .is_some_and(|s| !identifier(s, 64))
            {
                return Err("Invalid model/thinking override".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    fn request(input: Value) -> Result<Request, serde_json::Error> {
        serde_json::from_value(serde_json::json!({"version":1,"id":"a".repeat(32),"input":input}))
    }
    #[test]
    fn defaults_and_independent_overrides_are_strict_data() {
        let default =
            request(serde_json::json!({"epicId":"E0005","idea":"quotes `x` $()\nremain data"}))
                .unwrap();
        assert!(default.validate().is_ok());
        assert!(!default.input.autostart_implementation);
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
            "increase-test-coverage",
            "improve-code-abstraction-refactoring",
            "improve-documentation",
            "optimize-ci",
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
            serde_json::json!({"epicId":"E99999"}),
            serde_json::json!({"taskType":"unknown"}),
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
}
