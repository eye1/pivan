use serde::{Deserialize, Serialize};
pub const MAX_RPC_DIFF_PAYLOAD_BYTES: usize = 200 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiRpcEditHunk {
    pub tool_call_id: Option<String>,
    pub tool_name: String,
    pub path: String,
    pub before_start_line: Option<usize>,
    pub before_end_line: Option<usize>,
    pub after_start_line: Option<usize>,
    pub after_end_line: Option<usize>,
    pub old_text: String,
    pub new_text: String,
    pub match_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiRpcDiffPayload {
    pub before: String,
    pub after: String,
    pub source: String,
    pub tool_call_id: Option<String>,
    pub tool_name: String,
    pub hunks: Vec<PiRpcEditHunk>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextReplacement {
    pub old_text: String,
    pub new_text: String,
}

pub enum EditInput<'a> {
    Write(&'a str),
    Replacements(&'a [TextReplacement]),
}
fn count_matches(haystack: &str, needle: &str) -> usize {
    if needle.is_empty() {
        return 0;
    }
    haystack.match_indices(needle).count()
}

fn unique_match_offset(haystack: &str, needle: &str) -> Option<usize> {
    if needle.is_empty() {
        return None;
    }
    let mut matches = haystack.match_indices(needle);
    let first = matches.next()?.0;
    if matches.next().is_some() {
        None
    } else {
        Some(first)
    }
}

fn line_number_at_offset(content: &str, offset: usize) -> usize {
    content[..offset.min(content.len())]
        .bytes()
        .filter(|byte| *byte == b'\n')
        .count()
        + 1
}

fn text_line_span(text: &str) -> Option<usize> {
    if text.is_empty() {
        None
    } else {
        Some(text.bytes().filter(|byte| *byte == b'\n').count() + 1)
    }
}

fn full_content_range(content: &str) -> (Option<usize>, Option<usize>) {
    match text_line_span(content) {
        Some(lines) => (Some(1), Some(lines)),
        None => (None, None),
    }
}

fn translated_offset(original_offset: usize, prior_edits: &[(usize, isize)]) -> Option<usize> {
    let delta: isize = prior_edits
        .iter()
        .filter(|(offset, _)| *offset < original_offset)
        .map(|(_, delta)| *delta)
        .sum();
    original_offset.checked_add_signed(delta)
}

fn apply_replacement_at(
    content: &str,
    offset: usize,
    old_text: &str,
    new_text: &str,
) -> Option<String> {
    if !content.get(offset..)?.starts_with(old_text) {
        return None;
    }
    let end = offset + old_text.len();
    Some(format!(
        "{}{}{}",
        &content[..offset],
        new_text,
        &content[end..]
    ))
}

fn compute_edit_hunks(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: &str,
    replacements: &[TextReplacement],
) -> (String, Vec<PiRpcEditHunk>) {
    let mut working = before.to_string();
    let mut prior_edits: Vec<(usize, isize)> = Vec::new();
    let mut hunks = Vec::new();

    for replacement in replacements {
        let original_match_count = count_matches(before, &replacement.old_text);
        let original_offset = unique_match_offset(before, &replacement.old_text);
        let working_offset = unique_match_offset(&working, &replacement.old_text).or_else(|| {
            original_offset
                .and_then(|offset| translated_offset(offset, &prior_edits))
                .filter(|offset| {
                    working
                        .get(*offset..)
                        .is_some_and(|tail| tail.starts_with(&replacement.old_text))
                })
        });

        let before_start_line = original_offset.map(|offset| line_number_at_offset(before, offset));
        let before_end_line = before_start_line.and_then(|start| {
            text_line_span(&replacement.old_text).map(|span| start + span.saturating_sub(1))
        });
        let after_start_line = working_offset
            .filter(|_| !replacement.new_text.is_empty())
            .map(|offset| line_number_at_offset(&working, offset));
        let after_end_line = after_start_line.and_then(|start| {
            text_line_span(&replacement.new_text).map(|span| start + span.saturating_sub(1))
        });

        let match_status = if original_match_count == 0 {
            "missing"
        } else if original_match_count > 1 {
            "ambiguous"
        } else if working_offset.is_none() {
            "not-applied"
        } else {
            "exact"
        };

        if let (Some(original_offset), Some(offset)) = (original_offset, working_offset) {
            if let Some(next) = apply_replacement_at(
                &working,
                offset,
                &replacement.old_text,
                &replacement.new_text,
            ) {
                let delta =
                    replacement.new_text.len() as isize - replacement.old_text.len() as isize;
                prior_edits.push((original_offset, delta));
                working = next;
            }
        }

        hunks.push(PiRpcEditHunk {
            tool_call_id: Some(tool_call_id.to_string()),
            tool_name: tool_name.to_string(),
            path: path.to_string(),
            before_start_line,
            before_end_line,
            after_start_line,
            after_end_line,
            old_text: replacement.old_text.clone(),
            new_text: replacement.new_text.clone(),
            match_status: match_status.to_string(),
        });
    }

    (working, hunks)
}

fn compute_write_hunks(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: Option<&str>,
    after: &str,
) -> Vec<PiRpcEditHunk> {
    let (before_start_line, before_end_line) =
        before.map(full_content_range).unwrap_or((None, None));
    let (after_start_line, after_end_line) = full_content_range(after);
    vec![PiRpcEditHunk {
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        path: path.to_string(),
        before_start_line,
        before_end_line,
        after_start_line,
        after_end_line,
        old_text: before.unwrap_or("").to_string(),
        new_text: after.to_string(),
        match_status: "write".to_string(),
    }]
}

pub fn diff_payload_from_lines(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    lines: impl IntoIterator<Item = (char, Option<usize>, String)>,
) -> Result<PiRpcDiffPayload, String> {
    let mut before_lines = Vec::new();
    let mut after_lines = Vec::new();
    let mut before_start_line = None;
    let mut before_end_line = None;
    let mut after_start_line = None;
    let mut after_end_line = None;

    for (marker, line_no, content) in lines {
        match marker {
            '-' => {
                if before_start_line.is_none() {
                    before_start_line = line_no;
                }
                before_end_line = line_no.or(before_end_line);
                before_lines.push(content);
            }
            '+' => {
                if after_start_line.is_none() {
                    after_start_line = line_no;
                }
                after_end_line = line_no.or(after_end_line);
                after_lines.push(content);
            }
            ' ' => {
                if before_start_line.is_none() {
                    before_start_line = line_no;
                }
                if after_start_line.is_none() {
                    after_start_line = line_no;
                }
                before_end_line = line_no.or(before_end_line);
                after_end_line = line_no.or(after_end_line);
                before_lines.push(content.clone());
                after_lines.push(content);
            }
            _ => {}
        }
    }

    let before = before_lines.join("\n");
    let after = after_lines.join("\n");
    if before.is_empty() && after.is_empty() {
        return Err("Pi tool diff did not contain parseable lines".to_string());
    }
    if before.len() + after.len() > MAX_RPC_DIFF_PAYLOAD_BYTES {
        return Err("Pi RPC edit diff payload exceeds size cap".to_string());
    }

    let hunk = PiRpcEditHunk {
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        path: path.to_string(),
        before_start_line,
        before_end_line,
        after_start_line,
        after_end_line,
        old_text: before.clone(),
        new_text: after.clone(),
        match_status: "pi-tool-diff".to_string(),
    };

    Ok(PiRpcDiffPayload {
        before,
        after,
        source: "pi-rpc-tool-result-diff".to_string(),
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        hunks: vec![hunk],
    })
}

pub fn file_edit_payload(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    before: Option<&str>,
    input: EditInput<'_>,
    current_text: Option<String>,
) -> Result<PiRpcDiffPayload, String> {
    let preimage = before;
    let before = before.unwrap_or_default().to_string();
    let (after, hunks) = match input {
        EditInput::Write(content) => {
            let after = content.to_string();
            let hunks = compute_write_hunks(tool_call_id, tool_name, path, preimage, &after);
            (after, hunks)
        }
        EditInput::Replacements(replacements) => {
            let after = current_text.unwrap_or_else(|| {
                let (computed_after, _) =
                    compute_edit_hunks(tool_call_id, tool_name, path, &before, replacements);
                computed_after
            });
            let (_, hunks) =
                compute_edit_hunks(tool_call_id, tool_name, path, &before, replacements);
            (after, hunks)
        }
    };

    if before.len() + after.len() > MAX_RPC_DIFF_PAYLOAD_BYTES {
        return Err("Pi RPC edit diff payload exceeds size cap".to_string());
    }

    Ok(PiRpcDiffPayload {
        before,
        after,
        source: "pi-rpc".to_string(),
        tool_call_id: Some(tool_call_id.to_string()),
        tool_name: tool_name.to_string(),
        hunks,
    })
}

#[cfg(test)]
mod tests;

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

pub fn diff_payload_from_pi_tool_diff(
    tool_call_id: &str,
    tool_name: &str,
    path: &str,
    diff: &str,
) -> Result<PiRpcDiffPayload, String> {
    diff_payload_from_lines(
        tool_call_id,
        tool_name,
        path,
        diff.lines().filter_map(parse_pi_tool_diff_line),
    )
}
