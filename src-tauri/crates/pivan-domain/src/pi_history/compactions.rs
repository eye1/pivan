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
mod tests {
    use super::*;

    #[test]
    fn saved_user_messages_count_records_not_content_fields_or_origin() {
        let mut projection = UserMessageProjection::default();
        for line in [
            r#"{"type":"session","id":"saved","version":3}"#,
            r#"{"type":"message","id":"initial","message":{"role":"user","content":"same"}}"#,
            r#"{"type":"message","id":"image","parentId":"other-branch","message":{"role":"user","content":[{"type":"image","data":"ignored"}]}}"#,
            r#"{"type":"message","id":"questionnaire","message":{"role":"user","content":[{"type":"text","text":"Questionnaire answers: a b"},{"type":"text","text":"comment"}]}}"#,
            r#"{"type":"message","id":"automated","message":{"role":"user","content":"same"}}"#,
            r#"{"type":"message","id":"automated","message":{"role":"user","content":"same"}}"#,
            r#"{"type":"message","id":"empty","message":{"role":"user","content":[]}}"#,
            r#"{"type":"message","id":"a","message":{"role":"assistant"}}"#,
            r#"{"type":"message","id":"t","message":{"role":"toolResult"}}"#,
            r#"{"type":"message","id":"t2","message":{"role":"tool_result"}}"#,
            r#"{"type":"message","id":"s","message":{"role":"system"}}"#,
            r#"{"type":"custom","id":"control","message":"answer without user record"}"#,
            r#"{"type":"compaction","id":"c"}"#,
        ] {
            assert_eq!(projection.observe(line.as_bytes()), Some(()));
        }
        assert_eq!(projection.count(), 5);
        for line in [
            r#"{"type":"message","id":"missing"}"#,
            r#"{"type":"message","id":"missing","message":{}}"#,
            r#"{"type":"message","id":"bad","message":{"role":5}}"#,
            r#"{"type":"message","id":"bad","message":{"role":""}}"#,
            r#"{"type":"message","id":" ","message":{"role":"user"}}"#,
        ] {
            assert!(projection.observe(line.as_bytes()).is_none());
        }
    }

    #[test]
    fn structural_count_includes_retained_branches_and_deduplicates_ids() {
        let mut projection = CompactionProjection::default();
        for line in [
            r#"{"type":"session","id":"saved","version":3}"#,
            r#"{"type":"message","id":"m","message":{"content":"compaction failed"}}"#,
            r#"{"type":"compaction","id":"a","parentId":"m","summary":"manual","firstKeptEntryId":"m","tokensBefore":10}"#,
            r#"{"type":"compaction","id":"b","parentId":"other-branch","summary":"auto","firstKeptEntryId":"m","tokensBefore":20}"#,
            r#"{"type":"compaction","id":"a","summary":"manual","firstKeptEntryId":"m","tokensBefore":10}"#,
        ] {
            assert_eq!(projection.observe(line.as_bytes(), "saved"), Some(()));
        }
        assert_eq!(projection.count(), Some(2));
    }

    #[test]
    fn rejects_foreign_unsupported_and_incomplete_records() {
        for line in [
            r#"{"type":"session","id":"foreign","version":3}"#,
            r#"{"type":"session","id":"saved","version":4}"#,
            r#"{"type":"message","id":"m"}"#,
            "{}",
            "null",
            "{",
        ] {
            assert!(CompactionProjection::default()
                .observe(line.as_bytes(), "saved")
                .is_none());
        }
        let mut projection = CompactionProjection::default();
        assert_eq!(projection.count(), None);
        projection
            .observe(br#"{"type":"session","id":"saved","version":3}"#, "saved")
            .unwrap();
        assert_eq!(projection.count(), Some(0));
        assert!(projection
            .observe(br#"{"type":"compaction","id":"a"}"#, "saved")
            .is_none());
    }
}
