use pivan_domain::git_inspection::{
    git_text_content, normalize_git_hub_remote, parse_branch_header, parse_git_status_line,
    repo_sort_key, BranchHeader, GitImagePreview, GitRepoCandidate, GitRepoStatus, GitRootKind,
};
use std::path::{Path, PathBuf};

pub trait GitCatalog {
    fn discover(&self, workspace: &Path) -> Result<Vec<GitRepoCandidate>, String>;
    fn scan(
        &self,
        candidates: &[GitRepoCandidate],
        include_clean: bool,
    ) -> Result<Vec<GitRepoStatus>, String>;
}

pub fn list_changes(
    catalog: &impl GitCatalog,
    workspace: &Path,
    include_clean: bool,
) -> Result<Vec<GitRepoStatus>, String> {
    let candidates = catalog.discover(workspace)?;
    let mut statuses = catalog.scan(&candidates, include_clean)?;
    statuses.sort_by_key(repo_sort_key);
    Ok(statuses)
}

pub trait GitStatusRead {
    fn branch_status(&self, root: &Path) -> Result<String, String>;
    fn branch(&self, root: &Path) -> Result<Option<String>, String>;
    fn upstream(&self, root: &Path) -> Option<String>;
    fn ahead_behind(&self, root: &Path) -> Result<(Option<u32>, Option<u32>), String>;
}

pub fn inspect_candidate(
    reader: &impl GitStatusRead,
    candidate: &GitRepoCandidate,
    include_clean: bool,
) -> Result<Option<GitRepoStatus>, String> {
    let result = build_status(reader, candidate);
    if include_clean {
        return result.map(Some).map_err(|error| {
            format!(
                "Git status unavailable for {}: {error}",
                candidate.repo_root.display()
            )
        });
    }
    Ok(changed_status_if_readable(result, &candidate.root_kind))
}

fn changed_status_if_readable(
    result: Result<GitRepoStatus, String>,
    root_kind: &GitRootKind,
) -> Option<GitRepoStatus> {
    let status = result.ok()?;
    let has_divergence = matches!(root_kind, GitRootKind::HarnessControl)
        && (status.ahead_by.unwrap_or(0) > 0 || status.behind_by.unwrap_or(0) > 0);
    (!status.files.is_empty() || has_divergence).then_some(status)
}

fn build_status(
    reader: &impl GitStatusRead,
    candidate: &GitRepoCandidate,
) -> Result<GitRepoStatus, String> {
    let output = reader.branch_status(&candidate.repo_root)?;
    let mut lines = output.lines();
    let header = match lines.next().and_then(parse_branch_header) {
        Some(header) if !header.unborn => header,
        _ => separate_branch_queries(reader, &candidate.repo_root)?,
    };
    let BranchHeader {
        branch,
        upstream,
        ahead_by,
        behind_by,
        ..
    } = header;
    let mut files = Vec::new();
    for line in lines {
        files.extend(parse_git_status_line(
            &candidate.repo_root,
            line,
            candidate.display_prefix.as_deref(),
        )?);
    }
    Ok(GitRepoStatus {
        repo_root: candidate.repo_root.display().to_string(),
        display_name: candidate.display_name.clone(),
        root_kind: candidate.root_kind.as_str().to_string(),
        root_kind_label: candidate.root_kind.label().to_string(),
        repo_name: candidate.repo_name.clone(),
        worktree_name: candidate.worktree_name.clone(),
        branch,
        upstream,
        ahead_by,
        behind_by,
        files,
    })
}

fn separate_branch_queries(
    reader: &impl GitStatusRead,
    root: &Path,
) -> Result<BranchHeader, String> {
    let branch = reader.branch(root)?;
    let upstream = reader.upstream(root);
    let (ahead_by, behind_by) = match upstream.as_deref() {
        Some(_) => reader.ahead_behind(root).unwrap_or((None, None)),
        None => (None, None),
    };
    Ok(BranchHeader {
        branch,
        upstream,
        ahead_by,
        behind_by,
        unborn: false,
    })
}

