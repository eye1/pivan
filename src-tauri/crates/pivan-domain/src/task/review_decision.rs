use super::progress::visible_lines;
use chrono::NaiveDateTime;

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
