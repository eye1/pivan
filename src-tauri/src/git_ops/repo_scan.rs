use super::reject_redirected_git_environment;
use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};
use pivan_application::git_inspection::{self, GitCatalog, GitStatusRead};
use pivan_domain::git_inspection::{GitRepoCandidate, GitRepoStatus, GitRootKind};
use rayon::prelude::*;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub(super) struct NativeCatalog {
    pub repositories: Option<PathBuf>,
    pub worktrees: Option<PathBuf>,
}

impl GitCatalog for NativeCatalog {
    fn discover(&self, workspace: &Path) -> Result<Vec<GitRepoCandidate>, String> {
        let workspace = workspace
            .canonicalize()
            .unwrap_or_else(|_| workspace.to_path_buf());
        discover_git_repo_candidates(
            &workspace,
            self.repositories.as_deref(),
            self.worktrees.as_deref(),
        )
    }

    fn scan(
        &self,
        candidates: &[GitRepoCandidate],
        include_clean: bool,
    ) -> Result<Vec<GitRepoStatus>, String> {
        git_scan_pool()?.install(|| {
            candidates
                .par_iter()
                .filter_map(|candidate| {
                    git_inspection::inspect_candidate(self, candidate, include_clean).transpose()
                })
                .collect()
        })
    }
}

impl GitStatusRead for NativeCatalog {
    fn branch_status(&self, root: &Path) -> Result<String, String> {
        run_git_query(
            root,
            [
                "status",
                "--porcelain=v1",
                "--branch",
                "--untracked-files=all",
            ],
        )
    }
    fn branch(&self, root: &Path) -> Result<Option<String>, String> {
        query_branch(root)
    }
    fn upstream(&self, root: &Path) -> Option<String> {
        query_upstream(root)
    }
    fn ahead_behind(&self, root: &Path) -> Result<(Option<u32>, Option<u32>), String> {
        query_ahead_behind(root)
    }
}

