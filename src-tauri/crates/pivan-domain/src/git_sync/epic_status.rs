pub fn diff_text_changes_are_status_only(diff_text: &str) -> bool {
    let mut saw_change = false;
    for line in diff_text.lines() {
        if line.starts_with("+++")
            || line.starts_with("---")
            || line.starts_with("@@")
            || line.starts_with("diff ")
            || line.starts_with("index ")
        {
            continue;
        }
        if let Some(changed_line) = line.strip_prefix('+').or_else(|| line.strip_prefix('-')) {
            saw_change = true;
            if !is_blank_or_status(changed_line) {
                return false;
            }
        }
    }
    saw_change
}

pub fn conflict_text_changes_are_status_only(text: &str) -> bool {
    let mut in_conflict = false;
    let mut saw_separator = false;
    let mut saw_conflict = false;

    for line in text.lines() {
        if line.starts_with("<<<<<<< ") {
            if in_conflict {
                return false;
            }
            in_conflict = true;
            saw_separator = false;
            saw_conflict = true;
            continue;
        }
        if in_conflict && line.starts_with("=======") {
            saw_separator = true;
            continue;
        }
        if in_conflict && line.starts_with(">>>>>>> ") {
            if !saw_separator {
                return false;
            }
            in_conflict = false;
            continue;
        }
        if in_conflict && !is_blank_or_status(line) {
            return false;
        }
    }

    saw_conflict && !in_conflict
}

fn is_blank_or_status(line: &str) -> bool {
    line.trim().is_empty() || line.starts_with("**Status:**")
}

#[cfg(test)]
mod tests;
