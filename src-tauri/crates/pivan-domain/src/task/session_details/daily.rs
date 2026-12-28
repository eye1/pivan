use super::{priced_usd, worker_kind, SessionKind, SpendState};
use crate::pi_history::PiSessionDisplayType as Role;
use crate::task::metadata::KanbanTransition;
use chrono::{DateTime, NaiveDate, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const COST_CACHE_VERSION: u32 = 1;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CostType {
    Planning,
    Implementation,
    Review,
    FollowUp,
    Friction,
    EpicAssistant,
    Duty,
    Other,
}

#[derive(Debug, Eq, PartialEq)]
pub enum CostSource<'a> {
    Review,
    Friction,
    Worker(Option<(&'a str, &'a str)>),
    Planning,
    SavedRole,
}

pub fn cost_source(file_name: &str) -> CostSource<'_> {
    if file_name.starts_with("kanban__review-") {
        CostSource::Review
    } else if file_name.starts_with("kanban__friction-") {
        CostSource::Friction
    } else if file_name.starts_with("kanban__workflow-") {
        CostSource::Worker(worker_task(file_name))
    } else if file_name.starts_with("guided-create-origin-") {
        CostSource::Planning
    } else {
        CostSource::SavedRole
    }
}

fn worker_task(file_name: &str) -> Option<(&str, &str)> {
    let (head, task) = file_name
        .strip_suffix(".jsonl")?
        .split_once("__epic.md__")?;
    let epic = head.rsplit_once("__")?.1;
    let folder =
        |name: &str| !name.is_empty() && name != "." && name != ".." && !name.contains('/');
    (folder(epic) && folder(task)).then_some((epic, task))
}

fn role_type(role: Option<Role>) -> CostType {
    match role {
        Some(Role::Epic) => CostType::EpicAssistant,
        Some(Role::Duty) => CostType::Duty,
        Some(Role::Friction) => CostType::Friction,
        Some(Role::Reviewer) => CostType::Review,
        Some(Role::Creator) => CostType::Planning,
        Some(Role::Task) => CostType::Implementation,
        Some(Role::Other) | None => CostType::Other,
    }
}

