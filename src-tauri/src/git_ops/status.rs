use pivan_application::git_sync::execution::WorkspaceChange;

pub(super) fn workspace_status(stdout: &[u8]) -> Result<Vec<WorkspaceChange>, String> {
    let text = std::str::from_utf8(stdout)
        .map_err(|error| format!("Non-UTF-8 workspace Git status path: {error}"))?;
    let mut records = text.split_terminator('\0');
    let mut changes = Vec::new();
    while let Some(record) = records.next() {
        let [_, _, b' ', ..] = record.as_bytes() else {
            return Err("Invalid workspace Git status record".into());
        };
        let code = record
            .get(..2)
            .filter(|code| code.is_ascii())
            .ok_or("Invalid workspace Git status code")?;
        let path = record
            .get(3..)
            .ok_or("Invalid workspace Git status path boundary")?
            .trim_end_matches('/');
        if path.is_empty() {
            return Err("Missing workspace Git status path".into());
        }
        let old_path = if code.contains(['R', 'C']) {
            Some(
                records
                    .next()
                    .filter(|path| !path.is_empty())
                    .ok_or("Missing workspace Git rename source")?
                    .to_string(),
            )
        } else {
            None
        };
        if !path.starts_with("repos/") {
            changes.push(WorkspaceChange {
                code: code.trim().to_string(),
                path: path.to_string(),
                old_path,
            });
        }
    }
    Ok(changes)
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
