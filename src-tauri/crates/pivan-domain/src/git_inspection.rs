use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum GitRootKind {
    HarnessControl,
    CanonicalClone,
    FeatureWorktree,
}

impl GitRootKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::HarnessControl => "harness-control",
            Self::CanonicalClone => "canonical-clone",
            Self::FeatureWorktree => "feature-worktree",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            Self::HarnessControl => "Harness control root",
            Self::CanonicalClone => "Canonical clone",
            Self::FeatureWorktree => "Feature worktree",
        }
    }
}

#[derive(Clone, Debug)]
pub struct GitRepoCandidate {
    pub repo_root: PathBuf,
    pub display_name: String,
    pub root_kind: GitRootKind,
    pub repo_name: Option<String>,
    pub worktree_name: Option<String>,
    pub display_prefix: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangedFile {
    pub path: String,
    pub repo_relative_path: String,
    pub status: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub repo_root: String,
    pub display_name: String,
    pub root_kind: String,
    pub root_kind_label: String,
    pub repo_name: Option<String>,
    pub worktree_name: Option<String>,
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead_by: Option<u32>,
    pub behind_by: Option<u32>,
    pub files: Vec<GitChangedFile>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum GitImagePreview {
    Image {
        source: &'static str,
        mime: &'static str,
        data: String,
    },
    Fallback {
        reason: &'static str,
        message: String,
    },
}

pub fn fallback(reason: &'static str, message: impl Into<String>) -> GitImagePreview {
    GitImagePreview::Fallback {
        reason,
        message: message.into(),
    }
}

pub fn git_text_content(bytes: Vec<u8>) -> Result<String, String> {
    if bytes.contains(&0) {
        return Err("Unsupported binary Git preview".into());
    }
    String::from_utf8(bytes).map_err(|_e| "Unsupported binary Git preview".into())
}

pub fn repo_sort_key(status: &GitRepoStatus) -> String {
    Path::new(&status.repo_root)
        .file_name()
        .map(|name| name.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| status.repo_root.to_lowercase())
}

pub fn normalize_git_hub_remote(remote: &str) -> Option<String> {
    let trimmed = remote.trim().trim_end_matches(".git");
    for prefix in [
        "git@github.com:",
        "ssh://git@github.com/",
        "https://github.com/",
        "http://github.com/",
    ] {
        if let Some(path) = trimmed.strip_prefix(prefix) {
            return Some(format!("https://github.com/{path}"));
        }
    }
    None
}

pub fn parse_git_status_line(
    repo_root: &Path,
    line: &str,
    display_prefix: Option<&str>,
) -> Result<Vec<GitChangedFile>, String> {
    if line.len() < 4 {
        return Ok(Vec::new());
    }
    let (Some(status), Some(raw_path)) = (line.get(..2), line.get(3..)) else {
        return Ok(Vec::new());
    };
    let status = status.trim().to_string();
    let raw_path = raw_path.trim();
    let repo_relative_path = raw_path
        .split(" -> ")
        .last()
        .unwrap_or(raw_path)
        .trim_end_matches('/')
        .to_string();
    let full_path = repo_root.join(&repo_relative_path);
    let display_path = match display_prefix {
        Some(prefix) if !prefix.is_empty() => format!("{prefix}/{repo_relative_path}"),
        _ => repo_relative_path,
    };
    Ok(vec![GitChangedFile {
        path: full_path.display().to_string(),
        repo_relative_path: display_path,
        status,
    }])
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct BranchHeader {
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead_by: Option<u32>,
    pub behind_by: Option<u32>,
    pub unborn: bool,
}

pub fn parse_branch_header(line: &str) -> Option<BranchHeader> {
    let header = line.strip_prefix("## ")?;
    if header == "HEAD (no branch)" {
        return Some(BranchHeader::default());
    }
    let (header, unborn) = match header.strip_prefix("No commits yet on ") {
        Some(rest) => (rest, true),
        None => (header, false),
    };
    let (names, tracking) = match header.split_once(" [") {
        Some((names, tracking)) => (names, tracking.strip_suffix(']')?),
        None => (header, ""),
    };
    let (branch, upstream) = match names.split_once("...") {
        Some((branch, upstream)) => (branch, Some(upstream)),
        None => (names, None),
    };
    if branch.is_empty() || branch.contains(' ') {
        return None;
    }
    let mut parsed = BranchHeader {
        branch: Some(branch.to_string()),
        unborn,
        ..BranchHeader::default()
    };
    if tracking == "gone" {
        return Some(parsed);
    }
    parsed.upstream = upstream.map(str::to_string);
    if parsed.upstream.is_some() {
        let (mut ahead, mut behind) = (0, 0);
        for part in tracking.split(", ").filter(|part| !part.is_empty()) {
            match part.split_once(' ')? {
                ("ahead", count) => ahead = count.parse().ok()?,
                ("behind", count) => behind = count.parse().ok()?,
                _ => return None,
            }
        }
        parsed.ahead_by = Some(ahead);
        parsed.behind_by = Some(behind);
    }
    Some(parsed)
}

#[cfg(test)]
mod tests;
