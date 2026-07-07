use serde::Serialize;
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryProcessBucket {
    count: usize,
    total_rss_kb: u64,
    largest_rss_kb: u64,
}

impl MemoryProcessBucket {
    fn empty() -> Self {
        Self {
            count: 0,
            total_rss_kb: 0,
            largest_rss_kb: 0,
        }
    }

    fn add(&mut self, rss_kb: u64) {
        self.count += 1;
        self.total_rss_kb += rss_kb;
        self.largest_rss_kb = self.largest_rss_kb.max(rss_kb);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemorySnapshot {
    app_pid: u32,
    app_rss_kb: u64,
    web_content_count: usize,
    web_content_total_rss_kb: u64,
    web_content_largest_rss_kb: u64,
    web_content: MemoryProcessBucket,
    web_kit_gpu: MemoryProcessBucket,
    web_kit_networking: MemoryProcessBucket,
    direct_pi_children: MemoryProcessBucket,
    defunct_direct_pi_children: usize,
    other_direct_children: MemoryProcessBucket,
    total_rss_kb: u64,
    process_tree_total_rss_kb: u64,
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
        ppid: u32,
        rss_kb: u64,
        elapsed_seconds: Option<u64>,
        stat: String,
        command: String,
    }

    let mut rows = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let mut parts = trimmed.split_whitespace();
        let Some(pid_raw) = parts.next() else {
            continue;
        };
        let Some(ppid_raw) = parts.next() else {
            continue;
        };
        let Some(rss_raw) = parts.next() else {
            continue;
        };
        let Some(etime_raw) = parts.next() else {
            continue;
        };
        let Some(stat_raw) = parts.next() else {
            continue;
        };
        let command_start = trimmed
            .find(stat_raw)
            .map(|idx| idx + stat_raw.len())
            .unwrap_or(trimmed.len());
        let command = trimmed.get(command_start..).unwrap_or("").trim_start();
        let Ok(pid) = pid_raw.parse::<u32>() else {
            continue;
        };
        let Ok(ppid) = ppid_raw.parse::<u32>() else {
            continue;
        };
        let Ok(rss_kb) = rss_raw.parse::<u64>() else {
            continue;
        };
        rows.push(Row {
            pid,
            ppid,
            rss_kb,
            elapsed_seconds: parse_ps_elapsed_seconds(etime_raw),
            stat: stat_raw.to_string(),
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
    let mut web_content = MemoryProcessBucket::empty();
    let mut web_kit_gpu = MemoryProcessBucket::empty();
    let mut web_kit_networking = MemoryProcessBucket::empty();
    let mut direct_pi_children = MemoryProcessBucket::empty();
    let mut other_direct_children = MemoryProcessBucket::empty();
    let mut defunct_direct_pi_children = 0_usize;

    for row in rows {
        if row.pid == app_pid {
            continue;
        }
        let belongs_to_current_app = match (app_elapsed_seconds, row.elapsed_seconds) {
            (Some(app_elapsed), Some(helper_elapsed)) => helper_elapsed <= app_elapsed + 2,
            _ => true,
        };
        if belongs_to_current_app && row.command.contains("com.apple.WebKit.WebContent") {
            web_content.add(row.rss_kb);
            continue;
        }
        if belongs_to_current_app && row.command.contains("com.apple.WebKit.GPU") {
            web_kit_gpu.add(row.rss_kb);
            continue;
        }
        if belongs_to_current_app && row.command.contains("com.apple.WebKit.Networking") {
            web_kit_networking.add(row.rss_kb);
            continue;
        }
        if row.ppid == app_pid {
            let command_lc = row.command.to_lowercase();
            let looks_defunct = row.stat.contains('Z') || command_lc.contains("defunct");
            if looks_defunct {
                defunct_direct_pi_children += 1;
                continue;
            }
            let looks_like_pi = command_lc.contains(" pi")
                || command_lc.ends_with("/pi")
                || command_lc.contains("/pi ")
                || command_lc.contains("pi --mode rpc")
                || command_lc.contains("(pi)")
                || command_lc.contains("[pi]");
            if looks_like_pi {
                direct_pi_children.add(row.rss_kb);
            } else {
                other_direct_children.add(row.rss_kb);
            }
        }
    }

    let total_rss_kb = app_rss_kb + web_content.largest_rss_kb;
    let process_tree_total_rss_kb = app_rss_kb
        + web_content.total_rss_kb
        + web_kit_gpu.total_rss_kb
        + web_kit_networking.total_rss_kb
        + direct_pi_children.total_rss_kb
        + other_direct_children.total_rss_kb;

    MemorySnapshot {
        app_pid,
        app_rss_kb,
        web_content_count: web_content.count,
        web_content_total_rss_kb: web_content.total_rss_kb,
        web_content_largest_rss_kb: web_content.largest_rss_kb,
        web_content,
        web_kit_gpu,
        web_kit_networking,
        direct_pi_children,
        defunct_direct_pi_children,
        other_direct_children,
        total_rss_kb,
        process_tree_total_rss_kb,
    }
}

pub(crate) fn get_memory_snapshot() -> Result<MemorySnapshot, String> {
    let app_pid = std::process::id();
    let output = Command::new("ps")
        .args(["-axo", "pid=,ppid=,rss=,etime=,stat=,command="])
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
        let raw = "  10  1  1000  01:00 S target/debug/repohub-gui\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  30  1  3000  02:00 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n";
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(snapshot.app_pid, 10);
        assert_eq!(snapshot.app_rss_kb, 1000);
        assert_eq!(snapshot.web_content_count, 1);
        assert_eq!(snapshot.web_content_total_rss_kb, 2000);
        assert_eq!(snapshot.web_content_largest_rss_kb, 2000);
        assert_eq!(snapshot.total_rss_kb, 3000);
    }

    #[test]
    fn test_parse_ps_memory_snapshot_breaks_out_helpers_and_pi_children() {
        let raw = "  10  1  1000  01:00 S target/debug/repohub-gui\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  21  1  300  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU\n  22  1  100  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking\n  40  10  700  00:10 S /Users/me/.nvm/versions/node/v22/bin/node /usr/local/bin/pi --mode rpc\n  41  10  0  00:10 Z (pi) <defunct>\n";
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(snapshot.web_content.count, 1);
        assert_eq!(snapshot.web_kit_gpu.total_rss_kb, 300);
        assert_eq!(snapshot.web_kit_networking.total_rss_kb, 100);
        assert_eq!(snapshot.direct_pi_children.count, 1);
        assert_eq!(snapshot.direct_pi_children.total_rss_kb, 700);
        assert_eq!(snapshot.defunct_direct_pi_children, 1);
        assert_eq!(snapshot.process_tree_total_rss_kb, 4100);
    }

    #[test]
    fn test_parse_ps_memory_snapshot_counts_plain_defunct_direct_children() {
        let raw = "  10  1  1000  01:00 S target/debug/repohub-gui\n  41  10  0  00:10 Z <defunct>\n  42  10  0  00:08 Zs <defunct>\n";
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(snapshot.defunct_direct_pi_children, 2);
        assert_eq!(snapshot.other_direct_children.count, 0);
        assert_eq!(snapshot.process_tree_total_rss_kb, 1000);
    }
}
