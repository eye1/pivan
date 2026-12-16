#[path = "measurement_storage/snapshot_compat.rs"]
mod snapshot_compat;
use super::measurement::ReceiptMeasurements;
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::pi_live::{
    call_statistics::SavedStatistics,
    measurement::{Persistence, Snapshot},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use snapshot_compat::load;
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Condvar, Mutex,
    },
    time::{Instant, SystemTime, UNIX_EPOCH},
};

const MAX_BYTES: u64 = 128 * 1024;
static GENERATION: AtomicU64 = AtomicU64::new(0);
fn generation() -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_micros() as u64;
    let mut old = GENERATION.load(Ordering::SeqCst);
    loop {
        let next = now.max(old.saturating_add(1));
        match GENERATION.compare_exchange_weak(old, next, Ordering::SeqCst, Ordering::SeqCst) {
            Ok(_) => return next,
            Err(current) => old = current,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Identity {
    transcript: String,
    workspace: String,
    header_id: String,
}
impl Identity {
    pub(super) fn read(path: &Path, workspace: &Path) -> Result<Self, String> {
        if !path.is_absolute() || !workspace.is_absolute() {
            return Err("Nonabsolute session identity".into());
        }
        let transcript = path
            .canonicalize()
            .inspect_err(|e| {
                eprintln!(
                    "[measurement storage] canonicalize session: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Saved session unavailable")?;
        if !fs::metadata(&transcript).is_ok_and(|m| m.is_file()) {
            return Err("Session is not a file".into());
        }
        let workspace = workspace
            .canonicalize()
            .inspect_err(|e| {
                eprintln!(
                    "[measurement storage] canonicalize workspace: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Workspace unavailable")?;
        let mut header = String::new();
        BufReader::new(
            File::open(&transcript)
                .inspect_err(|e| {
                    eprintln!(
                        "[measurement storage] open session: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "Session unavailable")?
                .take(8192),
        )
        .read_line(&mut header)
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage] read header: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Session header unavailable")?;
        if !header.ends_with('\n') {
            return Err("Session header exceeds bound".into());
        }
        let value: Value = serde_json::from_str(&header)
            .inspect_err(|e| {
                eprintln!(
                    "[measurement storage] parse header: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Invalid session header")?;
        if value.get("type").and_then(Value::as_str) != Some("session") {
            return Err("Missing session header".into());
        }
        let cwd = value
            .get("cwd")
            .and_then(Value::as_str)
            .ok_or("Missing session workspace")?;
        if Path::new(cwd).canonicalize().ok().as_ref() != Some(&workspace) {
            return Err("Foreign session workspace".into());
        }
        let header_id = value
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty() && id.len() <= 256)
            .ok_or("Missing durable session ID")?;
        Ok(Self {
            transcript: transcript
                .to_str()
                .ok_or("Unsupported session path encoding")?
                .into(),
            workspace: workspace
                .to_str()
                .ok_or("Unsupported workspace path encoding")?
                .into(),
            header_id: header_id.into(),
        })
    }
    pub(super) fn revalidate(&self) -> Result<(), String> {
        if Self::read(Path::new(&self.transcript), Path::new(&self.workspace))? != *self {
            return Err("Saved session identity changed".into());
        }
        Ok(())
    }

    fn text_filename(&self) -> String {
        self.filename().replace(".json", ".text.json")
    }

    pub(super) fn filename(&self) -> String {
        let mut hash = Sha256::new();
        for field in [&self.transcript, &self.workspace, &self.header_id] {
            hash.update((field.len() as u64).to_le_bytes());
            hash.update(field.as_bytes());
        }
        format!("{:x}.json", hash.finalize())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope {
    schema_version: u32,
    identity: Identity,
    revision: u64,
    statistics: SavedStatistics,
}
fn save(
    root: &Path,
    identity: &Identity,
    revision: u64,
    statistics: SavedStatistics,
) -> Result<(), String> {
    if !statistics.valid() {
        return Err("Invalid numeric facts".into());
    }
    if Identity::read(
        Path::new(&identity.transcript),
        Path::new(&identity.workspace),
    )? != *identity
    {
        return Err("Saved session identity changed".into());
    }
    fs::create_dir_all(root)
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage] create dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Metadata directory unavailable")?;
    let bytes = serde_json::to_vec(&Envelope {
        schema_version: 3,
        identity: identity.clone(),
        revision: revision.max(1),
        statistics,
    })
    .inspect_err(|e| {
        eprintln!(
            "[measurement storage] encode snapshot: {}",
            sanitize_diagnostic(&e.to_string())
        )
    })
    .map_err(|_e| "Snapshot encoding failed")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Oversized numeric snapshot".into());
    }
    let mut file = tempfile::NamedTempFile::new_in(root)
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage] tempfile: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Snapshot preparation failed")?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .inspect_err(|e| {
            eprintln!(
                "[measurement storage] write snapshot: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Snapshot write failed")?;
    file.persist(root.join(identity.text_filename()))
        .map_err(|e| {
            eprintln!(
                "[measurement storage] persist snapshot: {}",
                sanitize_diagnostic(&e.to_string())
            );
            "Snapshot replacement failed"
        })?;
    Ok(())
}

struct State {
    receipt: ReceiptMeasurements,
    epoch: u64,
    association: Option<PathBuf>,
    identity: Option<Identity>,
    restore_pending: bool,
    dirty: bool,
    stopping: bool,
    departing: Option<(Identity, u64, SavedStatistics)>,
}
impl State {
    fn preserve_departing(&mut self) {
        if self.dirty {
            if let Some(identity) = &self.identity {
                self.departing = Some((
                    identity.clone(),
                    self.receipt.measurements.statistics.revision,
                    self.receipt.measurements.statistics.saved(),
                ));
            }
        }
    }
}
struct Shared {
    state: Mutex<State>,
    wake: Condvar,
}

pub(super) struct StoredMeasurements {
    shared: Arc<Shared>,
    clock: Instant,
    publish: Arc<dyn Fn(Snapshot) + Send + Sync>,
}
impl StoredMeasurements {
    pub(super) fn new(
        root: Option<PathBuf>,
        workspace: Option<PathBuf>,
        clock: Instant,
        publish: impl Fn(Snapshot) + Send + Sync + 'static,
    ) -> Self {
        let shared = Arc::new(Shared {
            state: Mutex::new(State {
                receipt: ReceiptMeasurements::new(generation()),
                epoch: 0,
                association: None,
                identity: None,
                restore_pending: false,
                dirty: false,
                stopping: false,
                departing: None,
            }),
            wake: Condvar::new(),
        });
        let publish = Arc::new(publish) as Arc<dyn Fn(Snapshot) + Send + Sync>;
        let worker_shared = shared.clone();
        let worker_publish = publish.clone();
        std::thread::spawn(move || worker(worker_shared, root, workspace, clock, worker_publish));
        Self {
            shared,
            clock,
            publish,
        }
    }
    pub(super) fn with_current_snapshot<T>(&self, read: impl FnOnce(Option<Snapshot>) -> T) -> T {
        let state = self.shared.state.lock().ok();
        let snapshot = state
            .as_ref()
            .map(|state| {
                state
                    .receipt
                    .measurements
                    .current_snapshot(self.clock.elapsed().as_millis() as u64)
            })
            .filter(|snapshot| snapshot.sequence > 0);
        read(snapshot)
    }

    pub(super) fn observe_at(&mut self, value: &Value, received_ms: u64) {
        let Ok(mut state) = self.shared.state.lock() else {
            return;
        };
        let before = state.receipt.measurements.statistics.revision;
        let changed_session = value.get("type").and_then(Value::as_str) == Some("response")
            && value.get("success").and_then(Value::as_bool) == Some(true)
            && matches!(
                value.get("command").and_then(Value::as_str),
                Some("new_session" | "switch_session" | "resume_session" | "fork")
            );
        if changed_session {
            state.preserve_departing();
            self.shared.wake.notify_one();
            state.epoch += 1;
            state.association = None;
            state.identity = None;
            state.restore_pending = false;
            state.dirty = false;
        }
        let snapshot = state.receipt.observe(value, received_ms);
        if let Some(mut snapshot) = snapshot {
            if state.identity.is_some() && state.receipt.measurements.statistics.revision != before
            {
                state.receipt.measurements.persistence = Persistence::Loading;
                snapshot.call_statistics.persistence = Persistence::Loading;
            }
            (self.publish)(snapshot);
        }
        if value.get("type").and_then(Value::as_str) == Some("response")
            && value.get("command").and_then(Value::as_str) == Some("get_state")
            && value.get("success").and_then(Value::as_bool) == Some(true)
        {
            if let Some(path) = value
                .pointer("/data/sessionFile")
                .and_then(Value::as_str)
                .filter(|s| s.len() <= 4096 && Path::new(s).is_absolute())
            {
                let path = PathBuf::from(path);
                if state.association.as_ref() != Some(&path) {
                    if state.association.is_some() {
                        state.preserve_departing();
                        state.receipt.reset_identity();
                        state.epoch += 1;
                    }
                    state.receipt.measurements.saved_session_path =
                        path.to_str().map(str::to_owned);
                    state.association = Some(path);
                    state.identity = None;
                    state.restore_pending = true;
                    state.receipt.measurements.persistence = Persistence::Loading;
                    (self.publish)(
                        state
                            .receipt
                            .measurements
                            .snapshot(self.clock.elapsed().as_millis() as u64),
                    );
                    self.shared.wake.notify_one();
                } else {
                    (self.publish)(state.receipt.measurements.snapshot(received_ms));
                }
            }
        }
        if state.receipt.measurements.statistics.revision != before {
            state.dirty = true;
            self.shared.wake.notify_one();
        }
    }
}
impl Drop for StoredMeasurements {
    fn drop(&mut self) {
        if let Ok(mut state) = self.shared.state.lock() {
            let snapshot = state
                .receipt
                .disconnect(self.clock.elapsed().as_millis() as u64);
            (self.publish)(snapshot);
            state.dirty = true;
            state.stopping = true;
            self.shared.wake.notify_one();
        }
    }
}

fn apply_restore(
    state: &mut State,
    epoch: u64,
    loaded: Result<(Identity, Option<SavedStatistics>), String>,
) -> bool {
    if state.epoch != epoch {
        return false;
    }
    match loaded {
        Ok((identity, saved)) => {
            let restored = saved.is_some();
            let valid =
                saved.is_none_or(|saved| state.receipt.measurements.statistics.restore(saved));
            if valid {
                state.identity = Some(identity);
                state.receipt.measurements.restored = restored;
                state.dirty = true;
            } else {
                state.receipt.measurements.persistence = Persistence::Unavailable;
                state.dirty = false;
            }
        }
        Err(_) => {
            state.receipt.measurements.persistence = Persistence::Unavailable;
            state.dirty = false;
        }
    }
    true
}

fn worker(
    shared: Arc<Shared>,
    root: Option<PathBuf>,
    workspace: Option<PathBuf>,
    clock: Instant,
    publish: Arc<dyn Fn(Snapshot) + Send + Sync>,
) {
    loop {
        let Ok(mut state) = shared.state.lock() else {
            return;
        };
        while state.departing.is_none() && !state.restore_pending && !state.dirty && !state.stopping
        {
            state = match shared.wake.wait(state) {
                Ok(state) => state,
                Err(_) => return,
            };
        }
        if let Some((identity, revision, saved)) = state.departing.take() {
            drop(state);
            if let Some(root) = &root {
                if save(root, &identity, revision, saved).is_err() {
                    eprintln!(
                        "Response measurement metadata: departing snapshot write unavailable"
                    );
                }
            }
            continue;
        }
        let epoch = state.epoch;
        if state.restore_pending {
            let path = state.association.clone();
            state.restore_pending = false;
            drop(state);
            let loaded = root
                .as_ref()
                .zip(workspace.as_ref())
                .zip(path.as_ref())
                .ok_or_else(|| "Metadata storage unavailable".to_string())
                .and_then(|((root, workspace), path)| {
                    let identity = Identity::read(path, workspace)?;
                    let saved = load(root, &identity)?;
                    Ok((identity, saved))
                });
            let Ok(mut state) = shared.state.lock() else {
                return;
            };
            if !apply_restore(&mut state, epoch, loaded) {
                continue;
            }
            publish(
                state
                    .receipt
                    .measurements
                    .snapshot(clock.elapsed().as_millis() as u64),
            );
            continue;
        }
        let revision = state.receipt.measurements.statistics.revision;
        let write = state
            .identity
            .clone()
            .zip(root.as_ref())
            .map(|(identity, root)| {
                (
                    identity,
                    root.clone(),
                    state.receipt.measurements.statistics.saved(),
                )
            });
        state.dirty = false;
        let stopping = state.stopping;
        drop(state);
        if let Some((identity, root, saved)) = write {
            let success = save(&root, &identity, revision, saved).is_ok();
            let Ok(mut state) = shared.state.lock() else {
                return;
            };
            if state.epoch == epoch {
                state.receipt.measurements.persistence =
                    if success && state.receipt.measurements.statistics.revision == revision {
                        Persistence::Saved
                    } else if success {
                        Persistence::Loading
                    } else {
                        Persistence::Unavailable
                    };
                publish(
                    state
                        .receipt
                        .measurements
                        .snapshot(clock.elapsed().as_millis() as u64),
                );
            }
        }
        if stopping {
            return;
        }
    }
}

#[cfg(test)]
#[path = "measurement_storage/tests.rs"]
mod tests;

#[cfg(test)]
#[path = "measurement_storage/test_support.rs"]
mod test_support;
