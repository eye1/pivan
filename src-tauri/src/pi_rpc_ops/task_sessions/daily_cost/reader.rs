use super::super::{open_transcript, task_text};
use chrono::NaiveDate;
use pivan_domain::pi_history::PiSessionDisplayType as Role;
use pivan_domain::task::session_details::{
    calendar_day, cost_header, cost_source, recorded_reopening, CostSource, SessionCost,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{BufRead, BufReader, ErrorKind, Read, Seek, SeekFrom};
use std::os::unix::fs::FileExt;
use std::path::{Path, PathBuf};

const TAIL: u64 = 4096;
const LINES_PER_STOP_CHECK: u32 = 256;

pub(super) struct Listed {
    pub(super) name: String,
    pub(super) path: PathBuf,
    pub(super) size: u64,
    pub(super) modified_ns: i64,
}

#[derive(Debug)]
pub(super) enum Outcome {
    Updated(Box<SessionCost>),
    Nothing,
    Stopped,
}

pub(super) struct Reader<'a> {
    pub(super) workspace: &'a Path,
    pub(super) sessions_root: &'a Path,
    pub(super) role: &'a dyn Fn(&Path) -> Option<Role>,
    pub(super) bytes_read: u64,
}

fn local_day(millis: i64) -> Option<NaiveDate> {
    calendar_day(&chrono::Local, millis)
}

fn parse(line: &[u8]) -> Result<Value, String> {
    serde_json::from_slice(line).map_err(|error| format!("malformed line: {error}"))
}

impl Reader<'_> {
    fn reopened(&self, name: &str) -> Result<Option<i64>, String> {
        let CostSource::Worker(Some((epic, task))) = cost_source(name) else {
            return Ok(None);
        };
        let folder = self.workspace.join("epics").join(epic).join(task);
        if !folder.is_dir() {
            return Ok(None);
        }
        match task_text(&folder, "kanban.json")? {
            Some(text) => recorded_reopening(&text),
            None => Ok(None),
        }
    }

    fn fingerprint(&mut self, file: &File, header: &[u8], consumed: u64) -> Result<String, String> {
        let length = consumed.min(TAIL);
        let mut tail = vec![0; length as usize];
        file.read_exact_at(&mut tail, consumed - length)
            .map_err(|error| error.to_string())?;
        self.bytes_read += length;
        let mut hash = Sha256::new();
        hash.update(header);
        hash.update(&tail);
        Ok(format!("{:x}", hash.finalize()))
    }

    pub(super) fn read(
        &mut self,
        listed: &Listed,
        previous: Option<&SessionCost>,
        stop: &mut dyn FnMut() -> bool,
    ) -> Result<Outcome, String> {
        let reopened = self.reopened(&listed.name)?;
        let file = match open_transcript(self.sessions_root, &listed.path) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Outcome::Nothing),
            Err(error) => return Err(error.to_string()),
        };
        let mut reader = BufReader::with_capacity(1 << 16, &file);
        let mut line = Vec::new();
        reader
            .by_ref()
            .take(listed.size)
            .read_until(b'\n', &mut line)
            .map_err(|error| error.to_string())?;
        self.bytes_read += line.len() as u64;
        if !line.ends_with(b"\n") {
            return match previous {
                None => Ok(Outcome::Nothing),
                Some(_) => Err("the session header is gone".into()),
            };
        }
        let header_line = std::mem::take(&mut line);
        let header_entry = parse(&header_line)?;
        let header = cost_header(&header_entry).ok_or("not a session transcript")?;
        let mut consumed = header_line.len() as u64;
        let continued = match previous {
            Some(previous)
                if !previous.needs_models
                    && previous.header_id == header.id
                    && listed.size >= previous.size
                    && previous.consumed >= consumed
                    && previous.consumed <= listed.size
                    && self.fingerprint(&file, &header_line, previous.consumed)?
                        == previous.fingerprint =>
            {
                Some(previous.clone())
            }
            _ => None,
        };
        let mut record = match continued {
            Some(record) => {
                consumed = record.consumed;
                reader
                    .seek(SeekFrom::Start(consumed))
                    .map_err(|error| error.to_string())?;
                record
            }
            None => {
                let mut record = SessionCost::new(header);
                record.add(&header_entry, reopened, &local_day);
                record.role = previous.and_then(|previous| previous.role);
                record
            }
        };
        let mut rest = reader.take(listed.size.saturating_sub(consumed));
        let mut lines = 0;
        loop {
            lines += 1;
            if lines % LINES_PER_STOP_CHECK == 0 && stop() {
                return Ok(Outcome::Stopped);
            }
            line.clear();
            let read = rest
                .read_until(b'\n', &mut line)
                .map_err(|error| error.to_string())?;
            self.bytes_read += read as u64;
            if !line.ends_with(b"\n") {
                break;
            }
            if !line.trim_ascii().is_empty() {
                record.add(&parse(&line)?, reopened, &local_day);
            }
            consumed += read as u64;
        }
        record.fingerprint = self.fingerprint(&file, &header_line, consumed)?;
        record.consumed = consumed;
        record.size = listed.size;
        record.modified_ns = listed.modified_ns;
        let converted_role =
            previous.is_some_and(|previous| previous.needs_models && previous.role.is_some());
        if cost_source(&listed.name) == CostSource::SavedRole && !converted_role {
            record.role = (self.role)(&listed.path).or(record.role);
        }
        Ok(Outcome::Updated(Box::new(record)))
    }
}
