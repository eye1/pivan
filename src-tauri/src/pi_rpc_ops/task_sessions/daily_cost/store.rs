use crate::writer_lock::{file_lease, Admission, FileLease, Resource};
use pivan_domain::task::session_details::CostCache;
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

pub(super) struct Store {
    path: PathBuf,
}

impl Store {
    pub(super) fn new(directory: &Path, workspace: &Path) -> Self {
        let name = Sha256::digest(workspace.as_os_str().as_encoded_bytes());
        Self {
            path: directory.join(format!("{name:x}.json")),
        }
    }

    pub(super) fn lease(&self) -> Result<Option<FileLease>, String> {
        let directory = self.path.parent().ok_or("No cost cache directory")?;
        fs::create_dir_all(directory)
            .map_err(|error| format!("Cannot create the cost cache directory: {error}"))?;
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        let path = self.path.with_extension("lock");
        Ok(
            match file_lease(&path, Resource::SessionCost, &mut options)? {
                Admission::Held(lease) => Some(lease),
                Admission::Busy(_) => None,
            },
        )
    }

    pub(super) fn peek(&self) -> CostCache {
        fs::read(&self.path)
            .ok()
            .and_then(|bytes| CostCache::parse(&bytes).ok())
            .unwrap_or_else(CostCache::empty)
    }

    pub(super) fn open(&self) -> Result<CostCache, String> {
        let problem = match fs::read(&self.path) {
            Ok(bytes) => match CostCache::parse(&bytes) {
                Ok(cache) => {
                    if cache.converted {
                        self.keep_unconverted(&bytes)?;
                    }
                    return Ok(cache);
                }
                Err(problem) => problem,
            },
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(CostCache::empty()),
            Err(error) => error.to_string(),
        };
        let aside = self.path.with_extension(format!(
            "set-aside-{}",
            chrono::Utc::now().timestamp_millis()
        ));
        fs::rename(&self.path, &aside)
            .map_err(|error| format!("The cost cache is unusable and cannot be moved: {error}"))?;
        eprintln!(
            "Session cost: {problem}; kept the old cache as {}",
            aside.display()
        );
        Ok(CostCache::empty())
    }

    fn keep_unconverted(&self, bytes: &[u8]) -> Result<(), String> {
        let kept = self.path.with_extension("version-1");
        let keep = || -> io::Result<()> {
            if !kept.try_exists()? {
                crate::atomic_file::replace(&kept, bytes)?;
            }
            Ok(())
        };
        keep().map_err(|error| format!("Cannot keep a copy of the old cost cache: {error}"))
    }

    pub(super) fn save(&self, cache: &CostCache) -> Result<(), String> {
        let bytes = serde_json::to_vec(cache)
            .map_err(|error| format!("Cannot encode the cost cache: {error}"))?;
        crate::atomic_file::replace(&self.path, &bytes)
            .map_err(|error| format!("Cannot save the cost cache: {error}"))
    }
}
