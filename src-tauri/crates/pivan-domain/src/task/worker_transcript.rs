use std::path::Path;

pub fn sanitize_session_file_segment(value: &str) -> String {
    let mut sanitized = String::new();
    let mut previous_dash = false;
    for ch in value.chars() {
        let mapped = if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            ch
        } else {
            '-'
        };
        if mapped == '-' {
            if previous_dash {
                continue;
            }
            previous_dash = true;
        } else {
            previous_dash = false;
        }
        sanitized.push(mapped);
    }
    let trimmed = sanitized.trim_matches(['.', '_', '-']).to_string();
    if trimmed.is_empty() {
        "session".to_string()
    } else {
        trimmed.chars().take(180).collect()
    }
}

pub fn kanban_session_stem(run_id: &str, attempt: u32, epic: &str, task: &str) -> String {
    sanitize_session_file_segment(&format!(
        "kanban__{run_id}__attempt-{attempt}__{epic}__epic.md__{task}"
    ))
}

pub fn matching_run_id<'a>(filename: &'a str, epic: &str, task: &str) -> Option<&'a str> {
    let stem = filename.strip_suffix(".jsonl")?;
    let (run_id, tail) = stem.strip_prefix("kanban__")?.split_once("__attempt-")?;
    let (attempt, _) = tail.split_once("__")?;
    (kanban_session_stem(run_id, attempt.parse().ok()?, epic, task) == stem).then_some(run_id)
}

pub fn task_session(filename: &str, epic: &str, task: &str) -> Option<bool> {
    let run_id = matching_run_id(filename, epic, task)?;
    let review = run_id.starts_with("review-");
    (review || run_id.starts_with("workflow-")).then_some(review)
}

fn file_name(path: &Path) -> Option<&str> {
    path.file_name()?.to_str()
}

pub fn is_earlier_worker_than(task: &str, transcript: &str, recorded: &str) -> bool {
    let task_path = Path::new(task);
    let Some((epic, task, transcript)) = task_path
        .parent()
        .and_then(file_name)
        .zip(file_name(task_path))
        .zip(file_name(Path::new(transcript)))
        .map(|((epic, task), transcript)| (epic, task, transcript))
    else {
        return false;
    };
    file_name(Path::new(recorded)) != Some(transcript)
        && task_session(transcript, epic, task) == Some(false)
}

#[cfg(test)]
mod tests;