fn git_scan_pool() -> Result<&'static rayon::ThreadPool, String> {
    static POOL: OnceLock<Result<rayon::ThreadPool, String>> = OnceLock::new();
    POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(8)
            .build()
            .map_err(|err| format!("Failed to build git scan thread pool: {err}"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

pub(super) fn scan_git_status_from_root(
    workspace_root: &Path,
    include_clean: bool,
) -> Result<Vec<GitRepoStatus>, String> {
    git_inspection::list_changes(
        &NativeCatalog {
            repositories: pivan_repositories_root(),
            worktrees: pivan_worktrees_root(),
        },
        workspace_root,
        include_clean,
    )
}

pub(super) fn discover_git_repo_candidates(
    workspace_root: &Path,
    repositories_root: Option<&Path>,
    worktrees_root: Option<&Path>,
) -> Result<Vec<GitRepoCandidate>, String> {
    let mut candidates = Vec::new();
    let mut seen_roots = HashSet::new();

    if let Some(workspace_repo_root) = enclosing_git_root(workspace_root) {
        push_candidate(
            &mut candidates,
            &mut seen_roots,
            GitRepoCandidate {
                repo_root: workspace_repo_root,
                display_name: workspace_root
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_else(|| "workspace".to_string()),
                root_kind: GitRootKind::HarnessControl,
                repo_name: workspace_root
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string()),
                worktree_name: None,
                display_prefix: None,
            },
        );
    }

    if let Some(repositories_root) = repositories_root.filter(|root| root.is_dir()) {
        for entry in read_sorted_dirs(repositories_root)? {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            discover_direct_repo_candidate(
                &path,
                &name,
                GitRootKind::CanonicalClone,
                &mut candidates,
                &mut seen_roots,
            );
        }
    }

    let legacy_worktrees_root = workspace_root.join("repos/_worktrees");
    if legacy_worktrees_root.is_dir() {
        discover_worktree_candidates(&legacy_worktrees_root, &mut candidates, &mut seen_roots)?;
    }

    if let Some(app_worktrees_root) = worktrees_root {
        discover_worktree_candidates(app_worktrees_root, &mut candidates, &mut seen_roots)?;
    }

    Ok(candidates)
}

fn discover_direct_repo_candidate(
    path: &Path,
    name: &str,
    root_kind: GitRootKind,
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
) {
    let Some(repo_root) = git_entry_root(path) else {
        return;
    };
    push_candidate(
        candidates,
        seen_roots,
        GitRepoCandidate {
            repo_root,
            display_name: name.to_string(),
            root_kind,
            repo_name: Some(name.to_string()),
            worktree_name: None,
            display_prefix: Some(name.to_string()),
        },
    );
}

fn discover_worktree_candidates(
    worktrees_root: &Path,
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
) -> Result<(), String> {
    if !worktrees_root.is_dir() {
        return Ok(());
    }

    for repo_entry in read_sorted_dirs(worktrees_root)? {
        let repo_name = repo_entry.file_name().to_string_lossy().to_string();
        for worktree_entry in read_sorted_dirs(&repo_entry.path())? {
            let worktree_path = worktree_entry.path();
            let worktree_name = worktree_entry.file_name().to_string_lossy().to_string();
            let Some(repo_root) = git_entry_root(&worktree_path) else {
                continue;
            };
            push_candidate(
                candidates,
                seen_roots,
                GitRepoCandidate {
                    repo_root,
                    display_name: format!("{repo_name} / {worktree_name}"),
                    root_kind: GitRootKind::FeatureWorktree,
                    repo_name: Some(repo_name.clone()),
                    worktree_name: Some(worktree_name.clone()),
                    display_prefix: Some(format!("{repo_name}/{worktree_name}")),
                },
            );
        }
    }

    Ok(())
}

fn push_candidate(
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
    candidate: GitRepoCandidate,
) {
    let canonical = candidate
        .repo_root
        .canonicalize()
        .unwrap_or_else(|_| candidate.repo_root.clone());
    if seen_roots.insert(canonical) {
        candidates.push(candidate);
    }
}

pub(super) fn read_sorted_dirs(path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let mut entries = fs::read_dir(path)
        .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?;
    entries.retain(|entry| entry.path().is_dir());
    entries.sort_by_key(|entry| entry.file_name());
    Ok(entries)
}

pub(super) fn enclosing_git_root(path: &Path) -> Option<PathBuf> {
    for directory in path.ancestors() {
        let entry = directory.join(".git");
        if fs::metadata(&entry).is_err() {
            continue;
        }
        if let Some(root) = git_entry_root(directory) {
            return Some(root);
        }
        if entry.is_file() {
            return None;
        }
    }
    None
}

pub(super) fn git_entry_root(path: &Path) -> Option<PathBuf> {
    use std::os::unix::fs::MetadataExt;
    let entry = path.join(".git");
    let metadata = fs::metadata(&entry).ok()?;
    let git_dir = if metadata.is_dir() {
        entry
    } else {
        let text = fs::read_to_string(&entry).ok()?;
        let target = text
            .strip_prefix("gitdir: ")?
            .trim_end_matches(['\n', '\r']);
        path.join(target)
    };
    let common = match fs::read_to_string(git_dir.join("commondir")) {
        Ok(relative) => git_dir.join(relative.trim_end_matches(['\n', '\r'])),
        Err(_) => git_dir.clone(),
    };
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let head = head.trim_end();
    let valid_head = head.starts_with("ref: refs/")
        || (matches!(head.len(), 40 | 64) && head.bytes().all(|byte| byte.is_ascii_hexdigit()));
    let owner = unsafe { libc::geteuid() };
    let owned = |candidate: &Path| fs::metadata(candidate).is_ok_and(|info| info.uid() == owner);
    (valid_head
        && common.join("objects").is_dir()
        && common.join("refs").is_dir()
        && owned(path)
        && owned(&git_dir))
    .then(|| path.canonicalize().ok())
    .flatten()
}

fn run_git_query<const N: usize>(repo_root: &Path, args: [&str; N]) -> Result<String, String> {
    reject_redirected_git_environment()?;
    let output = crate::managed_git_tools::direct_query()?
        .arg("-C")
        .arg(repo_root)
        .args(args)
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;
    if !output.status.success() {
        return Err(format!(
            "Git command failed in {}: {}",
            repo_root.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn query_branch(repo_root: &Path) -> Result<Option<String>, String> {
    let branch = run_git_query(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])?;
    let trimmed = branch.trim();
    Ok((!trimmed.is_empty() && trimmed != "HEAD").then(|| trimmed.to_string()))
}

fn query_upstream(repo_root: &Path) -> Option<String> {
    run_git_query(
        repo_root,
        ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()
    .map(|value| value.trim().to_string())
    .filter(|value| !value.is_empty())
}

fn query_ahead_behind(repo_root: &Path) -> Result<(Option<u32>, Option<u32>), String> {
    let output = run_git_query(
        repo_root,
        ["rev-list", "--left-right", "--count", "HEAD...@{u}"],
    )?;
    let mut parts = output.split_whitespace();
    let ahead = parts.next().and_then(|value| value.parse::<u32>().ok());
    let behind = parts.next().and_then(|value| value.parse::<u32>().ok());
    Ok((ahead, behind))
}
