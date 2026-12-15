use super::{notification, ready::ImplementationOverrides, Channel, Context};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, DirBuilder, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

const MAX_RECORD_BYTES: u64 = 16384;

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
) -> Result<(), String> {
    let path = path(&channel.directory).ok_or("invalid origin path")?;
    let store = path.parent().ok_or("missing launch consent store")?;
    match DirBuilder::new().mode(0o700).create(store) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error.to_string()),
    }
    check_store(store).map_err(|error| error.to_string())?;
    let record = Record {
        version: 1,
        context: channel.context.clone(),
        directory_identity: channel.directory_identity.clone(),
        enabled,
        implementation_overrides,
    };
    let mut file = tempfile::NamedTempFile::new_in(store).map_err(|error| error.to_string())?;
    let bytes = serde_json::to_vec(&record).map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_RECORD_BYTES {
        return Err("launch consent record too large".into());
    }
    file.write_all(&bytes).map_err(|error| error.to_string())?;
    file.as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    channel.ensure_current_directory()?;
    file.persist_noclobber(path)
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn read(directory: &Path) -> Option<Record> {
    let path = path(directory)?;
    check_store(path.parent()?).ok()?;
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.nlink() != 1 || metadata.len() > MAX_RECORD_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_RECORD_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_RECORD_BYTES {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

fn matching(
    directory: &Path,
    context: &Context,
    identity: &notification::Identity,
) -> Option<Record> {
    read(directory).filter(|record| {
        record.version == 1 && record.context == *context && record.directory_identity == *identity
    })
}

pub(super) fn launch_choice(channel: &Channel) -> Option<bool> {
    matching(
        &channel.directory,
        &channel.context,
        &channel.directory_identity,
    )
    .map(|record| record.enabled)
}

pub(super) fn restore(
    directory: &Path,
    context: &Context,
    identity: &notification::Identity,
) -> Option<(bool, Option<ImplementationOverrides>)> {
    let record = matching(directory, context, identity)?;
    let overrides = record.implementation_overrides;
    if overrides
        .as_ref()
        .is_some_and(|selection| !record.enabled || !selection.is_valid())
    {
        return None;
    }
    Some((record.enabled, overrides))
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

pub(super) fn discard_replaced(directory: &Path) {
    if read(directory).is_some_and(|record| {
        notification::identity(directory).ok().as_ref() != Some(&record.directory_identity)
    }) && remove(directory).is_err()
    {
        eprintln!("task-ready: could not remove replaced launch consent");
    }
}

#[cfg(test)]
mod tests;
