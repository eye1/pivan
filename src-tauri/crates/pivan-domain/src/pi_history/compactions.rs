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

#[cfg(test)]
mod tests {
    use super::*;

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
