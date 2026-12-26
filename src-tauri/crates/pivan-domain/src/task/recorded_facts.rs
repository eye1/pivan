use serde::Deserialize;
use serde_json::Value;

use super::friction::count_entries;

const MAX_BYTES: usize = 4096;
const MAX_CATEGORIES: usize = 12;
const OMITTED: &str = "\nAdditional PR records omitted (size limit).";
const UNAVAILABLE: &str = "\nSome repository PR records are unavailable.";

pub fn summarize(kanban: Option<&Value>, friction: Option<&str>) -> String {
    let mut text = String::from("Recorded task facts (saved, not live)");
    if let Some(friction) = friction {
        let counts = count_entries(friction);
        text.push_str(&format!(
            "\nFriction: {} total, {} unprocessed",
            counts.total, counts.unprocessed
        ));
    } else {
        text.push_str("\nFriction: unavailable");
    }

    let Some(repos) = kanban
        .filter(|value| value["schemaVersion"] == 1)
        .and_then(|value| value["repositories"].as_array())
    else {
        text.push_str("\nPR records: unavailable");
        return text;
    };
    let mut wrote_pr = false;
    let mut unreadable = false;
    let mut omitted = false;
    'repos: for repo in repos {
        let Some(prs) = repo["pullRequests"].as_array() else {
            unreadable = true;
            continue;
        };
        for pr in prs {
            if !pr.is_object() {
                unreadable = true;
                continue;
            }
            let line = summarize_pr(pr);
            if text.len() + line.len() + OMITTED.len() + UNAVAILABLE.len() > MAX_BYTES {
                omitted = true;
                break 'repos;
            }
            text.push_str(&line);
            wrote_pr = true;
        }
    }
    if omitted {
        text.push_str(OMITTED);
    }
    if unreadable {
        text.push_str(UNAVAILABLE);
    }
    if !wrote_pr && !unreadable && !omitted {
        text.push_str("\nPRs: none recorded");
    }
    text
}

fn bounded_text(value: &Value, max: usize) -> Option<&str> {
    let text = value.as_str()?.trim();
    (!text.is_empty() && text.len() <= max && !text.chars().any(char::is_control)).then_some(text)
}

fn saved_text(value: &Value, max: usize) -> &str {
    if value.is_null() {
        "not recorded"
    } else {
        bounded_text(value, max).unwrap_or("unavailable")
    }
}

fn measurement(value: &Value, project: fn(&Value) -> Option<String>) -> String {
    if value.is_null() {
        "not recorded".into()
    } else {
        project(value).unwrap_or_else(|| "unavailable".into())
    }
}

fn summarize_pr(pr: &Value) -> String {
    let number = match pr["number"].as_u64() {
        Some(n) if n > 0 => format!("#{n}"),
        _ if pr["number"].is_null() => "number not recorded".into(),
        _ => "number unavailable".into(),
    };
    format!(
        "\nPR {number} ({}) — {}\n  Size: {}\n  CI: {} · CI time: {}",
        saved_text(&pr["url"], 256),
        saved_text(&pr["state"], 48),
        measurement(&pr["changeSize"], summarize_size),
        saved_text(&pr["ci"], 48),
        measurement(&pr["ciTime"], summarize_ci_time)
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Counts {
    files: u64,
    lines_added: u64,
    lines_removed: u64,
    chars_added: u64,
    chars_removed: u64,
}

fn summarize_size(value: &Value) -> Option<String> {
    if value["schemaVersion"] != 1 {
        return None;
    }
    let categories = value["categories"].as_array()?;
    let mut rows: Vec<_> = categories
        .iter()
        .take(MAX_CATEGORIES)
        .map(|category| {
            let label = saved_text(&category["label"], 80);
            let Ok(Counts { files, lines_added, lines_removed, chars_added, chars_removed }) =
                Counts::deserialize(category) else {
                    return format!("{label}: counts unavailable");
                };
            let unit = if files == 1 { "file" } else { "files" };
            format!("{label}: {files} {unit}, +{lines_added}/-{lines_removed} lines, +{chars_added}/-{chars_removed} chars")
        })
        .collect();
    if rows.is_empty() {
        rows.push("no categories recorded".into());
    }
    if categories.len() > MAX_CATEGORIES {
        rows.push("additional categories omitted (size limit)".into());
    }
    match value["truncated"].as_bool() {
        Some(true) => rows.push("measurement truncated".into()),
        None => rows.push("measurement completeness unavailable".into()),
        Some(false) => {}
    }
    match value
        .get("fallback")
        .and_then(|fallback| fallback["used"].as_bool())
    {
        Some(true) => rows.push("default rules fallback".into()),
        None => rows.push("fallback status unavailable".into()),
        Some(false) => {}
    }
    Some(rows.join("; "))
}

fn summarize_ci_time(value: &Value) -> Option<String> {
    let runs = value["runs"].as_array()?;
    let seconds = runs.iter().try_fold(0_u64, |total, run| {
        run["runners"]
            .as_array()?
            .iter()
            .try_fold(total, |sum, runner| {
                sum.checked_add(runner["seconds"].as_u64()?)
            })
    })?;
    let minutes = if (1..6).contains(&seconds) {
        "<0.1".into()
    } else {
        let tenths = seconds / 6 + u64::from(seconds % 6 >= 3);
        format!("{}.{}", tenths / 10, tenths % 10)
    };
    let count = runs.len();
    let unit = if count == 1 { "run" } else { "runs" };
    Some(format!("{count} {unit}, {minutes} min used"))
}

#[cfg(test)]
mod tests;
