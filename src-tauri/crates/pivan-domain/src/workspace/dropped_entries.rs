use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Resolution {
    Replace,
    KeepBoth,
    Skip,
}

#[derive(Deserialize)]
pub struct DroppedEntry {
    pub source: String,
    pub resolution: Option<Resolution>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct DropResult {
    pub source: String,
    #[serde(flatten)]
    pub outcome: DropOutcome,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum DropOutcome {
    Moved { destination: String },
    Copied { destination: String },
    Skipped,
    Conflict { destination: String },
    Failed { reason: String },
}
