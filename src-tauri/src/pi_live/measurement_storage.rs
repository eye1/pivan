//! Session-bound numeric metadata IO. One worker orders restore and atomic coalesced writes.
use super::measurement::ReceiptMeasurements;
use pivan_domain::pi_live::{
    call_statistics::SavedStatistics,
    measurement::{Persistence, Snapshot},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    os::unix::fs::OpenOptionsExt,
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
            .map_err(|_| "Saved session unavailable")?;
        if !fs::metadata(&transcript).is_ok_and(|m| m.is_file()) {
            return Err("Session is not a file".into());
        }
        let workspace = workspace
            .canonicalize()
            .map_err(|_| "Workspace unavailable")?;
        let mut header = String::new();
        BufReader::new(
            File::open(&transcript)
                .map_err(|_| "Session unavailable")?
                .take(8192),
        )
        .read_line(&mut header)
        .map_err(|_| "Session header unavailable")?;
        if !header.ends_with('\n') {
            return Err("Session header exceeds bound".into());
        }
        let value: Value = serde_json::from_str(&header).map_err(|_| "Invalid session header")?;
        if value["type"] != "session" {
            return Err("Missing session header".into());
        }
        let cwd = value["cwd"].as_str().ok_or("Missing session workspace")?;
        if Path::new(cwd).canonicalize().ok().as_ref() != Some(&workspace) {
            return Err("Foreign session workspace".into());
        }
        let header_id = value["id"]
            .as_str()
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
fn load(root: &Path, identity: &Identity) -> Result<Option<SavedStatistics>, String> {
    load_file(root, identity, false)
}

fn load_file(
    root: &Path,
    identity: &Identity,
    legacy: bool,
) -> Result<Option<SavedStatistics>, String> {
    let path = root.join(if legacy {
        identity.filename()
    } else {
        identity.text_filename()
    });
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return if legacy {
                Ok(None)
            } else {
                load_file(root, identity, true)
            }
        }
        Err(_) => return Err("Numeric snapshot unavailable".into()),
    };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("Snapshot is not a regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Snapshot read failed")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Oversized numeric snapshot".into());
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid numeric snapshot")?;
    if legacy
        && (value["statistics"]["summary"].get("text").is_some()
            || value["statistics"]["records"]
                .as_array()
                .is_some_and(|records| records.iter().any(|r| r.get("text").is_some())))
    {
        return Err("Text facts in legacy snapshot".into());
    }
    let saved: Envelope = serde_json::from_value(value).map_err(|_| "Invalid numeric snapshot")?;
    if (if legacy {
        !matches!(saved.schema_version, 1 | 2)
    } else {
        saved.schema_version != 3
    }) || (legacy
        && (saved.statistics.summary.text != Default::default()
            || saved.statistics.records.iter().any(|r| r.text.is_some())))
        || (saved.schema_version == 1
            && (saved.statistics.summary.answer != Default::default()
                || saved.statistics.records.iter().any(|r| r.answer.is_some())))
        || saved.identity != *identity
        || saved.revision == 0
        || !saved.statistics.valid()
    {
        return Err("Unsupported or inconsistent numeric snapshot".into());
    }
    Ok(Some(saved.statistics))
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
    // Revalidate explicit identity; deletion/replacement never creates new session metadata.
    if Identity::read(
        Path::new(&identity.transcript),
        Path::new(&identity.workspace),
    )? != *identity
    {
        return Err("Saved session identity changed".into());
    }
    fs::create_dir_all(root).map_err(|_| "Metadata directory unavailable")?;
    let bytes = serde_json::to_vec(&Envelope {
        schema_version: 3,
        identity: identity.clone(),
        revision: revision.max(1),
        statistics,
    })
    .map_err(|_| "Snapshot encoding failed")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Oversized numeric snapshot".into());
    }
    let mut file =
        tempfile::NamedTempFile::new_in(root).map_err(|_| "Snapshot preparation failed")?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "Snapshot write failed")?;
    file.persist(root.join(identity.text_filename()))
        .map_err(|_| "Snapshot replacement failed")?;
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
                // Restore cannot admit a new identity until this slot drains, so it stays bounded.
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
    /// Sample the live owner without IO, restore, publication or accumulator mutation.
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
        // Keep numeric publication serialized through the recovery cut. Lock order is
        // measurement -> recovery, the same as ordinary measurement publication.
        read(snapshot)
    }

    #[cfg(test)]
    fn observe(&mut self, value: &Value) {
        self.observe_at(value, self.clock.elapsed().as_millis() as u64);
    }

    pub(super) fn observe_at(&mut self, value: &Value, received_ms: u64) {
        let Ok(mut state) = self.shared.state.lock() else {
            return;
        };
        let before = state.receipt.measurements.statistics.revision;
        let changed_session = value["type"] == "response"
            && value["success"] == true
            && matches!(
                value["command"].as_str(),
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
        if value["type"] == "response"
            && value["command"] == "get_state"
            && value["success"] == true
        {
            if let Some(path) = value["data"]["sessionFile"]
                .as_str()
                .filter(|s| s.len() <= 4096 && Path::new(s).is_absolute())
            {
                let path = PathBuf::from(path);
                if state.association.as_ref() != Some(&path) {
                    // An unsolicited different identity cannot inherit the old accumulator.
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
                    // Initial restore can precede frontend progress-listener admission.
                    // The existing post-listener state refresh republishes current numeric
                    // facts without recounting, restoring again, or adding another poll.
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
mod tests {
    use super::*;

    #[test]
    fn generations_increase_and_remain_unique_across_threads() {
        let before = generation();
        let handles: Vec<_> = (0..8)
            .map(|_| {
                std::thread::spawn(|| {
                    let values: Vec<_> = (0..1000).map(|_| generation()).collect();
                    assert!(values.windows(2).all(|pair| pair[0] < pair[1]));
                    values
                })
            })
            .collect();
        let mut values: Vec<_> = handles
            .into_iter()
            .flat_map(|handle| handle.join().unwrap())
            .collect();
        let after = generation();
        assert!(values.iter().all(|value| before < *value && *value < after));
        values.sort_unstable();
        values.dedup();
        assert_eq!(values.len(), 8000);
    }

    fn session(root: &Path, name: &str) -> (PathBuf, Identity) {
        let path = root.join(format!("{name}.jsonl"));
        fs::write(
            &path,
            format!(
                "{}\n",
                serde_json::json!({"type":"session", "id":name, "cwd":root})
            ),
        )
        .unwrap();
        let identity = Identity::read(&path, root).unwrap();
        (path, identity)
    }
    #[test]
    fn atomic_versioned_bounded_numeric_snapshot_and_identity_isolation() {
        let temp = tempfile::tempdir().unwrap();
        let (path, identity) = session(temp.path(), "a");
        let (_, other) = session(temp.path(), "b");
        let bytes = fs::read(&path).unwrap();
        let root = temp.path().join("metadata");
        let mut statistics = pivan_domain::pi_live::call_statistics::Statistics::default();
        statistics.start();
        save(&root, &identity, 1, statistics.saved()).unwrap();
        assert_eq!(load(&root, &identity).unwrap().unwrap().summary.calls, 1);
        assert!(load(&root, &other).unwrap().is_none());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let file = root.join(identity.text_filename());
        let mut envelope: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        envelope["schemaVersion"] = serde_json::json!(99);
        fs::write(&file, serde_json::to_vec(&envelope).unwrap()).unwrap();
        assert!(load(&root, &identity).is_err());
        fs::write(&file, vec![b' '; MAX_BYTES as usize + 1]).unwrap();
        assert!(load(&root, &identity).is_err());
        fs::remove_file(&path).unwrap();
        assert!(save(&root, &identity, 2, statistics.saved()).is_err());
    }
    fn wait_for(
        receiver: &std::sync::mpsc::Receiver<Snapshot>,
        predicate: impl Fn(&Snapshot) -> bool,
    ) -> Snapshot {
        let deadline = Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let snapshot = receiver
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .expect("worker evidence within deadline");
            if predicate(&snapshot) {
                return snapshot;
            }
        }
    }

    #[test]
    fn existing_state_refresh_republishes_restored_answer_facts_without_recount_or_io() {
        use pivan_domain::pi_live::call_statistics::{Answer, Key, Outcome, Record, Statistics};
        let temp = tempfile::tempdir().unwrap();
        let (path, identity) = session(temp.path(), "answer");
        let root = temp.path().join("metadata");
        let mut old = Statistics::default();
        old.start();
        old.finish(Record {
            key: Key {
                generation: 1,
                attempt: 1,
            },
            outcome: Outcome::Completed,
            duration_ms: Some(9000),
            first_ms: Some(6000),
            output_tokens: Some(999.0),
            answer: Some(Answer {
                first_ms: Some(6000),
                output_ms: 3000,
                output_tokens: Some(60.0),
            }),
            text: Some(pivan_domain::pi_live::call_statistics::TextOutput {
                output_ms: 4000,
                output_tokens: Some(20.0),
            }),
        });
        save(&root, &identity, 1, old.saved()).unwrap();
        let (sender, receiver) = std::sync::mpsc::channel();
        let mut runtime = StoredMeasurements::new(
            Some(root.clone()),
            Some(temp.path().to_owned()),
            Instant::now(),
            move |s| {
                let _ = sender.send(s);
            },
        );
        let state = serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}});
        runtime.observe(&state);
        let early = wait_for(&receiver, |s| s.call_statistics.restored);
        let bytes = fs::read(root.join(identity.text_filename())).unwrap();
        runtime.observe(&state);
        let current = wait_for(&receiver, |s| s.sequence > early.sequence);
        assert_eq!(
            current.call_statistics.summary,
            early.call_statistics.summary
        );
        assert_eq!(current.call_statistics.summary.answer.first_ms_sum, 6000.0);
        assert_eq!(
            current.call_statistics.summary.answer.output_tokens_sum,
            60.0
        );
        assert_eq!(current.call_statistics.summary.answer.output_ms_sum, 3000.0);
        assert_eq!(current.call_statistics.summary.text.output_tokens_sum, 20.0);
        assert_eq!(current.call_statistics.summary.text.output_ms_sum, 4000.0);
        // Restored text-v3 facts never become new-basis runtime output.
        assert_eq!(current.model_output.finalized_tokens, 0);
        assert_eq!(current.model_output.active_tokens, 0);
        assert_eq!(current.model_output.finalized_attempts, 0);
        assert_eq!(
            fs::read(root.join(identity.text_filename())).unwrap(),
            bytes
        );
    }

    #[test]
    fn asynchronous_restore_reconciles_new_calls_and_switches_without_inheritance() {
        let temp = tempfile::tempdir().unwrap();
        let (a, identity) = session(temp.path(), "a");
        let (b, _) = session(temp.path(), "b");
        let root = temp.path().join("metadata");
        let mut old = pivan_domain::pi_live::call_statistics::Statistics::default();
        old.start();
        save(&root, &identity, 1, old.saved()).unwrap();
        let (sender, receiver) = std::sync::mpsc::channel();
        let mut runtime = StoredMeasurements::new(
            Some(root.clone()),
            Some(temp.path().to_owned()),
            Instant::now(),
            move |s| {
                let _ = sender.send(s);
            },
        );
        let state = |path: &Path| serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}});
        runtime.observe(&state(&a));
        runtime.observe(&serde_json::json!({"type":"turn_start"}));
        let snapshot = wait_for(&receiver, |s| {
            s.call_statistics.summary.calls == 2
                && s.call_statistics.persistence == Persistence::Saved
        });
        assert_eq!(snapshot.call_statistics.summary.incomplete, 1);
        assert_eq!(snapshot.call_statistics.summary.pending, 1);
        assert!(snapshot.call_statistics.restored);
        runtime.observe(&serde_json::json!({"type":"agent_settled"}));
        runtime.observe(
            &serde_json::json!({"type":"response","command":"switch_session","success":true}),
        );
        runtime.observe(&state(&b));
        let snapshot = wait_for(&receiver, |s| {
            s.call_statistics.summary.calls == 0
                && s.call_statistics.persistence == Persistence::Saved
        });
        assert!(!snapshot.call_statistics.restored);
        // Departing dirty A was serialized before B restore; reopen A must retain its terminal facts.
        runtime.observe(
            &serde_json::json!({"type":"response","command":"resume_session","success":true}),
        );
        runtime.observe(&state(&a));
        let snapshot = wait_for(&receiver, |s| {
            s.call_statistics.summary.calls == 2
                && s.call_statistics.persistence == Persistence::Saved
        });
        assert_eq!(snapshot.call_statistics.summary.pending, 0);
        assert_eq!(snapshot.call_statistics.summary.incomplete, 2);
        assert!(snapshot.call_statistics.summary.valid());
        drop(runtime);
        wait_for(&receiver, |s| {
            s.call_statistics.persistence == Persistence::Saved
        });
    }

    #[test]
    fn stale_restore_result_cannot_mutate_new_session_and_fresh_calls_merge_once() {
        let temp = tempfile::tempdir().unwrap();
        let (_, identity) = session(temp.path(), "a");
        let mut old = pivan_domain::pi_live::call_statistics::Statistics::default();
        old.start();
        let mut state = State {
            receipt: ReceiptMeasurements::new(50),
            epoch: 2,
            association: None,
            identity: None,
            restore_pending: false,
            dirty: false,
            stopping: false,
            departing: None,
        };
        state
            .receipt
            .observe(&serde_json::json!({"type":"turn_start"}), 0);
        assert!(!apply_restore(
            &mut state,
            1,
            Ok((identity.clone(), Some(old.saved())))
        ));
        assert_eq!(state.receipt.measurements.statistics.summary.calls, 1);
        assert!(state.identity.is_none());
        state.receipt.observe(&serde_json::json!({"type":"message_update","message":{"id":"fresh"},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":0}}), 1);
        state.receipt.observe(&serde_json::json!({"type":"message_update","message":{"id":"fresh"},"assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"{\"command\":\"fixture\"}"}}), 2);
        let tokens = state
            .receipt
            .measurements
            .current_snapshot(2)
            .model_output
            .active_tokens;
        assert!(tokens > 0);
        assert!(apply_restore(
            &mut state,
            2,
            Ok((identity, Some(old.saved())))
        ));
        assert_eq!(state.receipt.measurements.statistics.summary.calls, 2);
        assert_eq!(state.receipt.measurements.statistics.summary.pending, 1);
        assert_eq!(state.receipt.measurements.statistics.summary.incomplete, 1);
        assert_eq!(
            state
                .receipt
                .measurements
                .current_snapshot(3)
                .model_output
                .active_tokens,
            tokens
        );
        assert_eq!(
            state
                .receipt
                .measurements
                .current_snapshot(3)
                .model_output
                .finalized_tokens,
            0
        );
        assert!(state.receipt.measurements.restored);
    }

    #[test]
    fn streamed_chunks_do_not_queue_numeric_io_or_update_scalar_revision() {
        let temp = tempfile::tempdir().unwrap();
        let (path, _) = session(temp.path(), "a");
        let (sender, receiver) = std::sync::mpsc::channel();
        let mut runtime = StoredMeasurements::new(
            Some(temp.path().join("metadata")),
            Some(temp.path().to_owned()),
            Instant::now(),
            move |s| {
                let _ = sender.send(s);
            },
        );
        runtime.observe(&serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}}));
        wait_for(&receiver, |s| {
            s.call_statistics.persistence == Persistence::Saved
        });
        runtime.observe(&serde_json::json!({"type":"turn_start"}));
        wait_for(&receiver, |s| {
            s.call_statistics.summary.pending == 1
                && s.call_statistics.persistence == Persistence::Saved
        });
        let revision = runtime
            .shared
            .state
            .lock()
            .unwrap()
            .receipt
            .measurements
            .statistics
            .revision;
        for _ in 0..1000 {
            runtime.observe(&serde_json::json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"x"}}));
        }
        let state = runtime.shared.state.lock().unwrap();
        assert!(!state.dirty);
        assert!(state.departing.is_none());
        assert!(!state.restore_pending);
        assert_eq!(state.receipt.measurements.statistics.revision, revision);
        drop(state);
        drop(runtime);
    }

    #[test]
    fn legacy_bytes_and_evicted_scalars_survive_prospective_text_save() {
        use pivan_domain::pi_live::call_statistics::{
            Answer, Key, Outcome, Record, Statistics, TextOutput,
        };
        for version in [1, 2] {
            let temp = tempfile::tempdir().unwrap();
            let (_, identity) = session(temp.path(), "legacy");
            let root = temp.path().join("metadata");
            fs::create_dir(&root).unwrap();
            let mut old = Statistics::default();
            for attempt in 1..=250 {
                old.start();
                old.finish(Record {
                    key: Key {
                        generation: 1,
                        attempt,
                    },
                    outcome: Outcome::Completed,
                    duration_ms: Some(1000),
                    first_ms: Some(200),
                    output_tokens: Some(999.0),
                    answer: (version == 2).then_some(Answer {
                        first_ms: Some(200),
                        output_ms: 800,
                        output_tokens: Some(99.0),
                    }),
                    text: None,
                });
            }
            let mut value = serde_json::to_value(Envelope {
                schema_version: version,
                identity: identity.clone(),
                revision: 1,
                statistics: old.saved(),
            })
            .unwrap();
            value["statistics"]["summary"]
                .as_object_mut()
                .unwrap()
                .remove("text");
            let bytes = serde_json::to_vec(&value).unwrap();
            fs::write(root.join(identity.filename()), &bytes).unwrap();
            let saved = load(&root, &identity).unwrap().unwrap();
            assert_eq!(saved.summary.calls, 250);
            assert_eq!(saved.summary.text.rate_measured_count, 0);
            assert_eq!(saved.summary.output_tokens_sum, 249750.0);
            let mut current = Statistics::default();
            assert!(current.restore(saved));
            current.start();
            current.finish(Record {
                key: Key {
                    generation: 2,
                    attempt: 1,
                },
                outcome: Outcome::Completed,
                duration_ms: Some(401),
                first_ms: Some(350),
                output_tokens: None,
                answer: Some(Answer {
                    first_ms: Some(350),
                    output_ms: 0,
                    output_tokens: None,
                }),
                text: Some(TextOutput {
                    output_ms: 300,
                    output_tokens: Some(6.0),
                }),
            });
            save(&root, &identity, 2, current.saved()).unwrap();
            let restored = load(&root, &identity).unwrap().unwrap();
            assert_eq!(restored.summary.calls, 251);
            assert_eq!(restored.summary.text.output_tokens_sum, 6.0);
            assert_eq!(restored.summary.text.output_ms_sum, 300.0);
            assert_eq!(
                restored.summary.answer.output_tokens_sum,
                if version == 2 { 24750.0 } else { 0.0 }
            );
            assert_eq!(fs::read(root.join(identity.filename())).unwrap(), bytes);
            fs::write(root.join(identity.text_filename()), b"corrupt prospective").unwrap();
            assert!(load(&root, &identity).is_err()); // never hide corruption with legacy fallback
        }
    }

    #[test]
    fn write_failure_preserves_previous_atomic_snapshot() {
        let temp = tempfile::tempdir().unwrap();
        let (_, identity) = session(temp.path(), "a");
        let root = temp.path().join("metadata");
        fs::write(&root, b"not a directory").unwrap();
        let s = pivan_domain::pi_live::call_statistics::Statistics::default();
        assert!(save(&root, &identity, 1, s.saved()).is_err());
        assert_eq!(fs::read(&root).unwrap(), b"not a directory");
    }

    #[test]
    fn corrupt_storage_is_unavailable_and_never_overwritten_by_delivery() {
        let temp = tempfile::tempdir().unwrap();
        let (path, identity) = session(temp.path(), "a");
        let root = temp.path().join("metadata");
        fs::create_dir(&root).unwrap();
        let file = root.join(identity.filename());
        fs::write(&file, b"corrupt").unwrap();
        let (sender, receiver) = std::sync::mpsc::channel();
        let mut runtime = StoredMeasurements::new(
            Some(root),
            Some(temp.path().to_owned()),
            Instant::now(),
            move |s| {
                let _ = sender.send(s);
            },
        );
        runtime.observe(&serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"sessionFile":path}}));
        wait_for(&receiver, |s| {
            s.call_statistics.persistence == Persistence::Unavailable
        });
        runtime.observe(&serde_json::json!({"type":"turn_start"}));
        runtime.observe(&serde_json::json!({"type":"agent_settled"}));
        assert_eq!(fs::read(file).unwrap(), b"corrupt");
        drop(runtime);
    }

    #[test]
    fn foreign_or_missing_header_identity_fails_closed() {
        let temp = tempfile::tempdir().unwrap();
        let (path, _) = session(temp.path(), "a");
        let foreign = tempfile::tempdir().unwrap();
        assert!(Identity::read(&path, foreign.path()).is_err());
        fs::write(&path, "{\"type\":\"session\"}\n").unwrap();
        assert!(Identity::read(&path, temp.path()).is_err());
    }
}
