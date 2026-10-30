//! Source request values and lexical capability checks; no discovered root authority.
use serde::{Deserialize, Serialize};
use std::path::{Component, Path};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceCheckout {
    pub path: String,
    pub repository: String,
    pub name: String,
    pub kind: &'static str,
}

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase")]
pub enum SourceRequest {
    Catalog,
    DirectoryMissing {
        checkout: String,
    },
    List {
        checkout: String,
        path: String,
    },
    Read {
        checkout: String,
        path: String,
        image: bool,
    },
    Write {
        checkout: String,
        path: String,
        content: String,
    },
    Create {
        checkout: String,
        path: String,
        name: String,
        directory: bool,
    },
    Delete {
        checkout: String,
        path: String,
    },
    Open {
        checkout: String,
        path: String,
    },
}

pub fn ordinary_absolute(path: &Path) -> bool {
    path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir))
}

pub fn checkout_at_depth(path: &Path, root: &Path, depth: usize) -> bool {
    path.strip_prefix(root)
        .is_ok_and(|relative| relative.components().count() == depth)
}

pub fn validate_target_request(checkout: &Path, path: &Path) -> Result<(), String> {
    if !ordinary_absolute(path) || !path.starts_with(checkout) {
        return Err("Path is outside source checkout".into());
    }
    Ok(())
}

pub fn validate_target_identity(
    checkout: &Path,
    path: &Path,
    canonical: &Path,
    allow_root: bool,
) -> Result<(), String> {
    if !canonical.starts_with(checkout) || (!allow_root && canonical == checkout) {
        return Err("Protected source root or path outside checkout".into());
    }
    if canonical != path {
        return Err("Source aliases are not supported".into());
    }
    Ok(())
}
