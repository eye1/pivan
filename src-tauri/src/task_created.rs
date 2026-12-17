use crate::writer_lock::{file_lease, FileLease, Resource};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[cfg(test)]
use std::process::Command;

mod creator_name;
mod launch_consent;
mod notification;
mod pending;
mod producer_compat;
mod publication;
pub(crate) use producer_compat::should_attempt_receipt_channel;
mod ready;

use pivan_domain::task_authority::Receipt;
use pivan_domain::task_authority::RETENTION_SECONDS;
const MAX_RECEIPTS: usize = 64;

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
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
    #[serde(skip_serializing_if = "Option::is_none")]
    creator_slug: Option<String>,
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
    owner: FileLease,
    attempts: std::collections::HashMap<PathBuf, u8>,
    acknowledged_sequence: u64,
    invalidated: bool,
    directory_identity: notification::Identity,
    notification: Option<notification::Notification>,
    creator_name_lease: Option<creator_name::Lease>,
    ready_consent: launch_consent::Consent,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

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

fn claim(directory: &Path) -> Result<FileLease, String> {
    file_lease(
        &directory.join("owner.lock"),
        Resource::CreatorOrigin,
        fs::File::options().create(true).truncate(false).write(true),
    )?
    .held()
}

fn scan_channels(
    entries: Vec<std::fs::DirEntry>,
    workspace: &std::path::Path,
    session_root: &std::path::Path,
    resume: Option<&str>,
) -> Result<(Option<Channel>, usize), String> {
    let mut retained = entries.len();
    for entry in entries {
        let directory = entry.path();
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let Ok(directory_identity) = notification::identity(&directory) else {
            continue;
        };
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
                if notification::identity(&directory).ok().as_ref() == Some(&directory_identity)
                    && fs::remove_dir_all(&directory).is_ok()
                {
                    retained -= 1;
                    if launch_consent::remove(&directory).is_err() {
                        eprintln!("task-ready: could not remove expired launch consent");
                    }
                }
            }
            continue;
        }
        if context.schema_version != 1 {
            return Err("unsupported task-created context version".into());
        }
        if resume.is_some_and(|p| Path::new(p) == context.session_path)
            && context.workspace_root == workspace
            && entry.file_name() == std::ffi::OsStr::new(&context.origin)
            && context.session_path
                == session_root.join(format!("guided-create-{}.jsonl", context.origin))
        {
            let owner = claim(&directory)?;
            if notification::identity(&directory)? != directory_identity
                || fs::read(directory.join("context.json")).map_err(|e| e.to_string())? != raw
            {
                return Err("publication origin unavailable or replaced".into());
            }
            let acknowledged_sequence = match fs::read_to_string(directory.join("acknowledged")) {
                Ok(raw) => raw
                    .trim()
                    .parse::<u64>()
                    .inspect_err(|e| {
                        eprintln!(
                            "[task-created] parse ack: {}",
                            sanitize_diagnostic(&e.to_string())
                        )
                    })
                    .map_err(|_e| "invalid task-created acknowledgment")?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
                Err(e) => return Err(format!("task-created acknowledgment unavailable: {e}")),
            };
            let ready_consent = launch_consent::restore(&directory, &context, &directory_identity);
            bind_planner_history(&directory, &context);
            return Ok((
                Some(Channel {
                    session_path: context.session_path.clone(),
                    directory_identity,
                    notification: None,
                    creator_name_lease: None,
                    directory,
                    context,
                    accepted: Default::default(),
                    pending_publications: Default::default(),
                    owner,
                    attempts: Default::default(),
                    acknowledged_sequence,
                    invalidated: false,
                    ready_consent,
                }),
                retained,
            ));
        }
    }
    Ok((None, retained))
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
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        let entries = fs::read_dir(&root)
            .map_err(|e| e.to_string())?
            .take(257)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        if entries.len() > 256 {
            return Err("task-created channel retention capacity exceeded".into());
        }
        let (found, retained) = scan_channels(entries, &workspace, session_root, resume)?;
        if let Some(channel) = found {
            return Ok(Some(channel));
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
            creator_name_lease: None,
            directory,
            session_path,
            context,
            accepted: Default::default(),
            pending_publications: Default::default(),
            owner,
            attempts: Default::default(),
            acknowledged_sequence: 0,
            invalidated: false,
            ready_consent: launch_consent::Consent::Fresh,
        }))
    }

    pub(crate) fn ensure_current_directory(&self) -> Result<(), String> {
        if self.invalidated {
            return Err("publication origin unavailable or replaced".into());
        }
        self.ensure_directory_binding()
    }

    fn ensure_directory_binding(&self) -> Result<(), String> {
        let identity = notification::identity(&self.directory).ok();
        if identity.as_ref() != Some(&self.directory_identity) {
            launch_consent::discard_replaced(&self.directory);
            return Err("publication origin unavailable or replaced".into());
        }
        if self
            .owner
            .verify(&self.directory.join("owner.lock"))
            .is_err()
        {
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
        if workspace != self.context.workspace_root
            || origin != self.context.origin
            || self.ensure_current_directory().is_err()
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
        self.ensure_current_directory()?;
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
        if self.expects_autostart() {
            return Ok(());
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
        self.ready_consent =
            launch_consent::Consent::Unavailable(self.ready_consent.launch_choice());
        self.creator_name_lease = None;
        self.notification = None;
        let identity = notification::identity(&self.directory).ok();
        if identity.as_ref() != Some(&self.directory_identity) {
            launch_consent::discard_replaced(&self.directory);
            return Ok(());
        }
        self.owner.verify(&self.directory.join("owner.lock"))?;
        launch_consent::remove(&self.directory)
            .inspect_err(|e| {
                eprintln!(
                    "[task-created] remove launch consent: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "launch consent could not be invalidated")?;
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
            creator_slug: None,
            receipts: vec![],
            pending_publications: self.pending_publications.values().cloned().collect(),
            diagnostics: vec![],
        };
        if self.ensure_current_directory().is_err() {
            snapshot
                .diagnostics
                .push("origin-session-switched: reconnect the originating guided session".into());
            return snapshot;
        }
        snapshot.creator_slug = self.creator_slug(workspace);
        snapshot.receipts = self.origin_receipts(workspace, &mut snapshot.diagnostics);
        snapshot
    }

    fn origin_receipts(&mut self, workspace: &Path, diagnostics: &mut Vec<String>) -> Vec<Receipt> {
        let Ok(entries) = fs::read_dir(&self.directory) else {
            diagnostics.push("channel-unavailable".into());
            return vec![];
        };
        let mut receipts = vec![];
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
                    receipts.push(receipt.clone());
                }
                continue;
            }
            let attempts = self.attempts.entry(path.clone()).or_default();
            if *attempts >= 30 {
                if diagnostics.len() < 8 {
                    diagnostics.push(format!(
                        "{}: recovery-exhausted",
                        entry.file_name().to_string_lossy()
                    ));
                }
                continue;
            }
            *attempts += 1;
            let result = (|| {
                let metadata = fs::symlink_metadata(&path)
                    .inspect_err(|e| {
                        eprintln!(
                            "[task-created] receipt metadata: {}",
                            sanitize_diagnostic(&e.to_string())
                        )
                    })
                    .map_err(|_e| "receipt-unavailable")?;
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
                let file = options
                    .open(&path)
                    .inspect_err(|e| {
                        eprintln!(
                            "[task-created] open receipt: {}",
                            sanitize_diagnostic(&e.to_string())
                        )
                    })
                    .map_err(|_e| "receipt-unavailable")?;
                let mut raw = Vec::new();
                file.take(16385)
                    .read_to_end(&mut raw)
                    .inspect_err(|e| {
                        eprintln!(
                            "[task-created] read receipt: {}",
                            sanitize_diagnostic(&e.to_string())
                        )
                    })
                    .map_err(|_e| "receipt-unavailable")?;
                if raw.len() > 16384 {
                    return Err("invalid-receipt-size-or-type");
                }
                let receipt: Receipt = serde_json::from_slice(&raw)
                    .inspect_err(|e| {
                        eprintln!(
                            "[task-created] parse receipt: {}",
                            sanitize_diagnostic(&e.to_string())
                        )
                    })
                    .map_err(|_e| "invalid-schema")?;
                self.validate(&receipt, workspace)
            })();
            match result {
                Ok(receipt) => {
                    self.accepted.insert(path, receipt.clone());
                    receipts.push(receipt);
                }
                Err(reason) if diagnostics.len() < 8 => {
                    diagnostics.push(format!("{}: {reason}", entry.file_name().to_string_lossy()));
                }
                Err(_) => {}
            }
        }
        receipts.sort_by_key(|r| r.sequence);
        if !receipts.iter().is_sorted_by(|a, b| a.sequence < b.sequence) {
            diagnostics.push("ambiguous-sequence".into());
            return vec![];
        }
        receipts
    }
}

pub(crate) fn unsupported() -> Snapshot {
    Snapshot {
        capable: false,
        origin: None,
        acknowledged_sequence: 0,
        creator_slug: None,
        receipts: vec![],
        pending_publications: vec![],
        diagnostics: vec![],
    }
}

#[cfg(test)]
mod tests;
