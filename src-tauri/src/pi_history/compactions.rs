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
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn saved_compaction_count_is_read_only_and_refreshes_append_truncate_replace() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("saved.jsonl");
        let header = "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}\n";
        let compaction = "{\"type\":\"compaction\",\"id\":\"a\",\"summary\":\"short\",\"firstKeptEntryId\":\"m\",\"tokensBefore\":100}\n";
        fs::write(&path, header).unwrap();
        let mut cache = SavedSessionCounts::default();
        let p = path.to_str().unwrap();
        let counts = |compactions| {
            Some(SessionCounts {
                compactions,
                user_messages: Some(0),
            })
        };
        assert_eq!(cache.read(p, "saved"), counts(0));
        fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(compaction.as_bytes())
            .unwrap();
        let bytes = fs::read(&path).unwrap();
        assert_eq!(cache.read(p, "saved"), counts(1));
        assert_eq!(cache.read(p, "saved"), counts(1));
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert_eq!(cache.read(p, "foreign"), None);
        assert_eq!(cache.read(p, "saved"), counts(1));
        fs::write(&path, header).unwrap();
        assert_eq!(cache.read(p, "saved"), counts(0));
        let replacement = dir.path().join("replacement");
        fs::write(&replacement, format!("{header}{compaction}")).unwrap();
        fs::rename(replacement, &path).unwrap();
        assert_eq!(cache.read(p, "saved"), counts(1));
    }

    #[test]
    fn saved_users_share_bounded_read_only_scan_and_refresh_exact_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("users.jsonl");
        let p = path.to_str().unwrap();
        let header = "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}\n";
        let user =
            "{\"type\":\"message\",\"id\":\"u\",\"message\":{\"role\":\"user\",\"content\":[]}}\n";
        let mut cache = SavedSessionCounts::default();
        fs::write(&path, header).unwrap();
        assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(0));
        fs::write(&path, format!("{header}{user}{user}")).unwrap();
        let original = fs::read(&path).unwrap();
        assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(1));
        assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(1));
        assert_eq!(fs::read(&path).unwrap(), original);
        let stamp = Stamp::of(fs::metadata(&path).unwrap()).unwrap();
        fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(user.replace("\"u\"", "\"v\"").as_bytes())
            .unwrap();
        assert_eq!(read_complete_count(&path, "saved", &stamp), None);
        assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(2));
        assert_eq!(cache.read(p, "foreign"), None);
        let replacement = dir.path().join("replacement");
        fs::write(&replacement, format!("{header}{user}")).unwrap();
        fs::rename(replacement, &path).unwrap();
        assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(1));
        fs::write(&path, header).unwrap();
        assert_eq!(cache.read(p, "saved").unwrap().user_messages, Some(0));
        // A malformed message does not change the established compaction contract.
        fs::write(
            &path,
            format!("{header}{{\"type\":\"message\",\"id\":\"bad\"}}\n"),
        )
        .unwrap();
        assert_eq!(
            cache.read(p, "saved"),
            Some(SessionCounts {
                compactions: 0,
                user_messages: None
            })
        );
    }

    #[test]
    fn saved_compaction_count_never_certifies_partial_invalid_or_unreadable_totals() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("saved.jsonl");
        let mut cache = SavedSessionCounts::default();
        let p = path.to_str().unwrap();
        assert_eq!(cache.read(p, "saved"), None);
        for body in [
            "",
            "null\n",
            "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}",
            "{\"type\":\"session\",\"id\":\"saved\",\"version\":3}\n{\n",
        ] {
            fs::write(&path, body).unwrap();
            assert_eq!(cache.read(p, "saved"), None);
            assert_eq!(fs::read_to_string(&path).unwrap(), body);
        }
        fs::write(&path, vec![b' '; MAX_LINE_BYTES as usize + 1]).unwrap();
        assert_eq!(cache.read(p, "saved"), None);
        let file = fs::File::create(&path).unwrap();
        file.set_len(MAX_FILE_BYTES + 1).unwrap();
        assert_eq!(cache.read(p, "saved"), None);
        assert_eq!(cache.read(dir.path().to_str().unwrap(), "saved"), None);
    }
}
