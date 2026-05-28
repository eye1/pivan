use serde::Serialize;
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemorySnapshot {
    app_pid: u32,
    app_rss_kb: u64,
    web_content_count: usize,
    web_content_total_rss_kb: u64,
    web_content_largest_rss_kb: u64,
    total_rss_kb: u64,
}

fn parse_ps_elapsed_seconds(raw: &str) -> Option<u64> {
    let (days, time) = if let Some((days_raw, time)) = raw.split_once('-') {
        (days_raw.parse::<u64>().ok()?, time)
    } else {
        (0, raw)
    };
    let parts = time
        .split(':')
        .map(str::parse::<u64>)
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let seconds = match parts.as_slice() {
        [minutes, seconds] => minutes * 60 + seconds,
        [hours, minutes, seconds] => hours * 3600 + minutes * 60 + seconds,
        _ => return None,
    };
    Some(days * 86_400 + seconds)
}

fn parse_ps_memory_snapshot(raw: &str, app_pid: u32) -> MemorySnapshot {
    #[derive(Clone)]
    struct Row {
        pid: u32,
        rss_kb: u64,
        elapsed_seconds: Option<u64>,
        command: String,
    }

    let mut rows = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let mut parts = trimmed.split_whitespace();
        let Some(pid_raw) = parts.next() else {
            continue;
        };
        let Some(rss_raw) = parts.next() else {
            continue;
        };
        let Some(etime_raw) = parts.next() else {
            continue;
        };
        let command_start = trimmed
            .find(etime_raw)
            .map(|idx| idx + etime_raw.len())
            .unwrap_or(trimmed.len());
        let command = trimmed.get(command_start..).unwrap_or("").trim_start();
        let Ok(pid) = pid_raw.parse::<u32>() else {
            continue;
        };
        let Ok(rss_kb) = rss_raw.parse::<u64>() else {
            continue;
        };
        rows.push(Row {
            pid,
            rss_kb,
            elapsed_seconds: parse_ps_elapsed_seconds(etime_raw),
            command: command.to_string(),
        });
    }

    let app_elapsed_seconds = rows
        .iter()
        .find(|row| row.pid == app_pid)
        .and_then(|row| row.elapsed_seconds);
    let app_rss_kb = rows
        .iter()
        .find(|row| row.pid == app_pid)
        .map(|row| row.rss_kb)
        .unwrap_or(0);
    let mut web_content_count = 0_usize;
    let mut web_content_total_rss_kb = 0_u64;
    let mut web_content_largest_rss_kb = 0_u64;

    for row in rows {
        if !row.command.contains("com.apple.WebKit.WebContent") {
            continue;
        }
        let belongs_to_current_app = match (app_elapsed_seconds, row.elapsed_seconds) {
            (Some(app_elapsed), Some(web_elapsed)) => web_elapsed <= app_elapsed + 2,
            _ => true,
        };
        if !belongs_to_current_app {
            continue;
        }
        web_content_count += 1;
        web_content_total_rss_kb += row.rss_kb;
        web_content_largest_rss_kb = web_content_largest_rss_kb.max(row.rss_kb);
    }

    MemorySnapshot {
        app_pid,
        app_rss_kb,
        web_content_count,
        web_content_total_rss_kb,
        web_content_largest_rss_kb,
        total_rss_kb: app_rss_kb + web_content_largest_rss_kb,
    }
}

pub(crate) fn get_memory_snapshot() -> Result<MemorySnapshot, String> {
    let app_pid = std::process::id();
    let output = Command::new("ps")
        .args(["-axo", "pid=,rss=,etime=,command="])
        .output()
        .map_err(|err| format!("Failed to run ps: {err}"))?;
    if !output.status.success() {
        return Err(format!(
            "ps failed: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    let raw = String::from_utf8_lossy(&output.stdout);
    Ok(parse_ps_memory_snapshot(&raw, app_pid))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_ps_memory_snapshot_filters_stale_webcontent() {
        let raw = "  10  1000  01:00 target/debug/repohub-gui\n  20  2000  00:59 /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  30  3000  02:00 /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n";
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(snapshot.app_pid, 10);
        assert_eq!(snapshot.app_rss_kb, 1000);
        assert_eq!(snapshot.web_content_count, 1);
        assert_eq!(snapshot.web_content_total_rss_kb, 2000);
        assert_eq!(snapshot.web_content_largest_rss_kb, 2000);
        assert_eq!(snapshot.total_rss_kb, 3000);
    }
}
