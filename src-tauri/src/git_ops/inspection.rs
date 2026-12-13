use super::{
    current_branch, discover_git_repo_candidates, ensure_git_diff_path_allow_missing_from_roots,
    git_scan_pool, query_ahead_behind, query_branch, query_upstream, resolve_git_root, run_git,
    run_git_query,
};
use pivan_application::git_inspection::{self, GitCatalog, GitDiffRead, GitPaths, GitStatusRead};
use pivan_domain::git_inspection::{GitRepoCandidate, GitRepoStatus};
use rayon::prelude::*;
use std::fs;
use std::path::{Path, PathBuf};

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

pub(crate) struct NativeDiff<'a> {
    pub workspace: &'a Path,
    pub worktrees: Option<&'a Path>,
}

impl GitPaths for NativeDiff<'_> {
    fn admit(&self, requested: &str) -> Result<PathBuf, String> {
        ensure_git_diff_path_allow_missing_from_roots(self.workspace, self.worktrees, requested)
    }
    fn root(&self, path: &Path) -> Result<Option<PathBuf>, String> {
        resolve_git_root(path)
    }
}

impl GitDiffRead for NativeDiff<'_> {
    fn canonical_root(&self, root: PathBuf) -> PathBuf {
        root.canonicalize().unwrap_or(root)
    }
    fn head_bytes(&self, root: &Path, file: &Path, spec: &str) -> Result<Option<Vec<u8>>, String> {
        match crate::managed_git_tools::command("git")
            .arg("-C")
            .arg(root)
            .arg("show")
            .arg(spec)
            .output()
        {
            Ok(output) if output.status.success() => Ok(Some(output.stdout)),
            Ok(_) => Ok(None),
            Err(err) => Err(format!(
                "Failed to read git content for {}: {}",
                file.display(),
                err
            )),
        }
    }
    fn regular_file(&self, file: &Path) -> bool {
        file.is_file()
    }
    fn directory(&self, file: &Path) -> bool {
        file.is_dir()
    }
    fn size(&self, file: &Path) -> u64 {
        file.metadata().map(|metadata| metadata.len()).unwrap_or(0)
    }
    fn bytes(&self, file: &Path) -> Result<Vec<u8>, String> {
        fs::read(file).map_err(|err| format!("Failed to read {}: {}", file.display(), err))
    }
    fn origin(&self, root: &Path) -> Result<String, String> {
        run_git(root, ["remote", "get-url", "origin"])
    }
    fn branch(&self, root: &Path) -> Result<Option<String>, String> {
        current_branch(root)
    }
}
