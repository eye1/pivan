//! Durable native grant/episode receipts, independent of task scratch retention.
use super::Stop;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::{fd::AsRawFd, unix::fs::OpenOptionsExt},
    path::{Path, PathBuf},
};

pub(super) struct Store {
    root: PathBuf,
    _lock: File,
    pub records: BTreeMap<String, Stop>,
}
impl Store {
    pub(super) fn open() -> Result<Self, String> {
        Self::at(&crate::pi_rpc_ops::pivan_app_support_root().join("hosted-ci-recovery-v1"))
    }
    pub(super) fn inspect() -> Result<BTreeMap<String, Stop>, String> {
        let path =
            crate::pi_rpc_ops::pivan_app_support_root().join("hosted-ci-recovery-v1/ledger.json");
        match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
        {
            Ok(file) => {
                if file.metadata().map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
                    return Err("Recovery ledger capacity reached".into());
                }
                serde_json::from_reader(file.take(8 * 1024 * 1024))
                    .map_err(|e| format!("Recovery ledger invalid: {e}"))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(e) => Err(e.to_string()),
        }
    }
    fn at(root: &Path) -> Result<Self, String> {
        fs::create_dir_all(root).map_err(|e| e.to_string())?;
        if fs::symlink_metadata(root)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("Unsafe recovery ledger root".into());
        }
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(root.join("ledger.lock"))
            .map_err(|e| e.to_string())?;
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("Recovery ledger busy; defer".into());
        }
        let records = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(root.join("ledger.json"))
        {
            Ok(file) => {
                if file.metadata().map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
                    return Err("Recovery ledger capacity reached".into());
                }
                serde_json::from_reader(file.take(8 * 1024 * 1024))
                    .map_err(|e| format!("Recovery ledger invalid; do not reset: {e}"))?
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => return Err(e.to_string()),
        };
        Ok(Self {
            root: root.into(),
            _lock: lock,
            records,
        })
    }
    pub(super) fn save(&self) -> Result<(), String> {
        if self.records.len() > 256
            || serde_json::to_vec(&self.records)
                .map_err(|e| e.to_string())?
                .len()
                > 8 * 1024 * 1024
        {
            return Err("Recovery ledger capacity reached; never evict replay protection".into());
        }
        write(&self.root.join("ledger.json"), &self.records)
    }
}
/// Revocation must not contend with the delivery ledger lock: operator input and
/// Stop can arrive while its owner is waiting for a correlated RPC response.
fn revocations() -> PathBuf {
    crate::pi_rpc_ops::pivan_app_support_root().join("hosted-ci-recovery-v1/revocations")
}
pub(super) fn revoked(key: &str) -> Result<bool, String> {
    let root = revocations();
    match fs::symlink_metadata(&root) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e.to_string()),
        Ok(meta) if !meta.is_dir() || meta.file_type().is_symlink() => {
            return Err("Unsafe recovery revocation store".into())
        }
        Ok(_) => {}
    }
    if fs::read_dir(&root)
        .map_err(|e| e.to_string())?
        .take(257)
        .count()
        >= 256
    {
        return Err("Recovery revocation capacity reached; retain exclusion".into());
    }
    match fs::symlink_metadata(root.join(key)) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}
pub(super) fn revoke(key: &str) -> Result<(), String> {
    if revoked(key)? {
        return Ok(());
    }
    let root = revocations();
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    if fs::symlink_metadata(root.parent().ok_or("Missing recovery root")?)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_symlink()
        || fs::symlink_metadata(&root)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
    {
        return Err("Unsafe recovery revocation store".into());
    }
    write(&root.join(key), &serde_json::json!({"revoked":true}))
}
pub(super) fn write(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let parent = path.parent().ok_or("Missing recovery record parent")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(&serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?)
        .and_then(|()| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    File::open(parent)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lock_and_corruption_never_reset_retained_authority() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::at(root.path()).unwrap();
        assert!(Store::at(root.path()).is_err());
        store.save().unwrap();
        drop(store);
        fs::write(root.path().join("ledger.json"), "broken").unwrap();
        assert!(Store::at(root.path()).is_err());
        assert_eq!(
            fs::read_to_string(root.path().join("ledger.json")).unwrap(),
            "broken"
        );
    }
}
