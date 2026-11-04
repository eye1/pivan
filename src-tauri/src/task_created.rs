//! Private publication receipts. Native registration, not shell text, owns provenance.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[cfg(test)]
use std::process::Command;

mod notification;
mod pending;
mod publication;
mod ready;

use pivan_domain::task_authority::Receipt;
use pivan_domain::task_authority::RETENTION_SECONDS;
const MAX_RECEIPTS: usize = 64;

/// The installer ships this descriptor with the producer. Missing/older tooling
/// explicitly uses legacy compatibility; failed current receipts never do.
pub(crate) fn producer_supports_receipts(runtime_root: &Path) -> bool {
    fs::read(runtime_root.join("task-created-protocol.json"))
        .ok()
        .filter(|raw| raw.len() <= 1024)
        .and_then(|raw| serde_json::from_slice::<serde_json::Value>(&raw).ok())
        .is_some_and(|value| value["schemaVersion"] == 1 && value["taskCreatedReceipt"] == 1)
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Context {
    schema_version: u8,
    origin: String,
    workspace_root: PathBuf,
    session_path: PathBuf,
    created_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    pub(crate) capable: bool,
    origin: Option<String>,
    acknowledged_sequence: u64,
    receipts: Vec<Receipt>,
    pending_publications: Vec<pending::PendingPublication>,
    pub(crate) diagnostics: Vec<String>,
}

pub(crate) struct Channel {
    pub(crate) directory: PathBuf,
    pub(crate) session_path: PathBuf,
    context: Context,
    accepted: std::collections::HashMap<PathBuf, Receipt>,
    pending_publications: std::collections::HashMap<PathBuf, pending::PendingPublication>,
    _owner: fs::File,
    attempts: std::collections::HashMap<PathBuf, u8>,
    acknowledged_sequence: u64,
    invalidated: bool,
    directory_identity: notification::Identity,
    notification: Option<notification::Notification>,
    ready_consent: Option<bool>,
    implementation_overrides: Option<ready::ImplementationOverrides>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

// Optional observation binding, not publication/start authority. Old channels
// without this marker remain usable but cannot supply planner-model evidence.
fn bind_planner_history(directory: &Path, context: &Context) {
    let result = (|| -> Result<(), String> {
        let mut file = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
        file.write_all(&serde_json::to_vec(context).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        file.persist(directory.join("planner-history.json"))
            .map_err(|e| e.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        eprintln!("planner-model: live history binding unavailable; provenance remains Unknown");
    }
}

fn claim(directory: &Path) -> Result<fs::File, String> {
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(directory.join("owner.lock"))
        .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        // Kernel releases ownership on crash; two apps cannot resume the same origin concurrently.
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("task-created origin already active in another session".into());
        }
    }
    Ok(file)
}

impl Channel {
    pub(crate) fn provision(
        root: &Path,
        session_root: &Path,
        workspace: &Path,
        rpc_id: &str,
        resume: Option<&str>,
    ) -> Result<Option<Self>, String> {
        if resume.is_none() && !rpc_id.starts_with("guided-create-task-") {
            return Ok(None);
        }
        fs::create_dir_all(root).map_err(|e| e.to_string())?;
        let workspace = workspace.canonicalize().map_err(|e| e.to_string())?;
        // Bounded retention scan; never silently drop a known origin past the scan limit.
        let entries = fs::read_dir(root)
            .map_err(|e| e.to_string())?
            .take(257)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        if entries.len() > 256 {
            return Err("task-created channel retention capacity exceeded".into());
        }
        let mut retained = entries.len();
        for entry in entries {
            let directory = entry.path();
            if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let Ok(raw) = fs::read(directory.join("context.json")) else {
                continue;
            };
            if raw.len() > 16384 {
                continue;
            }
            let Ok(context) = serde_json::from_slice::<Context>(&raw) else {
                continue;
            };
            let modified_at = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|t| t.as_secs())
                .unwrap_or(context.created_at);
            if now().saturating_sub(modified_at.max(context.created_at)) > RETENTION_SECONDS {
                if let Ok(_owner) = claim(&directory) {
                    if fs::remove_dir_all(&directory).is_ok() {
                        retained -= 1;
                    }
                }
                continue;
            }
            if context.schema_version != 1 {
                return Err("unsupported task-created context version".into());
            }
            if resume.is_some_and(|p| Path::new(p) == context.session_path)
                && context.workspace_root == workspace
            {
                let owner = claim(&directory)?;
                let acknowledged_sequence = match fs::read_to_string(directory.join("acknowledged"))
                {
                    Ok(raw) => raw
                        .trim()
                        .parse::<u64>()
                        .map_err(|_| "invalid task-created acknowledgment")?,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
                    Err(e) => return Err(format!("task-created acknowledgment unavailable: {e}")),
                };
                bind_planner_history(&directory, &context);
                return Ok(Some(Self {
                    session_path: context.session_path.clone(),
                    directory_identity: notification::identity(&directory)?,
                    notification: None,
                    directory,
                    context,
                    accepted: Default::default(),
                    pending_publications: Default::default(),
                    _owner: owner,
                    attempts: Default::default(),
                    acknowledged_sequence,
                    invalidated: false,
                    ready_consent: None,
                    implementation_overrides: None,
                }));
            }
        }
        if resume.is_some() || !rpc_id.starts_with("guided-create-task-") {
            return Ok(None);
        }
        if retained >= 256 {
            return Err("task-created channel retention capacity exceeded".into());
        }
        let directory = tempfile::Builder::new()
            .prefix("origin-")
            .tempdir_in(root)
            .map_err(|e| e.to_string())?
            .keep();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        fs::create_dir_all(session_root).map_err(|e| e.to_string())?;
        let origin = directory
            .file_name()
            .ok_or("channel directory has no origin")?
            .to_string_lossy()
            .into_owned();
        let session_path = session_root.join(format!("guided-create-{origin}.jsonl"));
        let context = Context {
            schema_version: 1,
            origin,
            workspace_root: workspace,
            session_path: session_path.clone(),
            created_at: now(),
        };
        fs::write(
            directory.join("context.json"),
            serde_json::to_vec(&context).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let owner = claim(&directory)?;
        bind_planner_history(&directory, &context);
        Ok(Some(Self {
            directory_identity: notification::identity(&directory)?,
            notification: None,
            directory,
            session_path,
            context,
            accepted: Default::default(),
            pending_publications: Default::default(),
            _owner: owner,
            attempts: Default::default(),
            acknowledged_sequence: 0,
            invalidated: false,
            ready_consent: None,
            implementation_overrides: None,
        }))
    }

    pub(crate) fn ensure_current_directory(&self) -> Result<(), String> {
        if self.invalidated || notification::identity(&self.directory)? != self.directory_identity {
            return Err("publication origin unavailable or replaced".into());
        }
        Ok(())
    }

    pub(crate) fn attach_notifications(
        &mut self,
        sink: impl Fn(bool) + Send + 'static,
    ) -> Result<(), String> {
        self.ensure_current_directory()?;
        if self
            .notification
            .as_ref()
            .is_some_and(|watch| !watch.is_active())
        {
            self.notification = None;
        }
        if self.notification.is_none() {
            self.notification = Some(notification::Notification::start(
                self.directory.clone(),
                self.directory_identity.clone(),
                sink,
            )?);
        }
        Ok(())
    }

    pub(crate) fn acknowledge_current(
        &mut self,
        workspace: &Path,
        origin: &str,
        event_id: &str,
    ) -> Result<(), String> {
        if self.invalidated
            || workspace != self.context.workspace_root
            || origin != self.context.origin
            || notification::identity(&self.directory)? != self.directory_identity
        {
            return Err("publication acknowledgment origin unavailable".into());
        }
        self.acknowledge(event_id)
    }

    fn validate(
        &self,
        receipt: &Receipt,
        selected_workspace: &Path,
    ) -> Result<Receipt, &'static str> {
        pivan_application::task_authority::publication::validate(
            &publication::NativePublication,
            pivan_application::task_authority::publication::Origin {
                origin: &self.context.origin,
                workspace: &self.context.workspace_root,
                created_at: self.context.created_at,
            },
            receipt,
            selected_workspace,
        )
    }

    pub(crate) fn reconcile(
        &mut self,
        workspace: &Path,
        acknowledged_origin: Option<&str>,
        acknowledged_event_id: Option<&str>,
    ) -> Result<Snapshot, String> {
        let mut snapshot = self.snapshot(workspace);
        if !self.invalidated && acknowledged_origin == Some(self.context.origin.as_str()) {
            if let Some(event_id) = acknowledged_event_id {
                self.acknowledge(event_id)?;
                snapshot.acknowledged_sequence = self.acknowledged_sequence;
            }
        }
        Ok(snapshot)
    }

    fn acknowledge(&mut self, event_id: &str) -> Result<(), String> {
        let receipt = self
            .accepted
            .values()
            .find(|r| r.event_id == event_id)
            .ok_or("cannot acknowledge an unvalidated creation receipt")?;
        let sequence = receipt.sequence;
        if sequence <= self.acknowledged_sequence {
            return Ok(());
        }
        let mut temporary =
            tempfile::NamedTempFile::new_in(&self.directory).map_err(|e| e.to_string())?;
        write!(temporary, "{sequence}").map_err(|e| e.to_string())?;
        temporary.as_file().sync_all().map_err(|e| e.to_string())?;
        temporary
            .persist(self.directory.join("acknowledged"))
            .map_err(|e| e.to_string())?;
        self.acknowledged_sequence = sequence;
        // Retain the latest assignment for explicit resume, not all consumed intermediates.
        if self.ready_consent == Some(true) {
            return Ok(()); // Per-ticket handoff still needs every publication, not just latest assignment.
        }
        let older: Vec<_> = self
            .accepted
            .iter()
            .filter(|(_, r)| r.sequence < sequence)
            .map(|(p, _)| p.clone())
            .collect();
        for path in older {
            fs::remove_file(&path).map_err(|e| e.to_string())?;
            self.accepted.remove(&path);
            self.attempts.remove(&path);
        }
        Ok(())
    }

    pub(crate) fn is_live_planner(&self) -> bool {
        !self.invalidated
    }

    pub(crate) fn invalidate(&mut self) -> Result<(), String> {
        self.invalidated = true;
        self.notification = None;
        match fs::remove_file(self.directory.join("planner-history.json")) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("planner-model history binding could not be invalidated".into()),
        }
    }

    pub(crate) fn snapshot(&mut self, workspace: &Path) -> Snapshot {
        let mut snapshot = Snapshot {
            capable: true,
            origin: Some(self.context.origin.clone()),
            acknowledged_sequence: self.acknowledged_sequence,
            receipts: vec![],
            pending_publications: self.pending_publications.values().cloned().collect(),
            diagnostics: vec![],
        };
        if self.invalidated
            || notification::identity(&self.directory).ok().as_ref()
                != Some(&self.directory_identity)
        {
            snapshot
                .diagnostics
                .push("origin-session-switched: reconnect the originating guided session".into());
            return snapshot;
        }
        let Ok(entries) = fs::read_dir(&self.directory) else {
            snapshot.diagnostics.push("channel-unavailable".into());
            return snapshot;
        };
        for entry in entries
            .take(256)
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("receipt-"))
            .take(MAX_RECEIPTS)
        {
            let path = entry.path();
            if let Some(receipt) = self.accepted.get(&path) {
                if workspace == self.context.workspace_root
                    && now().saturating_sub(receipt.published_at) <= RETENTION_SECONDS
                {
                    snapshot.receipts.push(receipt.clone());
                }
                continue;
            }
            let attempts = self.attempts.entry(path.clone()).or_default();
            if *attempts >= 30 {
                if snapshot.diagnostics.len() < 8 {
                    snapshot.diagnostics.push(format!(
                        "{}: recovery-exhausted",
                        entry.file_name().to_string_lossy()
                    ));
                }
                continue;
            }
            *attempts += 1;
            let result = (|| {
                let metadata = fs::symlink_metadata(&path).map_err(|_| "receipt-unavailable")?;
                if !metadata.is_file() || metadata.len() > 16384 {
                    return Err("invalid-receipt-size-or-type");
                }
                let mut options = fs::OpenOptions::new();
                options.read(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    options.custom_flags(libc::O_NOFOLLOW);
                }
                let file = options.open(&path).map_err(|_| "receipt-unavailable")?;
                let mut raw = Vec::new();
                file.take(16385)
                    .read_to_end(&mut raw)
                    .map_err(|_| "receipt-unavailable")?;
                if raw.len() > 16384 {
                    return Err("invalid-receipt-size-or-type");
                }
                let receipt: Receipt =
                    serde_json::from_slice(&raw).map_err(|_| "invalid-schema")?;
                self.validate(&receipt, workspace)
            })();
            match result {
                Ok(receipt) => {
                    self.accepted.insert(path, receipt.clone());
                    snapshot.receipts.push(receipt);
                }
                Err(reason) => {
                    if snapshot.diagnostics.len() < 8 {
                        snapshot
                            .diagnostics
                            .push(format!("{}: {reason}", entry.file_name().to_string_lossy()));
                    }
                }
            }
        }
        snapshot.receipts.sort_by_key(|r| r.sequence);
        if snapshot
            .receipts
            .windows(2)
            .any(|r| r[0].sequence == r[1].sequence)
        {
            snapshot.receipts.clear();
            snapshot.diagnostics.push("ambiguous-sequence".into());
        }
        snapshot
    }
}

