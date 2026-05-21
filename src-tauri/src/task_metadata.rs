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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn test_parse_progress_percent() {
        assert_eq!(parse_progress_percent("50%"), Some(50));
        assert_eq!(parse_progress_percent("100%"), Some(100));
        assert_eq!(parse_progress_percent("0%"), Some(0));
        assert_eq!(parse_progress_percent("7%"), Some(7));
    }

    #[test]
    fn test_parse_progress_percent_no_percent_sign() {
        assert_eq!(parse_progress_percent("75"), Some(75));
        assert_eq!(parse_progress_percent("Progress 42 complete"), Some(42));
    }

    #[test]
    fn test_parse_progress_percent_non_numeric() {
        assert_eq!(parse_progress_percent("done"), None);
        assert_eq!(parse_progress_percent(""), None);
    }

    #[test]
    fn test_read_task_status_in_progress() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "# T001\n\n**Status:** 🟡 In progress\n**Progress:** 60%\n\n## What's left\n",
        )
        .unwrap();

        let (status, progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("🟡 In progress"));
        assert_eq!(progress_text.as_deref(), Some("60%"));
        assert_eq!(progress_percent, Some(60));
    }

    #[test]
    fn test_read_task_status_done() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: ✅ Done\n**Progress:** 100%\n",
        )
        .unwrap();

        let (status, _progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("✅ Done"));
        assert_eq!(progress_percent, Some(100));
    }

    #[test]
    fn test_read_task_status_missing_file() {
        let (status, progress_text, progress_percent) =
            read_task_status(&PathBuf::from("/nonexistent/checklist.md"));
        assert!(status.is_none());
        assert!(progress_text.is_none());
        assert!(progress_percent.is_none());
    }

    #[test]
    fn test_find_latest_version_name() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();
        fs::create_dir(dir.path().join("v3")).unwrap();
        fs::create_dir(dir.path().join("v2")).unwrap();
        // Some non-version directories
        fs::create_dir(dir.path().join("tmp")).unwrap();
        fs::create_dir(dir.path().join("content")).unwrap();

        let latest = find_latest_version_name(dir.path()).unwrap();
        assert_eq!(latest.as_deref(), Some("v3"));
    }

    #[test]
    fn test_find_latest_version_name_no_versions() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("tmp")).unwrap();
        fs::create_dir(dir.path().join("content")).unwrap();

        let latest = find_latest_version_name(dir.path()).unwrap();
        assert!(latest.is_none());
    }

    #[test]
    fn test_find_latest_version_name_empty_dir() {
        let dir = tempfile::tempdir().unwrap();
        let latest = find_latest_version_name(dir.path()).unwrap();
        assert!(latest.is_none());
    }
}
