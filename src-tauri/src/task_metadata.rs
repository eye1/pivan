use std::fs;
use std::path::Path;

pub fn read_task_status(checklist_path: &Path) -> (Option<String>, Option<String>, Option<u8>) {
    let content = match fs::read_to_string(checklist_path) {
        Ok(content) => content,
        Err(_) => return (None, None, None),
    };

    let status_text = content.lines().find_map(|line| {
        line.strip_prefix("**Status:** ")
            .or_else(|| line.strip_prefix("## Status: "))
            .map(|value| value.trim().to_string())
    });

    let progress_text = content
        .lines()
        .find_map(|line| line.strip_prefix("**Progress:** ").map(|value| value.trim().to_string()));

    let progress_percent = progress_text.as_deref().and_then(parse_progress_percent);

    (status_text, progress_text, progress_percent)
}

pub fn find_latest_version_name(task_path: &Path) -> Result<Option<String>, String> {
    let mut versions = fs::read_dir(task_path)
        .map_err(|err| format!("Failed to read {}: {}", task_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", task_path.display(), err))?
        .into_iter()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('v') {
                let version_number = name.trim_start_matches('v').parse::<u32>().ok()?;
                Some((version_number, name))
            } else {
                None
            }
        })
        .collect::<Vec<_>>();

    versions.sort_by_key(|(version, _)| *version);
    Ok(versions.pop().map(|(_, name)| name))
}

fn parse_progress_percent(progress_text: &str) -> Option<u8> {
    let digits = progress_text
        .split(|ch: char| !ch.is_ascii_digit())
        .find(|part| !part.is_empty())?;

    digits.parse::<u8>().ok()
}
