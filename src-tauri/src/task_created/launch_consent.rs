use super::{
    notification,
    ready::{read_record, ImplementationOverrides},
    Channel, Context,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, DirBuilder},
    io::{self, Write},
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
};

const MAX_RECORD_BYTES: u64 = 16384;

#[derive(Debug, PartialEq)]
pub(super) enum Consent {
    Fresh,
    Unavailable(Option<bool>),
    Captured(bool, Option<ImplementationOverrides>),
}

impl Consent {
    pub(super) fn enabled(&self) -> bool {
        matches!(self, Self::Captured(true, _))
    }

    pub(super) fn launch_choice(&self) -> Option<bool> {
        match self {
            Self::Fresh => None,
            Self::Unavailable(hint) => *hint,
            Self::Captured(enabled, _) => Some(*enabled),
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    version: u8,
    context: Context,
    directory_identity: notification::Identity,
    enabled: bool,
    implementation_overrides: Option<ImplementationOverrides>,
}

fn path(directory: &Path) -> Option<PathBuf> {
    let mut store = directory.parent()?.as_os_str().to_os_string();
    store.push("-consent");
    Some(PathBuf::from(store).join(directory.file_name()?))
}

fn check_store(store: &Path) -> io::Result<()> {
    if !fs::symlink_metadata(store)?.is_dir() {
        return Err(io::Error::other("invalid launch consent store"));
    }
    Ok(())
}

pub(super) fn save(
    channel: &Channel,
    enabled: bool,
    implementation_overrides: Option<ImplementationOverrides>,
) -> io::Result<()> {
    let path = path(&channel.directory).ok_or_else(|| io::Error::other("invalid origin path"))?;
    let store = path
        .parent()
        .ok_or_else(|| io::Error::other("missing launch consent store"))?;
    if let Err(error) = DirBuilder::new().mode(0o700).create(store) {
        if error.kind() != io::ErrorKind::AlreadyExists {
            return Err(error);
        }
    }
    check_store(store)?;
    let record = Record {
        version: 1,
        context: channel.context.clone(),
        directory_identity: channel.directory_identity.clone(),
        enabled,
        implementation_overrides,
    };
    let bytes = serde_json::to_vec(&record)?;
    if bytes.len() as u64 > MAX_RECORD_BYTES {
        return Err(io::Error::other("launch consent record too large"));
    }
    let mut file = tempfile::NamedTempFile::new_in(store)?;
    file.write_all(&bytes)?;
    file.as_file().sync_all()?;
    channel
        .ensure_current_directory()
        .map_err(io::Error::other)?;
    file.persist_noclobber(path)?;
    Ok(())
}

fn read(directory: &Path) -> Option<Record> {
    let path = path(directory)?;
    check_store(path.parent()?).ok()?;
    read_record(&path, MAX_RECORD_BYTES, true).ok()
}

pub(super) fn restore(
    directory: &Path,
    context: &Context,
    identity: &notification::Identity,
) -> Consent {
    let Some(record) = read_current(directory).filter(|record| {
        record.version == 1 && record.context == *context && record.directory_identity == *identity
    }) else {
        return Consent::Unavailable(None);
    };
    let overrides = record.implementation_overrides;
    if overrides
        .as_ref()
        .is_some_and(|selection| !record.enabled || !selection.is_valid())
    {
        return Consent::Unavailable(Some(record.enabled));
    }
    Consent::Captured(record.enabled, overrides)
}

pub(super) fn remove(directory: &Path) -> io::Result<()> {
    let path = path(directory).ok_or_else(|| io::Error::other("invalid origin path"))?;
    let store = path
        .parent()
        .ok_or_else(|| io::Error::other("missing launch consent store"))?;
    match check_store(store).and_then(|()| fs::remove_file(path)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn read_current(directory: &Path) -> Option<Record> {
    let record = read(directory)?;
    if notification::identity(directory).is_ok_and(|identity| identity == record.directory_identity)
    {
        return Some(record);
    }
    if remove(directory).is_err() {
        eprintln!("task-ready: could not remove replaced launch consent");
    }
    None
}

pub(super) fn discard_replaced(directory: &Path) {
    read_current(directory);
}

#[cfg(test)]
mod tests;
