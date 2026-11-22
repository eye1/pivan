//! Bounded exact-file observation; no discovery, transcript writes or live authority.
use super::resolve_session_path;
use pivan_domain::pi_history::compactions::{CompactionProjection, UserMessageProjection};
use std::fs::{self, Metadata};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::time::SystemTime;

const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_LINE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(PartialEq, Eq)]
struct Stamp {
    len: u64,
    modified: SystemTime,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}
impl Stamp {
    fn of(metadata: Metadata) -> Option<Self> {
        if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
            return None;
        }
        Some(Self {
            len: metadata.len(),
            modified: metadata.modified().ok()?,
            #[cfg(unix)]
            identity: {
                use std::os::unix::fs::MetadataExt;
                (
                    metadata.dev(),
                    metadata.ino(),
                    metadata.ctime(),
                    metadata.ctime_nsec(),
                )
            },
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SessionCounts {
    pub(crate) compactions: usize,
    pub(crate) user_messages: Option<usize>,
}

/// One bounded whole-file scan/cache per RPC worker; clones share it, disposal releases it.
#[derive(Default)]
pub(crate) struct SavedSessionCounts {
    cached: Option<(String, String, Stamp, SessionCounts)>,
}
impl SavedSessionCounts {
    pub(crate) fn read(&mut self, path: &str, session_id: &str) -> Option<SessionCounts> {
        if session_id.trim().is_empty() || resolve_session_path(Some(path)).ok()?? != path {
            self.cached = None;
            return None;
        }
        let stamp = Stamp::of(fs::metadata(path).ok()?)?;
        if let Some((saved_path, saved_id, saved_stamp, count)) = &self.cached {
            if saved_path == path && saved_id == session_id && saved_stamp == &stamp {
                return Some(*count);
            }
        }
        self.cached = None;
        let count = read_complete_count(Path::new(path), session_id, &stamp)?;
        self.cached = Some((path.to_owned(), session_id.to_owned(), stamp, count));
        Some(count)
    }
}

fn read_complete_count(path: &Path, session_id: &str, stamp: &Stamp) -> Option<SessionCounts> {
    let file = fs::File::open(path).ok()?;
    if Stamp::of(file.metadata().ok()?)? != *stamp {
        return None;
    }
    let mut reader = BufReader::new(file);
    let mut projection = CompactionProjection::default();
    let mut user_messages = Some(UserMessageProjection::default());
    let mut line = Vec::new();
    let mut bytes = 0;
    loop {
        line.clear();
        let read = reader
            .by_ref()
            .take(MAX_LINE_BYTES + 1)
            .read_until(b'\n', &mut line)
            .ok()?;
        if read == 0 {
            break;
        }
        bytes += read as u64;
        // A concurrently appended/truncated or partial record is not complete evidence.
        if read as u64 > MAX_LINE_BYTES || bytes > stamp.len || line.last() != Some(&b'\n') {
            return None;
        }
        projection.observe(&line, session_id)?;
        if user_messages
            .as_mut()
            .is_some_and(|p| p.observe(&line).is_none())
        {
            user_messages = None;
        }
    }
    if bytes != stamp.len
        || Stamp::of(reader.get_ref().metadata().ok()?)? != *stamp
        || Stamp::of(fs::metadata(path).ok()?)? != *stamp
    {
        return None;
    }
    Some(SessionCounts {
        compactions: projection.count()?,
        user_messages: user_messages.map(|p| p.count()),
    })
}

#[cfg(test)]
mod tests;