pub(crate) fn unsupported() -> Snapshot {
    Snapshot {
        capable: false,
        origin: None,
        acknowledged_sequence: 0,
        receipts: vec![],
        pending_publications: vec![],
        diagnostics: vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retained_receipt_projects_identity_without_rewriting_publication() {
        let temporary = tempfile::tempdir().unwrap();
        let workspace = temporary.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let workspace = workspace.canonicalize().unwrap();
        let git = |args: &[&str]| {
            let output = Command::new("git")
                .arg("-C")
                .arg(&workspace)
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        };
        git(&["init"]);
        git(&["config", "user.name", "Fixture"]);
        git(&["config", "user.email", "fixture@example.test"]);
        let old = "epics/E0001-example/T001-example";
        let new = "epics/E0001-example/T0001-example";
        fs::create_dir_all(workspace.join(old)).unwrap();
        fs::write(
            workspace.join(old).join("checklist.md"),
            "# Task T001 — Fixture\n",
        )
        .unwrap();
        git(&["add", "."]);
        git(&["commit", "-m", "historical publication"]);
        let commit = git(&["rev-parse", "HEAD"]);
        let channel = Channel::provision(
            &temporary.path().join("receipts"),
            &temporary.path().join("sessions"),
            &workspace,
            "guided-create-task-migration",
            None,
        )
        .unwrap()
        .unwrap();
        let receipt = Receipt {
            schema_version: 1,
            kind: "task-created".into(),
            event_id: commit.clone(),
            origin: channel.context.origin.clone(),
            workspace_root: workspace.clone(),
            task_path: old.into(),
            task_id: "T001".into(),
            commit,
            sequence: 1,
            published_at: now(),
        };
        assert_eq!(
            channel.validate(&receipt, &workspace).err(),
            Some("task-id-migration-required")
        );
        fs::rename(workspace.join(old), workspace.join(new)).unwrap();
        fs::create_dir_all(workspace.join(".pivan")).unwrap();
        fs::write(
            workspace.join(pivan_domain::task::identity::ASSOCIATIONS_FILE),
            serde_json::json!({"schemaVersion": 1, "paths": {old: new}}).to_string(),
        )
        .unwrap();
        let projected = channel.validate(&receipt, &workspace).unwrap();
        assert_eq!(projected.task_id, "T0001");
        assert_eq!(projected.task_path, new);
        assert_eq!(projected.commit, receipt.commit);
        assert_eq!(receipt.task_id, "T001");
        assert_eq!(receipt.task_path, old);
        // The new path is deliberately absent from the immutable publication commit.
        let output = Command::new("git")
            .arg("-C")
            .arg(&workspace)
            .args([
                "cat-file",
                "-e",
                &format!("{}:{new}/checklist.md", receipt.commit),
            ])
            .output()
            .unwrap();
        assert!(!output.status.success());
    }
    #[test]
    fn channel_is_guided_scoped_and_resumes_only_exact_registered_path() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("channels");
        assert!(
            Channel::provision(&root, temp.path(), temp.path(), "manual", None)
                .unwrap()
                .is_none()
        );
        let a = Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "guided-create-task-a",
            None,
        )
        .unwrap()
        .unwrap();
        let b = Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "guided-create-task-b",
            None,
        )
        .unwrap()
        .unwrap();
        assert_ne!(a.context.origin, b.context.origin);
        assert_eq!(
            fs::read(a.directory.join("planner-history.json")).unwrap(),
            fs::read(a.directory.join("context.json")).unwrap()
        );
        assert!(Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "resume",
            a.session_path.to_str()
        )
        .is_err());
        let session_path = a.session_path.clone();
        let origin = a.context.origin.clone();
        drop(a);
        let resumed = Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "resume",
            session_path.to_str(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(origin, resumed.context.origin);
        assert!(resumed.directory.join("planner-history.json").is_file());
        assert!(Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "resume",
            Some("/foreign/session.jsonl")
        )
        .unwrap()
        .is_none());
    }
    #[test]
    fn retention_preserves_history_and_counts_unreadable_origins_toward_capacity() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("channels");
        let mut old = Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "guided-create-task-old",
            None,
        )
        .unwrap()
        .unwrap();
        let history = old.session_path.clone();
        fs::write(&history, "ordinary Pi history").unwrap();
        old.context.created_at = 1;
        fs::write(
            old.directory.join("context.json"),
            serde_json::to_vec(&old.context).unwrap(),
        )
        .unwrap();
        let directory = old.directory.clone();
        drop(old);
        fs::File::open(&directory)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(UNIX_EPOCH))
            .unwrap();
        let current = Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "guided-create-task-new",
            None,
        )
        .unwrap()
        .unwrap();
        assert!(!directory.exists());
        assert_eq!(fs::read_to_string(&history).unwrap(), "ordinary Pi history");
        for i in 0..255 {
            fs::create_dir(root.join(format!("incomplete-{i}"))).unwrap();
        }
        assert!(Channel::provision(
            &root,
            temp.path(),
            temp.path(),
            "guided-create-task-full",
            None
        )
        .is_err());
        assert_eq!(fs::read_dir(root).unwrap().count(), 256);
        drop(current);
    }

    #[test]
    fn producer_capability_distinguishes_old_tooling_without_parsing_commands() {
        let temp = tempfile::tempdir().unwrap();
        assert!(!producer_supports_receipts(temp.path()));
        fs::write(
            temp.path().join("task-created-protocol.json"),
            include_str!("../../tools/pivan-harness/runtime/task-created-protocol.json"),
        )
        .unwrap();
        assert!(producer_supports_receipts(temp.path()));
        fs::write(
            temp.path().join("task-created-protocol.json"),
            r#"{"schemaVersion":2,"taskCreatedReceipt":2}"#,
        )
        .unwrap();
        assert!(!producer_supports_receipts(temp.path()));
    }

    #[test]
    fn shared_wire_contract_decodes() {
        let receipt: Receipt = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/task-created-v1.json"
        ))
        .unwrap();
        assert_eq!(receipt.task_id, "T0002");
        assert_eq!(receipt.kind, "task-created");
    }

    #[test]
    fn actual_helper_publication_reconciles_and_replays() {
        let temp = tempfile::tempdir().unwrap();
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let prepare = Command::new("python3").args(["-c", "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from test_rh_create_task_stub import init_repo_with_remote; init_repo_with_remote(Path(sys.argv[2]))"])
            .arg(repo.join("tools/pivan-harness/tests/agent")).arg(temp.path()).output().unwrap();
        assert!(
            prepare.status.success(),
            "{}",
            String::from_utf8_lossy(&prepare.stderr)
        );
        let workspace = temp.path().join("ws").canonicalize().unwrap();
        let mut channel = Channel::provision(
            &temp.path().join("channels"),
            temp.path(),
            &workspace,
            "guided-create-task-real",
            None,
        )
        .unwrap()
        .unwrap();
        let (hints, events) = std::sync::mpsc::channel();
        channel
            .attach_notifications(move |available| {
                let _ = hints.send(available);
            })
            .unwrap();
        let result = Command::new("python3")
            .arg(workspace.join("scripts/agent/rh-create-task-stub.py"))
            .args([
                "epics/E9999-test-epic",
                "created",
                "--title",
                "Actual helper publication",
            ])
            .env("PIVAN_HARNESS_VERSION", "2.7.0-native-fixture")
            .env(
                "PIVAN_TERMINAL_READINESS_CAPABILITY",
                "{obsolete malformed report capability",
            )
            .env("PIVAN_WORKSPACE_ROOT", &workspace)
            .env("PIVAN_TASK_CREATED_CHANNEL", &channel.directory)
            .env_remove("PIVAN_HARNESS_RUNTIME_ROOT")
            .env_remove("PIVAN_HARNESS_PYTHON")
            .current_dir(&workspace)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        assert!(
            events
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap(),
            "actual helper rename must notify"
        );
        let snapshot = channel.snapshot(&workspace);
        assert!(
            snapshot.diagnostics.is_empty(),
            "{:?}",
            snapshot.diagnostics
        );
        assert_eq!(snapshot.receipts.len(), 1);
        let receipt = &snapshot.receipts[0];
        assert_eq!(receipt.task_id, "T0001");
        let task = workspace.join(&receipt.task_path);
        for name in ["terminal-evidence.json", "terminal-readiness.json", ".lock"] {
            assert!(!task.join(name).exists(), "Publication created {name}");
        }
        let metadata = pivan_domain::task::metadata::parse_kanban_metadata(
            &fs::read_to_string(task.join("kanban.json")).unwrap(),
        );
        assert!(metadata.warnings.is_empty());
        assert_eq!(
            metadata.created_with_pivan_version.as_deref(),
            Some("2.7.0-native-fixture")
        );
        assert!(metadata.first_implementation_pivan_version.is_none());
        assert!(metadata.scheduler.is_none());
        assert!(metadata.owner_session.is_none());
        assert_eq!(
            channel.snapshot(&workspace).receipts[0].event_id,
            receipt.event_id
        );
        let mut foreign = receipt.clone();
        foreign.origin = "foreign".into();
        assert_eq!(
            channel.validate(&foreign, &workspace).map(|_| ()),
            Err("invalid-origin")
        );
        let mut traversal = receipt.clone();
        traversal.task_path = "epics/../T0001-created".into();
        assert_eq!(
            channel.validate(&traversal, &workspace).map(|_| ()),
            Err("invalid-task-path")
        );
        assert!(channel.acknowledge("unknown-event").is_err());
        assert!(channel
            .acknowledge_current(&workspace, "foreign", &receipt.event_id)
            .is_err());
        channel
            .acknowledge_current(&workspace, &receipt.origin, &receipt.event_id)
            .unwrap();
        assert_eq!(channel.snapshot(&workspace).acknowledged_sequence, 1);
        let session_path = channel.session_path.clone();
        let origin = channel.context.origin.clone();
        drop(channel);
        let mut channel = Channel::provision(
            &temp.path().join("channels"),
            temp.path(),
            &workspace,
            "resumed",
            session_path.to_str(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(channel.context.origin, origin);
        let replay = channel.snapshot(&workspace);
        assert_eq!(replay.acknowledged_sequence, 1);
        assert_eq!(replay.receipts[0].event_id, receipt.event_id);
        let second = Command::new("python3")
            .arg(workspace.join("scripts/agent/rh-create-task-stub.py"))
            .args([
                "epics/E9999-test-epic",
                "second",
                "--title",
                "Second publication",
            ])
            .env_remove("PIVAN_TERMINAL_READINESS_CAPABILITY")
            .env("PIVAN_WORKSPACE_ROOT", &workspace)
            .env("PIVAN_TASK_CREATED_CHANNEL", &channel.directory)
            .env_remove("PIVAN_HARNESS_RUNTIME_ROOT")
            .env_remove("PIVAN_HARNESS_PYTHON")
            .current_dir(&workspace)
            .output()
            .unwrap();
        assert!(
            second.status.success(),
            "{}",
            String::from_utf8_lossy(&second.stderr)
        );
        let snapshot = channel.snapshot(&workspace);
        assert_eq!(snapshot.receipts.len(), 2);
        assert_eq!(snapshot.receipts[1].task_id, "T0002");
        channel.acknowledge(&snapshot.receipts[1].event_id).unwrap();
        assert_eq!(channel.snapshot(&workspace).receipts.len(), 1);
        assert_eq!(channel.acknowledged_sequence, 2);
        #[cfg(unix)]
        {
            let outside = temp.path().join("outside");
            fs::create_dir(&outside).unwrap();
            std::os::unix::fs::symlink(
                &outside,
                workspace.join("epics/E9999-test-epic/T0999-symlink"),
            )
            .unwrap();
            let mut escaped = receipt.clone();
            escaped.task_id = "T0999".into();
            escaped.task_path = "epics/E9999-test-epic/T0999-symlink".into();
            assert_eq!(
                channel.validate(&escaped, &workspace).map(|_| ()),
                Err("outside-workspace")
            );
        }
        assert!(channel.is_live_planner());
        assert!(channel.directory.join("planner-history.json").is_file());
        channel.invalidate().unwrap();
        assert!(!channel.directory.join("planner-history.json").exists());
        assert!(!channel.is_live_planner());
        assert!(channel.snapshot(&workspace).receipts.is_empty());
    }

    #[test]
    fn invalid_and_oversized_receipts_fail_closed() {
        let temp = tempfile::tempdir().unwrap();
        let mut channel = Channel::provision(
            &temp.path().join("channels"),
            temp.path(),
            temp.path(),
            "guided-create-task-a",
            None,
        )
        .unwrap()
        .unwrap();
        fs::write(channel.directory.join("receipt-1.json"), "{}").unwrap();
        fs::write(channel.directory.join("receipt-2.json"), vec![b'x'; 16385]).unwrap();
        let snapshot = channel.snapshot(&temp.path().canonicalize().unwrap());
        assert!(snapshot.receipts.is_empty());
        assert_eq!(snapshot.diagnostics.len(), 2);
        for _ in 0..30 {
            channel.snapshot(&temp.path().canonicalize().unwrap());
        }
        let exhausted = channel.snapshot(&temp.path().canonicalize().unwrap());
        assert!(exhausted
            .diagnostics
            .iter()
            .all(|d| d.contains("recovery-exhausted")));
    }
}
