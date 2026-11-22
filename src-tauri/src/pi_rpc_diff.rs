//! Pi wire decoding adapter; pure projection lives in the domain crate.
use pivan_domain::pi_history::diff::PiRpcDiffPayload;
#[cfg(test)]
use pivan_domain::pi_history::diff::MAX_RPC_DIFF_PAYLOAD_BYTES;
use pivan_domain::pi_history::diff::{EditInput, TextReplacement};
fn input_write_content(input: &serde_json::Value) -> String {
    input
        .get("content")
        .or_else(|| input.get("text"))
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string()
}

fn edit_text_value<'a>(value: &'a serde_json::Value, names: &[&str]) -> Option<&'a str> {
    names
        .iter()
        .find_map(|name| value.get(*name).and_then(|v| v.as_str()))
}

fn replacement_from_value(value: &serde_json::Value) -> Option<TextReplacement> {
    let old_text = edit_text_value(value, &["oldText", "old_text", "oldString", "old_string"])?;
    let new_text = edit_text_value(value, &["newText", "new_text", "newString", "new_string"])?;
    Some(TextReplacement {
        old_text: old_text.to_string(),
        new_text: new_text.to_string(),
    })
}

fn normalize_edit_replacements(input: &serde_json::Value) -> Vec<TextReplacement> {
    if let Some(edits) = input.get("edits").and_then(|value| value.as_array()) {
        return edits.iter().filter_map(replacement_from_value).collect();
    }
    if let Some(edit) = input.get("edit") {
        return replacement_from_value(edit).into_iter().collect();
    }
    replacement_from_value(input).into_iter().collect()
}

fn parse_pi_tool_diff_line(line: &str) -> Option<(char, Option<usize>, String)> {
    let marker = line.chars().next()?;
    if marker != '+' && marker != '-' && marker != ' ' {
        return None;
    }
    let rest = line.get(marker.len_utf8()..)?.trim_start();
    if rest == "..." {
        return Some((marker, None, "…".to_string()));
    }
    let (line_no_raw, content) = rest.split_once(' ').unwrap_or((rest, ""));
    let line_no = line_no_raw.parse::<usize>().ok();
    Some((marker, line_no, content.to_string()))
}

pub(crate) fn diff_payload_from_pi_tool_diff(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    diff: &str,
) -> Result<PiRpcDiffPayload, String> {
    pivan_domain::pi_history::diff::diff_payload_from_lines(
        tool_call_id,
        tool_name,
        path,
        diff.lines().filter_map(parse_pi_tool_diff_line),
    )
}
pub(crate) fn file_edit_payload(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: Option<&str>,
    input: &serde_json::Value,
    current_text: Option<String>,
) -> Result<PiRpcDiffPayload, String> {
    if tool_name == "write" {
        pivan_domain::pi_history::diff::file_edit_payload(
            tool_call_id,
            tool_name,
            path,
            before,
            EditInput::Write(&input_write_content(input)),
            current_text,
        )
    } else {
        pivan_domain::pi_history::diff::file_edit_payload(
            tool_call_id,
            tool_name,
            path,
            before,
            EditInput::Replacements(&normalize_edit_replacements(input)),
            current_text,
        )
    }
}
#[cfg(test)]
mod tests;
