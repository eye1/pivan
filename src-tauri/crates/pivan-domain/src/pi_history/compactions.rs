//! Read-only structural totals. Message/tool bodies are skipped by serde, never retained.
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    #[serde(rename = "type")]
    kind: String,
    id: String,
    version: Option<u32>,
    summary: Option<String>,
    first_kept_entry_id: Option<String>,
    tokens_before: Option<u64>,
}

#[derive(Default)]
pub struct CompactionProjection {
    header_seen: bool,
    ids: HashSet<String>,
}

impl CompactionProjection {
    /// Any malformed record invalidates the complete total, unlike display-history parsing.
    pub fn observe(&mut self, line: &[u8], expected_id: &str) -> Option<()> {
        let entry: Entry = serde_json::from_slice(line).ok()?;
        if entry.id.trim().is_empty() || entry.kind.is_empty() {
            return None;
        }
        if !self.header_seen {
            if entry.kind != "session" || entry.version != Some(3) || entry.id != expected_id {
                return None;
            }
            self.header_seen = true;
        } else if entry.kind == "session" {
            return None;
        } else if entry.kind == "compaction" {
            entry.summary?;
            entry.first_kept_entry_id.filter(|id| !id.is_empty())?;
            entry.tokens_before?;
            self.ids.insert(entry.id);
        }
        Some(())
    }

    pub fn count(&self) -> Option<usize> {
        self.header_seen.then_some(self.ids.len())
    }
}

/// Counts user message records across all retained branches, independently of display text.
/// Message bodies are ignored; malformed message envelopes make this scalar unavailable.
#[derive(Default)]
pub struct UserMessageProjection {
    ids: HashSet<String>,
}

#[derive(Deserialize)]
struct RecordKind {
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Deserialize)]
struct MessageEntry {
    id: String,
    message: MessageRole,
}

#[derive(Deserialize)]
struct MessageRole {
    role: String,
}

impl UserMessageProjection {
    // Header identity/completeness is checked by the companion CompactionProjection.
    pub fn observe(&mut self, line: &[u8]) -> Option<()> {
        let record: RecordKind = serde_json::from_slice(line).ok()?;
        if record.kind == "message" {
            let MessageEntry { id, message } = serde_json::from_slice(line).ok()?;
            if id.trim().is_empty() {
                return None;
            }
            if message.role.trim().is_empty() {
                return None;
            }
            if message.role == "user" {
                self.ids.insert(id);
            }
        }
        Some(())
    }

    pub fn count(&self) -> usize {
        self.ids.len()
    }
}

#[cfg(test)]
mod tests;