pub fn calendar_day<Zone: TimeZone>(zone: &Zone, millis: i64) -> Option<NaiveDate> {
    Some(
        DateTime::from_timestamp_millis(millis)?
            .with_timezone(zone)
            .date_naive(),
    )
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct DayCost {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usd: Option<f64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unknown: bool,
}

impl DayCost {
    fn add(&mut self, usd: Option<f64>) {
        match usd {
            Some(usd) => self.usd = Some(self.usd.unwrap_or(0.0) + usd),
            None => self.unknown = true,
        }
    }

    fn merge(&mut self, other: Self) {
        if let Some(usd) = other.usd {
            self.add(Some(usd));
        }
        self.unknown |= other.unknown;
    }
}

#[derive(Debug, PartialEq)]
pub struct CostHeader {
    pub id: String,
    pub copies_before: Option<i64>,
}

pub fn cost_header(entry: &Value) -> Option<CostHeader> {
    if entry.get("type").and_then(Value::as_str) != Some("session") {
        return None;
    }
    let id = entry.get("id").and_then(Value::as_str)?;
    let forked = entry.get("parentSession").is_some_and(|p| !p.is_null());
    let started = entry
        .get("timestamp")
        .and_then(Value::as_str)
        .and_then(super::timestamp);
    Some(CostHeader {
        id: id.to_owned(),
        copies_before: started.filter(|_| forked),
    })
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionCost {
    pub header_id: String,
    pub size: u64,
    pub modified_ns: i64,
    pub consumed: u64,
    pub fingerprint: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    copies_before: Option<i64>,
    state: SpendState,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    days: BTreeMap<String, DayCost>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    follow_up: BTreeMap<String, DayCost>,
}

impl SessionCost {
    pub fn new(header: CostHeader) -> Self {
        Self {
            header_id: header.id,
            copies_before: header.copies_before,
            ..Self::default()
        }
    }

    pub fn add(
        &mut self,
        entry: &Value,
        reopened: Option<i64>,
        day_of: &dyn Fn(i64) -> Option<NaiveDate>,
    ) {
        let facts = self.state.read(entry);
        let Some(priced) = facts.priced else {
            return;
        };
        let copied = matches!(
            (facts.entry_time, self.copies_before),
            (Some(time), Some(start)) if time < start
        );
        let Some((time, day)) = facts.time.and_then(|time| Some((time, day_of(time)?))) else {
            return;
        };
        if copied {
            return;
        }
        let days = if worker_kind(Some(time), reopened) == SessionKind::FollowUpFixes {
            &mut self.follow_up
        } else {
            &mut self.days
        };
        days.entry(day.to_string())
            .or_default()
            .add(priced_usd(priced));
    }
}

pub(super) fn first_reopening(transitions: &[KanbanTransition]) -> Option<i64> {
    let reopen = transitions.iter().find(|transition| {
        transition.from_lane.as_deref() == Some("Done")
            && transition.to_lane.as_deref() == Some("Coding")
    })?;
    super::timestamp(reopen.at.as_deref()?)
}

pub fn recorded_reopening(kanban_json: &str) -> Result<Option<i64>, String> {
    #[derive(Deserialize)]
    struct Record {
        #[serde(default)]
        transitions: Vec<KanbanTransition>,
    }
    let record: Record = serde_json::from_str(kanban_json)
        .map_err(|error| format!("the task's kanban.json cannot be read: {error}"))?;
    Ok(first_reopening(&record.transitions))
}

#[derive(Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostCache {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_through: Option<String>,
    pub files: BTreeMap<String, SessionCost>,
}

impl CostCache {
    pub fn empty() -> Self {
        Self {
            version: COST_CACHE_VERSION,
            ..Self::default()
        }
    }

    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        #[derive(Deserialize)]
        struct Version {
            version: u32,
        }
        let version = serde_json::from_slice::<Version>(bytes)
            .map_err(|error| format!("not a cost cache: {error}"))?
            .version;
        if version != COST_CACHE_VERSION {
            return Err(format!("unknown cost cache version {version}"));
        }
        serde_json::from_slice(bytes).map_err(|error| format!("damaged cost cache: {error}"))
    }

    pub fn is_unchanged(&self, name: &str, size: u64, modified_ns: i64) -> bool {
        self.files
            .get(name)
            .is_some_and(|file| file.size == size && file.modified_ns == modified_ns)
    }

    pub fn complete_from(&self) -> Option<String> {
        let pending = self.pending_through.as_deref()?.parse::<NaiveDate>().ok()?;
        Some(pending.succ_opt()?.to_string())
    }

    pub fn daily_rows(&self) -> Vec<DailyCostRow> {
        let mut totals = BTreeMap::<(&str, CostType), DayCost>::new();
        for (name, file) in &self.files {
            if !file.state.has_model_reply() {
                continue;
            }
            let (kind, follow_up) = match cost_source(name) {
                CostSource::Review => (CostType::Review, CostType::Review),
                CostSource::Friction => (CostType::Friction, CostType::Friction),
                CostSource::Worker(_) => (CostType::Implementation, CostType::FollowUp),
                CostSource::Planning => (CostType::Planning, CostType::Planning),
                CostSource::SavedRole => {
                    let kind = role_type(file.role);
                    (kind, kind)
                }
            };
            for (kind, days) in [(kind, &file.days), (follow_up, &file.follow_up)] {
                for (day, cost) in days {
                    totals.entry((day, kind)).or_default().merge(*cost);
                }
            }
        }
        totals
            .into_iter()
            .map(|((date, kind), cost)| DailyCostRow {
                date: date.to_owned(),
                kind,
                known_cost_usd: cost.usd,
                incomplete: cost.unknown,
            })
            .collect()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyCostRow {
    pub date: String,
    #[serde(rename = "type")]
    pub kind: CostType,
    pub known_cost_usd: Option<f64>,
    pub incomplete: bool,
}

#[cfg(test)]
mod tests;
