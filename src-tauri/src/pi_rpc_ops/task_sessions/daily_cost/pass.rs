use super::epics;
use super::reader::{Listed, Outcome, Reader};
use super::store::Store;
use super::Target;
use pivan_domain::pi_history::PiSessionDisplayType as Role;
use pivan_domain::task::session_details::{calendar_day, CostCache, DailyCostRow, EpicRecords};
use std::cmp::Reverse;
use std::collections::VecDeque;
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::time::{Duration, Instant};

const REPORT_EVERY: Duration = Duration::from_secs(1);
const SAVE_EVERY: Duration = Duration::from_secs(5);

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Progress {
    pub(super) rows: Vec<DailyCostRow>,
    pub(super) complete_from: Option<String>,
    pub(super) reading_models: bool,
    pub(super) failed_files: usize,
    pub(super) error: Option<String>,
}

impl Progress {
    pub(super) fn of(cache: &CostCache, epics: &EpicRecords) -> Self {
        Self {
            rows: cache.daily_rows(epics),
            complete_from: cache.complete_from(),
            reading_models: cache.models_pending,
            ..Self::default()
        }
    }

    fn failed(cache: &CostCache, epics: &EpicRecords, error: String) -> Self {
        Self {
            error: Some(error),
            ..Self::of(cache, epics)
        }
    }
}

fn list(directory: &Path, sessions_root: &Path) -> Result<Vec<Listed>, String> {
    let paths = super::super::list_session_files(directory, sessions_root)?;
    Ok(paths
        .into_iter()
        .filter_map(|path| {
            let name = path.file_name()?.to_str()?.to_owned();
            let metadata = fs::symlink_metadata(&path).ok()?;
            (name.ends_with(".jsonl") && metadata.is_file()).then(|| Listed {
                name,
                size: metadata.len(),
                modified_ns: metadata
                    .mtime()
                    .saturating_mul(1_000_000_000)
                    .saturating_add(metadata.mtime_nsec()),
                path,
            })
        })
        .collect())
}

fn modified_day(listed: &Listed) -> Option<String> {
    calendar_day(&chrono::Local, listed.modified_ns / 1_000_000).map(|day| day.to_string())
}

fn set_pending(cache: &mut CostCache, through: Option<String>, models: bool) -> bool {
    let changed = cache.pending_through != through || cache.models_pending != models;
    cache.pending_through = through;
    cache.models_pending = models;
    changed
}

pub(super) fn run(
    target: &Target,
    role: &dyn Fn(&Path) -> Option<Role>,
    stop: &mut dyn FnMut() -> bool,
    report: &mut dyn FnMut(Progress),
) -> Progress {
    let store = Store::new(&target.store_directory, &target.workspace);
    let epics = || epics::read(&target.workspace, &target.records_root);
    let _lease = match store.lease() {
        Ok(Some(lease)) => lease,
        Ok(None) => return Progress::of(&store.peek(), &epics()),
        Err(error) => return Progress::failed(&store.peek(), &epics(), error),
    };
    let mut cache = match store.open() {
        Ok(cache) => cache,
        Err(error) => return Progress::failed(&store.peek(), &epics(), error),
    };
    let mut due = match list(&target.directory, &target.sessions_root) {
        Ok(listed) => listed,
        Err(error) => return Progress::failed(&cache, &epics(), error),
    };
    let epics = epics();
    due.retain(|file| !cache.is_unchanged(&file.name, file.size, file.modified_ns));
    due.sort_by_key(|file| (Reverse(file.modified_ns), file.name.clone()));

    let mut unread: VecDeque<(usize, Option<String>)> = due
        .iter()
        .enumerate()
        .filter(|(_, file)| !cache.files.contains_key(&file.name))
        .map(|(index, file)| (index, modified_day(file)))
        .collect();
    let pending = unread.front().and_then(|(_, day)| day.clone());
    let last_without_models = due.iter().rposition(|file| {
        let record = cache.files.get(&file.name);
        record.is_some_and(|record| record.needs_models)
    });
    let mut dirty =
        set_pending(&mut cache, pending, last_without_models.is_some()) || cache.converted;

    let started = Instant::now();
    let (mut reported, mut saved) = (started, started);
    let mut reader = Reader {
        workspace: &target.workspace,
        sessions_root: &target.sessions_root,
        role,
        bytes_read: 0,
    };
    let (mut read, mut failed, mut error) = (0, 0, None);
    for (index, file) in due.iter().enumerate() {
        if stop() {
            break;
        }
        match reader.read(file, cache.files.get(&file.name), stop) {
            Ok(Outcome::Updated(record)) => {
                cache.files.insert(file.name.clone(), *record);
                dirty = true;
                read += 1;
            }
            Ok(Outcome::Nothing) => {}
            Ok(Outcome::Stopped) => break,
            Err(problem) => {
                failed += 1;
                eprintln!("Session cost: cannot read {}: {problem}", file.name);
            }
        }
        while unread.front().is_some_and(|(unread, _)| *unread <= index) {
            unread.pop_front();
        }
        let pending = unread.front().and_then(|(_, day)| day.clone());
        let models = last_without_models.is_some_and(|last| index < last);
        dirty |= set_pending(&mut cache, pending, models);
        if dirty && saved.elapsed() >= SAVE_EVERY {
            match store.save(&cache) {
                Ok(()) => dirty = false,
                Err(problem) => {
                    error = Some(problem);
                    break;
                }
            }
            saved = Instant::now();
        }
        if reported.elapsed() >= REPORT_EVERY {
            report(Progress {
                failed_files: failed,
                ..Progress::of(&cache, &epics)
            });
            reported = Instant::now();
        }
    }
    if dirty && error.is_none() {
        error = store.save(&cache).err();
    }
    if read > 0 || failed > 0 {
        eprintln!(
            "Session cost: {read} of {} changed files read, {failed} failed, {} bytes in {:.1}s",
            due.len(),
            reader.bytes_read,
            started.elapsed().as_secs_f64()
        );
    }
    Progress {
        failed_files: failed,
        error,
        ..Progress::of(&cache, &epics)
    }
}
