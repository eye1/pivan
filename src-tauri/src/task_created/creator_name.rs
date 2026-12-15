#[cfg(unix)]
use super::RETENTION_SECONDS;
use super::{now, Channel};
use crate::writer_lock::{file_lease, FileLease, Resource};
use pivan_domain::task_authority::creation::valid_slug;
use serde::Deserialize;
use std::{fs, io::Read, path::Path};
#[cfg(unix)]
use {serde_json::json, std::io::Write};

pub(super) const RECORD: &str = "creator-name.json";
#[cfg(unix)]
const CAPABILITY: &str = "creator-name-capability.json";
const LIMIT: u64 = 512;

pub(super) struct Lease {
    capability: FileLease,
    expires_at: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreatorName {
    schema_version: u8,
    origin: String,
    slug: String,
}

impl Lease {
    #[cfg(unix)]
    fn acquire(directory: &Path, origin: &str) -> std::io::Result<Self> {
        use std::os::unix::fs::OpenOptionsExt;
        let path = directory.join(CAPABILITY);
        let capability = file_lease(
            &path,
            Resource::CreatorName,
            fs::File::options().write(true).create_new(true).mode(0o600),
        )
        .and_then(|result| result.held())
        .map_err(std::io::Error::other)?;
        let mut file = capability.file();
        let expires_at = now() + RETENTION_SECONDS;
        write!(
            file,
            "{}",
            json!({"creatorName":1,"origin":origin,"expiresAt":expires_at})
        )?;
        file.sync_all()?;
        capability.verify(&path).map_err(std::io::Error::other)?;
        Ok(Self {
            capability,
            expires_at,
        })
    }
}

fn read_record(path: &Path) -> Option<CreatorName> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    let file = options.open(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > LIMIT {
        return None;
    }
    let mut data = Vec::new();
    file.take(LIMIT + 1).read_to_end(&mut data).ok()?;
    if data.len() as u64 > LIMIT {
        return None;
    }
    serde_json::from_slice(&data).ok()
}

impl Channel {
    #[cfg(unix)]
    pub(crate) fn enable_creator_name(&mut self, runtime: &Path) {
        if self.ensure_current_directory().is_ok()
            && super::producer_compat::supports_creator_name(runtime)
        {
            match Lease::acquire(&self.directory, &self.context.origin) {
                Ok(lease) => self.creator_name_lease = Some(lease),
                Err(_) => {
                    eprintln!("creator-name: could not enable temporary naming for this session")
                }
            }
        }
    }

    pub(super) fn creator_slug(&self, workspace: &Path) -> Option<String> {
        let lease = self.creator_name_lease.as_ref()?;
        if now() >= lease.expires_at || workspace != self.context.workspace_root {
            return None;
        }
        let record = read_record(&self.directory.join(RECORD))?;
        self.ensure_current_directory().ok()?;
        lease
            .capability
            .verify(&self.directory.join(CAPABILITY))
            .ok()?;
        (record.schema_version == 1
            && record.origin == self.context.origin
            && valid_slug(&record.slug))
        .then_some(record.slug)
    }
}

#[cfg(all(test, unix))]
mod tests;
