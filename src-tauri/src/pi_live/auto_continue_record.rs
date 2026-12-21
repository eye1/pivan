use chrono::{SecondsFormat, Utc};
use pivan_domain::pi_live::auto_continue::Model;
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
use serde_json::{json, Value};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
};

pub(super) const COORDINATOR_SKIP: &str =
    "Automatic continuation skipped: a delegated coordinator watches this task.";

pub(super) struct Target {
    path: PathBuf,
    trace: File,
    expected: String,
    card: Value,
    _writer: crate::writer_lock::MutationGuard,
    _admission: crate::task_resource_fence::AdmissionLease,
}

impl Target {
    pub(super) fn open(task: &str) -> Result<Self, String> {
        Self::open_in(
            &crate::workspace_ops::current_workspace_root()?,
            Path::new(task),
        )
    }

    fn open_in(root: &Path, task: &Path) -> Result<Self, String> {
        if task.canonicalize().map_err(|error| error.to_string())? != task {
            return Err("Kanban task directory is not canonical".into());
        }
        let (epic, task_name) = pivan_domain::workspace::files::screenshot_task_parts(root, task)?;
        let (Some(epic_id), Some(task_id)) = (epic.get(..5), task_name.get(..5)) else {
            return Err("Expected canonical epics/Edddd-slug/Tdddd-slug task".into());
        };
        let admission = crate::task_resource_fence::admit(root)?;
        let mut scratch = root.to_path_buf();
        for part in [WORKSPACE_SCRATCH_DIR, epic_id, task_id] {
            scratch.push(part);
            match fs::create_dir(&scratch) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error.to_string()),
            }
            if scratch.canonicalize().map_err(|error| error.to_string())? != scratch {
                return Err("Kanban writer directory is not canonical".into());
            }
        }
        let writer = crate::writer_lock::kanban(&scratch, std::time::Duration::ZERO)?
            .held()
            .inspect_err(|error| eprintln!("[Kanban automatic continuation] {error}"))?;
        let path = task.join("kanban.json");
        let card_file = File::options()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&path)
            .map_err(|error| error.to_string())?;
        let trace = OpenOptions::new()
            .append(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(task.join("trace.md"))
            .map_err(|error| error.to_string())?;
        if !card_file
            .metadata()
            .map_err(|error| error.to_string())?
            .is_file()
            || !trace
                .metadata()
                .map_err(|error| error.to_string())?
                .is_file()
        {
            return Err("Kanban or trace is not a regular file".into());
        }
        let mut expected = String::new();
        card_file
            .take(1_048_577)
            .read_to_string(&mut expected)
            .map_err(|error| error.to_string())?;
        if expected.len() > 1_048_576 {
            return Err("Kanban record is oversized".into());
        }
        let card: Value = serde_json::from_str(&expected).map_err(|error| error.to_string())?;
        if card.get("schemaVersion").and_then(Value::as_i64) != Some(1)
            || !card.get("scheduler").is_some_and(Value::is_object)
        {
            return Err("Unsupported Kanban scheduler record".into());
        }
        Ok(Self {
            path,
            trace,
            expected,
            card,
            _writer: writer,
            _admission: admission,
        })
    }

    pub(super) fn record(
        self,
        count: u8,
        cap: u8,
        model: &Model,
        escalated: bool,
        reason: Option<&str>,
    ) -> Result<(), String> {
        let now = Utc::now();
        let model = model.label();
        let mut target = self;
        let scheduler = target.scheduler()?;
        scheduler.insert(
            "autoContinue".into(),
            json!({
                "count": count, "cap": cap, "model": model, "escalated": escalated,
                "lastAt": now.to_rfc3339_opts(SecondsFormat::Secs, true), "stopReason": reason,
            }),
        );
        let entry = if let Some(reason) = reason {
            scheduler.insert("lastOutcome".into(), json!(reason));
            format!("Automatic continuation stopped after {count}/{cap} continues (model {model}): {reason}")
        } else {
            let escalation = if escalated { ", escalated" } else { "" };
            let notice = format!("Automatic continue {count}/{cap} (model {model}{escalation})");
            if scheduler.get("lastOutcome").and_then(Value::as_str) == Some(COORDINATOR_SKIP) {
                scheduler.insert("lastOutcome".into(), json!(&notice));
            }
            notice
        };
        target.persist(&entry, now)
    }

    pub(super) fn record_coordinator_skip(mut self) -> Result<(), String> {
        self.scheduler()?
            .insert("lastOutcome".into(), json!(COORDINATOR_SKIP));
        self.persist(COORDINATOR_SKIP, Utc::now())
    }

    fn scheduler(&mut self) -> Result<&mut serde_json::Map<String, Value>, String> {
        self.card
            .get_mut("scheduler")
            .and_then(Value::as_object_mut)
            .ok_or_else(|| "Unsupported Kanban scheduler record".into())
    }

    fn persist(mut self, entry: &str, now: chrono::DateTime<Utc>) -> Result<(), String> {
        let content =
            serde_json::to_string_pretty(&self.card).map_err(|error| error.to_string())? + "\n";
        let result = crate::workspace_ops::write_workspace_file(
            self.path.to_string_lossy().into_owned(),
            content,
            Some(self.expected),
        );
        let stamp = now.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M");
        let trace_result = writeln!(
            self.trace,
            "\n### {stamp} — Kanban automatic continuation\n\n- {entry}"
        )
        .and_then(|_| self.trace.flush())
        .map_err(|error| error.to_string());
        result.and(trace_result)
    }
}

#[cfg(test)]
#[path = "auto_continue_record_tests.rs"]
mod tests;
