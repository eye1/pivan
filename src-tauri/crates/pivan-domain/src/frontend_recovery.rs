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
    BuiltIns,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub split: Option<StreamSplit>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StreamSplit {
    pub thinking: f64,
    pub text: f64,
    pub arguments: f64,
}

impl TimingTotals {
    pub fn valid(&self) -> bool {
        let valid = |n: f64| n.is_finite() && (0.0..=9_007_199_254_740_991.0).contains(&n);
        let values = [self.idle, self.wait, self.stream, self.tool];
        values.into_iter().all(valid)
            && valid(values.iter().sum())
            && self.split.as_ref().is_none_or(|s| {
                [s.thinking, s.text, s.arguments].into_iter().all(valid)
                    && s.thinking + s.text + s.arguments <= self.stream
            })
    }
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub durable_restored: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub observed: Option<bool>,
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
                || !timing.totals.valid()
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

#[cfg(test)]
mod tests;
