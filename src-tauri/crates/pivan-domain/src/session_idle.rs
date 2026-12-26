use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Planning,
    Implementation,
    Review,
    Friction,
}

impl Role {
    pub fn is_side_session(self) -> bool {
        matches!(self, Self::Review | Self::Friction)
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Planning => "planning",
            Self::Implementation => "implementation",
            Self::Review => "review",
            Self::Friction => "friction",
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    #[serde(default)]
    pub task: String,
    pub task_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creator_request_id: Option<String>,
    pub session_id: String,
    pub role: Role,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payload {
    pub lane: Option<String>,
    pub ended_with: String,
    pub last_response: String,
    pub truncated: bool,
    pub transcript: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recorded_facts: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct IdleEvent {
    pub version: u8,
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    pub time: String,
    pub source: Source,
    pub payload: Payload,
}
