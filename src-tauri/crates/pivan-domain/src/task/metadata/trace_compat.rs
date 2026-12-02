use chrono::NaiveDateTime;

pub fn trace_lifecycle_completed_at(content: &str) -> Option<String> {
    let mut entry_at = None;
    let mut completed = None;
    let mut previous_event = None;
    let mut comment = false;
    let mut example = false;
    for line in super::super::progress::visible_lines(content) {
        if line.contains("<!--") {
            comment = true;
        }
        if comment {
            if line.contains("-->") {
                comment = false;
            }
            continue;
        }
        if line.starts_with('#') {
            let label = line
                .split_once(" — ")
                .map_or(line, |(_, label)| label)
                .to_ascii_lowercase();
            example = ["example", "hypothetical", "template", "quoted"]
                .iter()
                .any(|word| label.contains(word));
            entry_at = line.strip_prefix("### ").and_then(|rest| {
                let (timestamp, _) = rest.split_once(" — ").unwrap_or((rest, ""));
                let at = NaiveDateTime::parse_from_str(timestamp, "%Y-%m-%d %H:%M").ok()?;
                (at.format("%Y-%m-%d %H:%M").to_string() == timestamp).then_some(at)
            });
            continue;
        }
        if example {
            continue;
        }
        let reopen = line == "- Canonical checklist status: 🟡 In progress.";
        if line.starts_with("- Canonical checklist status:")
            && !reopen
            && line != "- Canonical checklist status: ✅ Done."
        {
            return None;
        }
        let close = [
            "- Canonical task-finalize returned RESULT: finalized",
            "- Canonical finalizer returned RESULT finalized",
        ]
        .iter()
        .any(|prefix| {
            line.strip_prefix(prefix).is_some_and(|rest| {
                let rest = rest.strip_prefix("-partial").unwrap_or(rest);
                (rest.starts_with(',') || rest.starts_with(';'))
                    && rest.split([',', ';', '.']).any(|clause| {
                        matches!(
                            clause.trim(),
                            "lifecycle persisted" | "lifecycle persisted and lock removed"
                        )
                    })
            })
        });
        if !reopen && !close {
            continue;
        }
        let at = entry_at?;
        if previous_event.is_some_and(|previous| at < previous) {
            return None;
        }
        previous_event = Some(at);
        if reopen {
            completed = None;
        } else if completed.is_some_and(|previous| previous != at) {
            return None;
        } else {
            completed = Some(at);
        }
    }
    completed.map(|at| at.format("%Y-%m-%dT%H:%M:00").to_string())
}
