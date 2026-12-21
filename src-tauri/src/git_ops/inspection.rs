use super::{
    current_branch, ensure_git_diff_path_allow_missing_from_roots, resolve_git_root, run_git,
};
use pivan_application::git_inspection::{GitDiffRead, GitPaths};
use std::fs;
use std::path::{Path, PathBuf};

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