pub trait GitPaths {
    fn admit(&self, requested: &str) -> Result<PathBuf, String>;
    fn root(&self, path: &Path) -> Result<Option<PathBuf>, String>;
}

pub trait GitDiffRead: GitPaths {
    fn canonical_root(&self, root: PathBuf) -> PathBuf;
    fn head_bytes(&self, root: &Path, file: &Path, spec: &str) -> Result<Option<Vec<u8>>, String>;
    fn regular_file(&self, file: &Path) -> bool;
    fn directory(&self, file: &Path) -> bool;
    fn size(&self, file: &Path) -> u64;
    fn bytes(&self, file: &Path) -> Result<Vec<u8>, String>;
    fn origin(&self, root: &Path) -> Result<String, String>;
    fn branch(&self, root: &Path) -> Result<Option<String>, String>;
}

pub fn read_head(reader: &impl GitDiffRead, path: &str) -> Result<Option<String>, String> {
    let file = reader.admit(path)?;
    let root = match reader.root(&file)? {
        Some(root) => reader.canonical_root(root),
        None => return Ok(None),
    };
    let relative = relative_path(&file, &root)?;
    reader
        .head_bytes(&root, &file, &format!("HEAD:{relative}"))?
        .map(git_text_content)
        .transpose()
}

pub fn read_working_tree(
    reader: &impl GitDiffRead,
    path: &str,
    max_size: u64,
) -> Result<String, String> {
    let file = reader.admit(path)?;
    if reader.root(&file)?.is_none() {
        return Err(format!(
            "No git repository found for diff path: {}",
            file.display()
        ));
    }
    if !reader.regular_file(&file) {
        return Err(format!("Not a file: {}", file.display()));
    }
    let size = reader.size(&file);
    if size > max_size {
        return Err(format!(
            "File too large to open ({} MB)",
            size / 1024 / 1024
        ));
    }
    git_text_content(reader.bytes(&file)?)
}

pub fn github_url(reader: &impl GitDiffRead, path: &str) -> Result<Option<String>, String> {
    let target = reader.admit(path)?;
    let Some(root) = reader.root(&target)? else {
        return Ok(None);
    };
    let Ok(remote) = reader.origin(&root) else {
        return Ok(None);
    };
    let Some(base) = normalize_git_hub_remote(remote.trim()) else {
        return Ok(None);
    };
    let branch = reader
        .branch(&root)
        .ok()
        .flatten()
        .unwrap_or_else(|| "main".into());
    let relative = relative_path(&target, &root)?.replace('\\', "/");
    if relative.is_empty() {
        return Ok(Some(format!("{base}/tree/{branch}")));
    }
    let mode = if reader.directory(&target) {
        "tree"
    } else {
        "blob"
    };
    Ok(Some(format!("{base}/{mode}/{branch}/{relative}")))
}

fn relative_path(file: &Path, root: &Path) -> Result<String, String> {
    file.strip_prefix(root)
        .map(|path| path.to_string_lossy().to_string())
        .map_err(|err| {
            format!(
                "Failed to resolve repo-relative path {}: {}",
                file.display(),
                err
            )
        })
}

pub enum ImageBytes {
    Bytes(Vec<u8>),
    Fallback(GitImagePreview),
}
pub trait GitImageRead: GitPaths {
    fn working_image(&self, file: &Path) -> Result<Option<ImageBytes>, String>;
    fn head_image(&self, file: &Path, root: &Path) -> Result<ImageBytes, String>;
    fn render(&self, bytes: &[u8], source: &'static str) -> GitImagePreview;
}

pub fn read_image(reader: &impl GitImageRead, path: &str) -> Result<GitImagePreview, String> {
    let file = reader.admit(path)?;
    let root = reader
        .root(&file)?
        .ok_or("No Git repository found for image preview")?;
    let (result, source) = match reader.working_image(&file)? {
        Some(result) => (result, "working-tree"),
        None => (reader.head_image(&file, &root)?, "head"),
    };
    Ok(match result {
        ImageBytes::Bytes(bytes) => reader.render(&bytes, source),
        ImageBytes::Fallback(preview) => preview,
    })
}

#[cfg(test)]
mod tests;
