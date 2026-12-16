pub(super) fn selected_status_path_pair(line: &str) -> Option<(&str, &str)> {
    if line.len() < 4 {
        return None;
    }
    let raw_path = line.get(3..)?.trim().trim_end_matches('/');
    let mut rename_parts = raw_path.split(" -> ");
    let first_path = rename_parts
        .next()
        .unwrap_or(raw_path)
        .trim_end_matches('/');
    let final_path = rename_parts
        .last()
        .unwrap_or(first_path)
        .trim_end_matches('/');
    Some((first_path, final_path))
}

pub(super) fn unmerged_status_paths(stdout: &str) -> Vec<String> {
    let mut paths = Vec::new();
    for record in stdout.split('\0').filter(|record| record.len() >= 4) {
        let (Some(status), Some(raw_path)) = (record.get(..2), record.get(3..)) else {
            continue;
        };
        let is_unmerged = status.contains('U') || matches!(status, "AA" | "DD");
        if is_unmerged {
            let path = raw_path
                .split(" -> ")
                .last()
                .unwrap_or("")
                .trim_end_matches('/');
            if !path.is_empty() {
                paths.push(path.to_string());
            }
        }
    }
    paths
}
