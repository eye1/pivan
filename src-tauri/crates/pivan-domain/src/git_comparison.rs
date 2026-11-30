//! Additive read-only comparison wire values; never permissions or mergeability proof.
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullLookup {
    pub oid: String,
    pub has_next_page: bool,
    pub pulls: Vec<Pull>,
}

#[derive(Deserialize)]
pub struct PullRepository {
    pub full_name: String,
}
#[derive(Deserialize)]
pub struct PullEndpoint {
    #[serde(rename = "ref")]
    pub reference: String,
    pub sha: String,
    pub repo: Option<PullRepository>,
}
#[derive(Deserialize)]
pub struct Pull {
    pub number: u64,
    pub head: PullEndpoint,
    pub base: PullEndpoint,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonEntry {
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    pub scope: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonTarget {
    pub repository: String,
    pub reference: String,
    pub source: String,
    pub confirmed: bool,
    pub sha: String,
    pub merge_base: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitComparison {
    pub root: String,
    pub branch: String,
    pub head: String,
    pub target: Option<ComparisonTarget>,
    pub metadata_paths: Vec<String>,
    pub branch_error: Option<String>,
    pub branch_entries: Vec<ComparisonEntry>,
    pub local_entries: Vec<ComparisonEntry>,
    pub branch_limited: bool,
    pub local_limited: bool,
    pub observed_at: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonContent {
    pub original: Option<String>,
    pub modified: Option<String>,
    pub notice: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<crate::git_inspection::GitImagePreview>,
}
