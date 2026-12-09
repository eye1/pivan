use pivan_application::workspace::{metadata::TaskRead, Directory, WorkspaceCatalog};
use pivan_domain::workspace::{files::MAX_PREVIEW_FILE_SIZE, WorkspaceCurrentUser};
use std::{collections::BTreeMap, fs, io::Read, path::Path};

pub(crate) struct FsWorkspaceCatalog;
impl TaskRead for FsWorkspaceCatalog {
    fn read_text(&self, path: &Path) -> Option<String> {
        fs::read_to_string(path).ok()
    }
}
impl WorkspaceCatalog for FsWorkspaceCatalog {
    fn path_exists(&self, path: &Path) -> bool {
        path.exists()
    }
    fn path_is_directory(&self, path: &Path) -> bool {
        path.is_dir()
    }
    fn path_is_file(&self, path: &Path) -> bool {
        path.is_file()
    }
    fn path_is_symlink(&self, path: &Path) -> bool {
        path.is_symlink()
    }
    fn read_friction_text(&self, path: &Path) -> Option<String> {
        if !fs::symlink_metadata(path).ok()?.is_file() {
            return None;
        }
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        let file = options.open(path).ok()?;
        let metadata = file.metadata().ok()?;
        if !metadata.is_file() || metadata.len() > MAX_PREVIEW_FILE_SIZE {
            return None;
        }
        let mut text = String::new();
        file.take(MAX_PREVIEW_FILE_SIZE + 1)
            .read_to_string(&mut text)
            .ok()?;
        (text.len() as u64 <= MAX_PREVIEW_FILE_SIZE).then_some(text)
    }
    fn sorted_directories(&self, path: &Path) -> Result<Vec<Directory>, String> {
        let mut entries = fs::read_dir(path)
            .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?;
        entries.retain(|entry| entry.path().is_dir());
        entries.sort_by_key(|entry| entry.file_name());
        Ok(entries
            .into_iter()
            .map(|entry| Directory {
                name: entry.file_name().to_string_lossy().to_string(),
                path: entry.path(),
            })
            .collect())
    }
    fn current_user(&self, root: &Path) -> WorkspaceCurrentUser {
        crate::workspace_ops::read_workspace_current_user(root)
    }
    fn historical_paths(&self, root: &Path) -> Result<BTreeMap<String, String>, String> {
        crate::task_identity::read_historical_paths(root)
    }
}
