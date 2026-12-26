use super::progress::visible_lines;
use chrono::NaiveDateTime;
use serde::Serialize;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReviewVerdict {
    Keep,
    FollowUp,
    Reconsider,
    Recorded,
}

pub fn review_verdict(text: &str) -> ReviewVerdict {
    let lines = visible_lines(text);
    let verdict = lines
        .iter()
        .rposition(|line| line.starts_with("### "))
        .and_then(|heading| {
            lines
                .iter()
                .skip(heading + 1)
                .find(|line| !line.trim().is_empty())
        });
    match verdict {
        Some(line) if line.starts_with("**Keep.**") => ReviewVerdict::Keep,
        Some(line) if line.starts_with("**Follow up.**") => ReviewVerdict::FollowUp,
        Some(line) if line.starts_with("**Reconsider.**") => ReviewVerdict::Reconsider,
        _ => ReviewVerdict::Recorded,
    }
}

pub fn review_decided_since_reopen(trace: &str) -> bool {
    let mut decided = false;
    for line in visible_lines(trace) {
        let Some((at, note)) = line
            .strip_prefix("### ")
            .and_then(|line| line.split_once(" — "))
        else {
            continue;
        };
        if at.len() == 16 && NaiveDateTime::parse_from_str(at, "%Y-%m-%d %H:%M").is_ok() {
            match note {
                "Review decided" => decided = true,
                "task reopened" => decided = false,
                _ => {}
            }
        }
    }
    decided
}

#[cfg(test)]
mod tests;
