use pivan_domain::{
    task::identity,
    task_authority::{Receipt, RETENTION_SECONDS},
};
use std::path::{Path, PathBuf};

pub struct Origin<'a> {
    pub origin: &'a str,
    pub workspace: &'a Path,
    pub created_at: u64,
}

pub trait PublicationRead {
    fn observed_seconds(&self) -> u64;
    fn historical_path(&self, workspace: &Path, path: &str) -> Result<String, &'static str>;
    fn canonical_task(&self, task: &Path) -> Result<PathBuf, &'static str>;
    fn verify_commit(&self, workspace: &Path, commit: &str) -> Result<(), &'static str>;
    fn verify_checklist(&self, workspace: &Path, receipt: &Receipt) -> Result<(), &'static str>;
}

pub fn validate(
    source: &impl PublicationRead,
    origin: Origin<'_>,
    receipt: &Receipt,
    selected_workspace: &Path,
) -> Result<Receipt, &'static str> {
    if receipt.schema_version != 1 || receipt.kind != "task-created" {
        return Err("invalid-schema");
    }
    if receipt.origin != origin.origin
        || receipt.workspace_root != origin.workspace
        || selected_workspace != origin.workspace
    {
        return Err("invalid-origin");
    }
    if receipt.sequence == 0
        || receipt.sequence > 9_007_199_254_740_991
        || receipt.published_at < origin.created_at
        || receipt.published_at > source.observed_seconds() + 60
        || source
            .observed_seconds()
            .saturating_sub(receipt.published_at)
            > RETENTION_SECONDS
    {
        return Err("stale-receipt");
    }
    let canonical_task_path = if identity::valid_task_id(&receipt.task_id) {
        receipt.task_path.clone()
    } else {
        source.historical_path(selected_workspace, &receipt.task_path)?
    };
    let canonical_parts: Vec<_> = canonical_task_path.split('/').collect();
    let parts: Vec<_> = receipt.task_path.split('/').collect();
    let (task_part, canonical_task_part) = match (parts.as_slice(), canonical_parts.as_slice()) {
        ([p0, p1, p2], [_, _, c2])
            if *p0 == "epics"
                && p1.starts_with('E')
                && p2.starts_with(&format!("{}-", receipt.task_id))
                && identity::task_parts(c2).is_some()
                && parts
                    .iter()
                    .all(|p| !p.is_empty() && *p != "." && *p != ".." && !p.contains('\\')) =>
        {
            (p2, *c2)
        }
        _ => return Err("invalid-task-path"),
    };
    let _ = task_part;
    let task = origin.workspace.join(&canonical_task_path);
    let canonical = source.canonical_task(&task)?;
    if canonical != task || !canonical.starts_with(origin.workspace) {
        return Err("outside-workspace");
    }
    if !matches!(receipt.commit.len(), 40 | 64)
        || !receipt.commit.bytes().all(|b| b.is_ascii_hexdigit())
        || receipt.event_id != receipt.commit
    {
        return Err("invalid-publication");
    }
    source.verify_commit(origin.workspace, &receipt.commit)?;
    source.verify_checklist(origin.workspace, receipt)?;
    let mut projected = receipt.clone();
    projected.task_id = canonical_task_part
        .split_once('-')
        .ok_or("invalid-task-path")?
        .0
        .to_owned();
    projected.task_path = canonical_task_path;
    Ok(projected)
}
