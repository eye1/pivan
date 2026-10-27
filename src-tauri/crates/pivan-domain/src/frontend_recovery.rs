//! Same-process UI checkpoint. It carries prior intent, never execution authority.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Position {
    pub scroll_top: f64,
    pub cursor_line: u32,
    pub cursor_column: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Recent {
    pub path: String,
    pub source: RecentSource,
    pub position: Option<Position>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum RecentSource {
    Project,
    TaskArtifact,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Surface {
    Kanban,
    Editor,
    Cockpit,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum SidebarView {
    Project,
    Tasks,
    Diff,
    PiSessions,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum FilesSubtab {
    Workspace,
    Sources,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum CockpitPanel {
    Session,
    General,
    Checklist,
    Trace,
    Friction,
    SmokeScreenshots,
    Plan,
    TechSpec,
    Diff,
    Git,
    Ai,
    Details,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimingTotals {
    pub idle: f64,
    pub wait: f64,
    pub stream: f64,
    pub tool: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PendingIdle {
    pub question_id: Option<String>,
    pub ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimingBaseline {
    pub session_id: String,
    pub session_path: String,
    pub generation: u64,
    pub totals: TimingTotals,
    pub pending_idle: Option<PendingIdle>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Checkpoint {
    pub schema_version: u32,
    pub epic_id: Option<String>,
    pub task_path: Option<String>,
    pub session_id: Option<String>,
    pub surface: Surface,
    pub recents: Vec<Recent>,
    #[serde(default)]
    pub sidebar_view: Option<SidebarView>,
    #[serde(default)]
    pub files_subtab: Option<FilesSubtab>,
    #[serde(default)]
    pub cockpit_panel: Option<CockpitPanel>,
    #[serde(default)]
    pub timings: Vec<TimingBaseline>,
}

impl Checkpoint {
    pub fn validate(&self) -> Result<(), &'static str> {
        let valid_string = |value: &str| {
            !value.is_empty() && value.len() <= 4096 && !value.chars().any(char::is_control)
        };
        if self.schema_version != 1
            || self.recents.len() > 20
            || [&self.epic_id, &self.task_path, &self.session_id]
                .into_iter()
                .flatten()
                .any(|value| !valid_string(value))
        {
            return Err("Unsupported or oversized frontend checkpoint");
        }
        if self.timings.len() > 64
            || serde_json::to_vec(self).map_or(true, |bytes| bytes.len() > 262_144)
        {
            return Err("Oversized frontend checkpoint");
        }
        let mut ids = std::collections::HashSet::new();
        let valid_ms = |n: f64| n.is_finite() && (0.0..=9_007_199_254_740_991.0).contains(&n);
        for timing in &self.timings {
            if timing.generation == 0
                || timing.generation > 9_007_199_254_740_991
                || !valid_string(&timing.session_id)
                || !valid_string(&timing.session_path)
                || !timing.session_path.starts_with('/')
                || !ids.insert(&timing.session_id)
                || ![
                    timing.totals.idle,
                    timing.totals.wait,
                    timing.totals.stream,
                    timing.totals.tool,
                ]
                .into_iter()
                .all(valid_ms)
                || timing.pending_idle.as_ref().is_some_and(|idle| {
                    !valid_ms(idle.ms)
                        || idle
                            .question_id
                            .as_ref()
                            .is_some_and(|id| !valid_string(id))
                })
            {
                return Err("Invalid frontend timing baseline");
            }
        }
        let mut paths = std::collections::HashSet::new();
        for recent in &self.recents {
            if !valid_string(&recent.path) || !paths.insert(&recent.path) {
                return Err("Invalid or duplicate recent path");
            }
            if let Some(position) = &recent.position {
                if !position.scroll_top.is_finite()
                    || position.scroll_top < 0.0
                    || position.scroll_top > 1_000_000_000.0
                    || position.cursor_line == 0
                    || position.cursor_column == 0
                {
                    return Err("Invalid recent position");
                }
            }
        }
        Ok(())
    }
}

/// One checkpoint, not a workspace catalog or a session store. Root changes discard it.
#[derive(Default)]
pub struct CheckpointOwner {
    document: u64,
    workspace_epoch: u64,
    workspace: Option<String>,
    revision: u64,
    checkpoint: Option<Checkpoint>,
    memory_reset: MemoryResetGate,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lease {
    pub document: u64,
    pub workspace_epoch: u64,
}

impl CheckpointOwner {
    pub fn document_started(&mut self) {
        self.document = self.document.saturating_add(1);
        self.revision = 0;
    }

    pub fn workspace_changed(&mut self, root: Option<String>) {
        if self.workspace != root {
            self.workspace = root;
            self.workspace_epoch = self.workspace_epoch.saturating_add(1);
            self.checkpoint = None;
            self.revision = 0;
        }
    }

    pub fn read(&self) -> (Lease, Option<Checkpoint>) {
        (self.lease(), self.checkpoint.clone())
    }

    fn lease(&self) -> Lease {
        Lease {
            document: self.document,
            workspace_epoch: self.workspace_epoch,
        }
    }

    pub fn workspace_matches(&self, root: &str) -> bool {
        self.workspace.as_deref() == Some(root)
    }

    pub fn current(&self, lease: &Lease) -> bool {
        self.workspace.is_some() && *lease == self.lease()
    }

    /// Admission grants no session/process effect. The latch survives document/workspace changes.
    pub fn memory_reset_observation(
        &mut self,
        lease: &Lease,
        sample: &str,
        measured_at: u64,
        below: bool,
        now: u64,
    ) -> Result<bool, &'static str> {
        if !self.current(lease) {
            return Err("Obsolete memory reset scope");
        }
        self.memory_reset
            .observe(lease.document, sample, measured_at, below, now)
    }

    pub fn write(
        &mut self,
        lease: &Lease,
        revision: u64,
        checkpoint: Checkpoint,
    ) -> Result<(), &'static str> {
        checkpoint.validate()?;
        if !self.current(lease) || revision <= self.revision {
            return Err("Stale frontend checkpoint");
        }
        self.checkpoint = Some(checkpoint);
        self.revision = revision;
        Ok(())
    }
}

/// Monotonic native lifetime gate: a failed attempt is suppressed too. Persistent high
/// measurements cannot loop. Rearm needs a low observation in a later document and 10 minutes.
#[derive(Default)]
struct MemoryResetGate {
    last_sample: Option<String>,
    last_measurement: u64,
    attempted: Option<(u64, u64)>,
    recovered_low: bool,
}
impl MemoryResetGate {
    fn observe(
        &mut self,
        document: u64,
        sample: &str,
        measured_at: u64,
        below: bool,
        now: u64,
    ) -> Result<bool, &'static str> {
        if sample.is_empty() || sample.len() > 256 || sample.chars().any(char::is_control) {
            return Err("Invalid memory sample identity");
        }
        if self.last_sample.as_deref() == Some(sample) || measured_at <= self.last_measurement {
            return Ok(false);
        }
        self.last_sample = Some(sample.to_owned());
        self.last_measurement = measured_at;
        if below {
            if self
                .attempted
                .is_some_and(|(previous, _)| document > previous)
            {
                self.recovered_low = true;
            }
            return Ok(false);
        }
        if let Some((_, at)) = self.attempted {
            if !self.recovered_low || now.saturating_sub(at) < 600_000 {
                return Ok(false);
            }
        }
        self.attempted = Some((document, now));
        self.recovered_low = false;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn checkpoint() -> Checkpoint {
        Checkpoint {
            schema_version: 1,
            epic_id: Some("E0001".into()),
            task_path: None,
            session_id: Some("same-live-worker".into()),
            surface: Surface::Editor,
            sidebar_view: None,
            files_subtab: None,
            cockpit_panel: None,
            timings: vec![],
            recents: vec![Recent {
                path: "/fixture/readme.md".into(),
                source: RecentSource::Project,
                position: Some(Position {
                    scroll_top: 42.0,
                    cursor_line: 7,
                    cursor_column: 3,
                }),
            }],
        }
    }

    #[test]
    fn memory_attempts_survive_documents_and_workspace_round_trips() {
        let mut owner = CheckpointOwner::default();
        owner.workspace_changed(Some("A".into()));
        let (lease, _) = owner.read();
        assert!(owner
            .memory_reset_observation(&lease, "high", 100, false, 100)
            .unwrap());
        assert!(!owner
            .memory_reset_observation(&lease, "high", 100, false, 100)
            .unwrap());
        assert!(!owner
            .memory_reset_observation(&lease, "low-before-recovery", 101, true, 200)
            .unwrap());
        assert!(!owner
            .memory_reset_observation(&lease, "high-failed-reload", 102, false, 700_000)
            .unwrap());
        owner.document_started();
        assert!(owner
            .memory_reset_observation(&lease, "obsolete", 103, false, 700_000)
            .is_err());
        let (next, _) = owner.read();
        assert!(!owner
            .memory_reset_observation(&next, "high-after", 104, false, 700_000)
            .unwrap());
        assert!(!owner
            .memory_reset_observation(&next, "low", 105, true, 700_000)
            .unwrap());
        assert!(!owner
            .memory_reset_observation(&next, "cached-high", 104, false, 700_000)
            .unwrap());
        assert!(!owner
            .memory_reset_observation(&next, "too-soon", 106, false, 200)
            .unwrap());
        owner.workspace_changed(Some("B".into()));
        owner.workspace_changed(Some("A".into()));
        let (current, _) = owner.read();
        assert!(owner
            .memory_reset_observation(&current, "distinct", 107, false, 700_000)
            .unwrap());
        assert!(!owner
            .memory_reset_observation(&current, "still-high", 108, false, 1_400_000)
            .unwrap());
    }

    #[test]
    fn fresh_document_keeps_intent_but_fresh_native_owner_is_blank() {
        let mut owner = CheckpointOwner::default();
        owner.workspace_changed(Some("A".into()));
        owner.document_started();
        let (old, _) = owner.read();
        owner.write(&old, 1, checkpoint()).unwrap();
        owner.document_started();
        assert_eq!(owner.read().1, Some(checkpoint()));
        assert!(owner.write(&old, 2, checkpoint()).is_err());
        assert!(CheckpointOwner::default().read().1.is_none());
    }

    #[test]
    fn workspace_round_trip_and_out_of_order_writes_never_restore_old_intent() {
        let mut owner = CheckpointOwner::default();
        owner.workspace_changed(Some("A".into()));
        let (old, _) = owner.read();
        owner.write(&old, 2, checkpoint()).unwrap();
        assert!(owner.write(&old, 1, checkpoint()).is_err());
        owner.workspace_changed(Some("B".into()));
        owner.workspace_changed(Some("A".into()));
        assert!(owner.write(&old, 3, checkpoint()).is_err());
        assert!(owner.read().1.is_none());
    }

    #[test]
    fn validates_tab_enums_numeric_bounds_and_legacy_defaults() {
        let mut value = serde_json::to_value(checkpoint()).unwrap();
        for key in ["sidebarView", "filesSubtab", "cockpitPanel", "timings"] {
            value.as_object_mut().unwrap().remove(key);
        }
        assert!(serde_json::from_value::<Checkpoint>(value.clone())
            .unwrap()
            .timings
            .is_empty());
        value["sidebarView"] = serde_json::json!("unknown");
        assert!(serde_json::from_value::<Checkpoint>(value.clone()).is_err());
        value["sidebarView"] = serde_json::json!("pi-sessions");
        value["filesSubtab"] = serde_json::json!("sources");
        value["cockpitPanel"] = serde_json::json!("tech-spec");
        value["timings"] = serde_json::json!([{"sessionId":"worker", "sessionPath":"/saved", "generation":2,
            "totals":{"idle":100,"wait":200,"stream":300,"tool":400}, "pendingIdle":{"questionId":"q","ms":20}}]);
        let baseline: Checkpoint = serde_json::from_value(value).unwrap();
        assert!(baseline.validate().is_ok());
        let mut invalid = baseline.clone();
        invalid.timings[0].totals.wait = -1.0;
        assert!(invalid.validate().is_err());
        invalid = baseline.clone();
        invalid.timings.push(invalid.timings[0].clone());
        assert!(invalid.validate().is_err());
        invalid = baseline.clone();
        invalid.timings = vec![baseline.timings[0].clone(); 65];
        assert!(invalid.validate().is_err());
    }

    #[test]
    fn rejects_oversized_duplicate_invalid_and_unknown_metadata() {
        let mut value = checkpoint();
        value.recents.push(value.recents[0].clone());
        assert!(value.validate().is_err());
        value.recents.pop();
        value.recents[0].position.as_mut().unwrap().scroll_top = f64::NAN;
        assert!(value.validate().is_err());
        let mut json = serde_json::to_value(checkpoint()).unwrap();
        json["draft"] = serde_json::json!("must not persist");
        assert!(serde_json::from_value::<Checkpoint>(json).is_err());
    }
}
