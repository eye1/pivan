use serde::Serialize;
use std::collections::HashSet;
use std::process::{Command, Output, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const PRIMARY_FOOTPRINT_TIMEOUT: Duration = Duration::from_millis(7_500);
const DIAGNOSTIC_FOOTPRINT_TIMEOUT: Duration = Duration::from_millis(7_500);
const FOOTPRINT_CACHE_TTL: Duration = Duration::from_secs(30);
const FOOTPRINT_FAILURE_CACHE_TTL: Duration = Duration::from_secs(5);

#[derive(Clone, Debug)]
struct Row {
    pid: u32,
    ppid: u32,
    rss_kb: u64,
    elapsed_seconds: Option<u64>,
    stat: String,
    command: String,
}

#[derive(Clone, Serialize)]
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

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryFootprintBucket {
    count: usize,
    total_kb: u64,
    largest_kb: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryProcessSummary {
    pid: u32,
    ppid: u32,
    rss_kb: u64,
    elapsed_seconds: Option<u64>,
    stat: String,
    command_basename: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryProcessDetails {
    web_content: Vec<MemoryProcessSummary>,
    web_kit_gpu: Vec<MemoryProcessSummary>,
    web_kit_networking: Vec<MemoryProcessSummary>,
    direct_pi_children: Vec<MemoryProcessSummary>,
    other_direct_children: Vec<MemoryProcessSummary>,
    defunct_direct_children: Vec<MemoryProcessSummary>,
}

impl MemoryFootprintBucket {
    fn empty() -> Self {
        Self {
            count: 0,
            total_kb: 0,
            largest_kb: 0,
        }
    }

    fn add(&mut self, footprint_kb: u64) {
        self.count += 1;
        self.total_kb += footprint_kb;
        self.largest_kb = self.largest_kb.max(footprint_kb);
    }
}

#[derive(Clone, Serialize)]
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
    processes: MemoryProcessDetails,
    total_rss_kb: u64,
    process_tree_total_rss_kb: u64,
    footprint_status: String,
    footprint_error: Option<String>,
    footprint_total_kb: Option<u64>,
    app_footprint_kb: Option<u64>,
    web_content_footprint: MemoryFootprintBucket,
    web_kit_gpu_footprint: MemoryFootprintBucket,
    web_kit_networking_footprint: MemoryFootprintBucket,
    footprint_age_ms: Option<u64>,
    footprint_duration_ms: Option<u64>,
    primary_footprint_status: String,
    primary_footprint_error: Option<String>,
    primary_footprint_duration_ms: Option<u64>,
    diagnostic_footprint_status: String,
    diagnostic_footprint_error: Option<String>,
    diagnostic_footprint_duration_ms: Option<u64>,
}

#[derive(Clone)]
struct FootprintData {
    status: String,
    error: Option<String>,
    total_kb: Option<u64>,
    app_kb: Option<u64>,
    web_content: MemoryFootprintBucket,
    web_kit_gpu: MemoryFootprintBucket,
    web_kit_networking: MemoryFootprintBucket,
    age_ms: Option<u64>,
    duration_ms: Option<u64>,
}

impl FootprintData {
    fn unavailable(status: &str, error: impl Into<Option<String>>) -> Self {
        Self {
            status: status.to_string(),
            error: error.into(),
            total_kb: None,
            app_kb: None,
            web_content: MemoryFootprintBucket::empty(),
            web_kit_gpu: MemoryFootprintBucket::empty(),
            web_kit_networking: MemoryFootprintBucket::empty(),
            age_ms: None,
            duration_ms: None,
        }
    }

    fn with_age(mut self, age_ms: u64) -> Self {
        self.age_ms = Some(age_ms);
        self
    }

    fn is_available(&self) -> bool {
        self.status == "available"
    }

    fn primary_total_kb(&self) -> u64 {
        self.app_kb.unwrap_or(0) + self.web_content.total_kb
    }

    fn diagnostic_total_kb(&self) -> u64 {
        self.web_kit_gpu.total_kb + self.web_kit_networking.total_kb
    }
}

#[derive(Clone)]
struct CombinedFootprintData {
    status: String,
    error: Option<String>,
    total_kb: Option<u64>,
    app_kb: Option<u64>,
    web_content: MemoryFootprintBucket,
    web_kit_gpu: MemoryFootprintBucket,
    web_kit_networking: MemoryFootprintBucket,
    age_ms: Option<u64>,
    duration_ms: Option<u64>,
    primary_status: String,
    primary_error: Option<String>,
    primary_duration_ms: Option<u64>,
    diagnostic_status: String,
    diagnostic_error: Option<String>,
    diagnostic_duration_ms: Option<u64>,
}

impl CombinedFootprintData {
    fn from_samples(primary: FootprintData, diagnostic: FootprintData) -> Self {
        let primary_total_kb = primary.primary_total_kb();
        let total_kb = if primary.is_available() && primary_total_kb > 0 {
            Some(
                primary.total_kb.unwrap_or(primary_total_kb)
                    + if diagnostic.is_available() {
                        diagnostic
                            .total_kb
                            .unwrap_or_else(|| diagnostic.diagnostic_total_kb())
                    } else {
                        0
                    },
            )
        } else {
            None
        };

        Self {
            status: primary.status.clone(),
            error: primary.error.clone(),
            total_kb,
            app_kb: primary.app_kb,
            web_content: primary.web_content,
            web_kit_gpu: diagnostic.web_kit_gpu,
            web_kit_networking: diagnostic.web_kit_networking,
            age_ms: primary.age_ms,
            duration_ms: primary.duration_ms,
            primary_status: primary.status,
            primary_error: primary.error,
            primary_duration_ms: primary.duration_ms,
            diagnostic_status: diagnostic.status,
            diagnostic_error: diagnostic.error,
            diagnostic_duration_ms: diagnostic.duration_ms,
        }
    }
}

#[derive(Clone)]
struct CachedFootprint {
    pids: Vec<u32>,
    collected_at: Instant,
    data: FootprintData,
}

impl CachedFootprint {
    fn sample_at(&self, pids: &[u32], now: Instant) -> Option<FootprintData> {
        let age = now.saturating_duration_since(self.collected_at);
        let ttl = if self.data.is_available() {
            FOOTPRINT_CACHE_TTL
        } else {
            FOOTPRINT_FAILURE_CACHE_TTL
        };
        if self.pids != pids || age >= ttl {
            return None;
        }
        Some(
            self.data
                .clone()
                .with_age(age.as_millis().min(u128::from(u64::MAX)) as u64),
        )
    }
}

static PRIMARY_FOOTPRINT_CACHE: OnceLock<Mutex<Option<CachedFootprint>>> = OnceLock::new();
static DIAGNOSTIC_FOOTPRINT_CACHE: OnceLock<Mutex<Option<CachedFootprint>>> = OnceLock::new();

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

fn parse_ps_rows(raw: &str) -> Vec<Row> {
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
    rows
}

fn belongs_to_current_app(app_elapsed_seconds: Option<u64>, row: &Row) -> bool {
    match (app_elapsed_seconds, row.elapsed_seconds) {
        (Some(app_elapsed), Some(helper_elapsed)) => helper_elapsed <= app_elapsed + 2,
        _ => true,
    }
}

fn is_webkit_helper_command(command: &str, helper_name: &str) -> bool {
    let helper_xpc = format!("/{helper_name}.xpc/");
    if command.contains(&helper_xpc) {
        return true;
    }
    command.split_whitespace().next().is_some_and(|executable| {
        executable == helper_name || executable.ends_with(&format!("/{helper_name}"))
    })
}

fn is_web_content(row: &Row) -> bool {
    is_webkit_helper_command(&row.command, "com.apple.WebKit.WebContent")
}

fn is_web_kit_gpu(row: &Row) -> bool {
    is_webkit_helper_command(&row.command, "com.apple.WebKit.GPU")
}

fn is_web_kit_networking(row: &Row) -> bool {
    is_webkit_helper_command(&row.command, "com.apple.WebKit.Networking")
}

fn command_basename(command: &str) -> String {
    let executable = command.split_whitespace().next().unwrap_or(command).trim();
    executable
        .rsplit('/')
        .next()
        .filter(|value| !value.is_empty())
        .unwrap_or(executable)
        .to_string()
}

fn process_summary(row: &Row) -> MemoryProcessSummary {
    MemoryProcessSummary {
        pid: row.pid,
        ppid: row.ppid,
        rss_kb: row.rss_kb,
        elapsed_seconds: row.elapsed_seconds,
        stat: row.stat.clone(),
        command_basename: command_basename(&row.command),
    }
}

fn looks_defunct(row: &Row) -> bool {
    row.stat.contains('Z') || row.command.to_lowercase().contains("defunct")
}

fn looks_like_pi_command(row: &Row) -> bool {
    row.command.split_whitespace().any(|token| {
        let executable = token.trim_matches(|ch| ch == '"' || ch == '\'' || ch == '(' || ch == ')');
        executable == "pi"
            || executable.ends_with("/pi")
            || executable == "[pi]"
            || executable == "(pi)"
            || executable.contains("/@earendil-works/pi-coding-agent/")
            || executable.contains("/pi-coding-agent/dist/bundle/cli.js")
    })
}

fn is_direct_pi_child(row: &Row, app_pid: u32) -> bool {
    row.ppid == app_pid && !looks_defunct(row) && looks_like_pi_command(row)
}

fn direct_pi_child_rows(rows: &[Row], app_pid: u32) -> Vec<&Row> {
    rows.iter()
        .filter(|row| is_direct_pi_child(row, app_pid))
        .collect()
}

fn sort_process_summaries(processes: &mut [MemoryProcessSummary]) {
    processes.sort_by(|left, right| {
        right
            .rss_kb
            .cmp(&left.rss_kb)
            .then_with(|| left.pid.cmp(&right.pid))
    });
}

#[cfg(test)]
fn parse_ps_memory_snapshot(raw: &str, app_pid: u32) -> MemorySnapshot {
    let rows = parse_ps_rows(raw);
    let footprint = CombinedFootprintData::from_samples(
        FootprintData::unavailable("not_collected", None),
        FootprintData::unavailable("not_collected", None),
    );
    build_memory_snapshot(rows, app_pid, footprint)
}

fn build_memory_snapshot(
    rows: Vec<Row>,
    app_pid: u32,
    footprint: CombinedFootprintData,
) -> MemorySnapshot {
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
    let mut web_content_processes = Vec::new();
    let mut web_kit_gpu_processes = Vec::new();
    let mut web_kit_networking_processes = Vec::new();
    let mut direct_pi_child_processes = Vec::new();
    let mut other_direct_child_processes = Vec::new();
    let mut defunct_direct_child_processes = Vec::new();

    for row in &rows {
        if row.pid == app_pid {
            continue;
        }
        let belongs_to_current_app = belongs_to_current_app(app_elapsed_seconds, row);
        if belongs_to_current_app && is_web_content(row) {
            web_content.add(row.rss_kb);
            web_content_processes.push(process_summary(row));
            continue;
        }
        if belongs_to_current_app && is_web_kit_gpu(row) {
            web_kit_gpu.add(row.rss_kb);
            web_kit_gpu_processes.push(process_summary(row));
            continue;
        }
        if belongs_to_current_app && is_web_kit_networking(row) {
            web_kit_networking.add(row.rss_kb);
            web_kit_networking_processes.push(process_summary(row));
            continue;
        }
        if row.ppid == app_pid {
            if looks_defunct(row) {
                defunct_direct_pi_children += 1;
                defunct_direct_child_processes.push(process_summary(row));
                continue;
            }
            if looks_like_pi_command(row) {
                direct_pi_children.add(row.rss_kb);
                direct_pi_child_processes.push(process_summary(row));
            } else {
                other_direct_children.add(row.rss_kb);
                other_direct_child_processes.push(process_summary(row));
            }
        }
    }

    for processes in [
        &mut web_content_processes,
        &mut web_kit_gpu_processes,
        &mut web_kit_networking_processes,
        &mut direct_pi_child_processes,
        &mut other_direct_child_processes,
        &mut defunct_direct_child_processes,
    ] {
        sort_process_summaries(processes);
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
        processes: MemoryProcessDetails {
            web_content: web_content_processes,
            web_kit_gpu: web_kit_gpu_processes,
            web_kit_networking: web_kit_networking_processes,
            direct_pi_children: direct_pi_child_processes,
            other_direct_children: other_direct_child_processes,
            defunct_direct_children: defunct_direct_child_processes,
        },
        total_rss_kb,
        process_tree_total_rss_kb,
        footprint_status: footprint.status,
        footprint_error: footprint.error,
        footprint_total_kb: footprint.total_kb,
        app_footprint_kb: footprint.app_kb,
        web_content_footprint: footprint.web_content,
        web_kit_gpu_footprint: footprint.web_kit_gpu,
        web_kit_networking_footprint: footprint.web_kit_networking,
        footprint_age_ms: footprint.age_ms,
        footprint_duration_ms: footprint.duration_ms,
        primary_footprint_status: footprint.primary_status,
        primary_footprint_error: footprint.primary_error,
        primary_footprint_duration_ms: footprint.primary_duration_ms,
        diagnostic_footprint_status: footprint.diagnostic_status,
        diagnostic_footprint_error: footprint.diagnostic_error,
        diagnostic_footprint_duration_ms: footprint.diagnostic_duration_ms,
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StalePiChildCleanupResult {
    inspected_pids: Vec<u32>,
    candidate_pids: Vec<u32>,
    signaled_pids: Vec<u32>,
    remaining_pids: Vec<u32>,
    before_count: usize,
    signaled_count: usize,
    remaining_count: usize,
}

fn read_process_rows() -> Result<Vec<Row>, String> {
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
    Ok(parse_ps_rows(&String::from_utf8_lossy(&output.stdout)))
}

#[cfg(unix)]
fn signal_stale_pi_child(pid: u32) -> bool {
    unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) == 0 }
}

#[cfg(not(unix))]
fn signal_stale_pi_child(_pid: u32) -> bool {
    false
}

pub(crate) fn cleanup_stale_pi_rpc_children(
    expected_pids: Vec<u32>,
) -> Result<StalePiChildCleanupResult, String> {
    let app_pid = std::process::id();
    let mut inspected_pids: Vec<u32> = expected_pids
        .into_iter()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    inspected_pids.sort_unstable();
    let expected: HashSet<u32> = inspected_pids.iter().copied().collect();
    let rows = read_process_rows()?;
    let mut candidate_pids: Vec<u32> = direct_pi_child_rows(&rows, app_pid)
        .into_iter()
        .filter(|row| expected.contains(&row.pid))
        .map(|row| row.pid)
        .collect();
    candidate_pids.sort_unstable();
    candidate_pids.dedup();

    let mut signaled_pids = Vec::new();
    for pid in &candidate_pids {
        if signal_stale_pi_child(*pid) {
            signaled_pids.push(*pid);
        }
    }

    let mut remaining_pids = candidate_pids.clone();
    for _ in 0..10 {
        std::thread::sleep(Duration::from_millis(50));
        let rows = read_process_rows()?;
        remaining_pids = direct_pi_child_rows(&rows, app_pid)
            .into_iter()
            .filter(|row| candidate_pids.contains(&row.pid))
            .map(|row| row.pid)
            .collect();
        remaining_pids.sort_unstable();
        remaining_pids.dedup();
        if remaining_pids.is_empty() {
            break;
        }
    }

    Ok(StalePiChildCleanupResult {
        inspected_pids,
        before_count: candidate_pids.len(),
        signaled_count: signaled_pids.len(),
        remaining_count: remaining_pids.len(),
        candidate_pids,
        signaled_pids,
        remaining_pids,
    })
}

fn primary_footprint_pids(rows: &[Row], app_pid: u32) -> Vec<u32> {
    let app_elapsed_seconds = rows
        .iter()
        .find(|row| row.pid == app_pid)
        .and_then(|row| row.elapsed_seconds);
    let mut pids = vec![app_pid];
    for row in rows {
        if row.pid == app_pid || !belongs_to_current_app(app_elapsed_seconds, row) {
            continue;
        }
        if is_web_content(row) {
            pids.push(row.pid);
        }
    }
    pids.sort_unstable();
    pids.dedup();
    pids
}

fn diagnostic_footprint_pids(rows: &[Row], app_pid: u32) -> Vec<u32> {
    let app_elapsed_seconds = rows
        .iter()
        .find(|row| row.pid == app_pid)
        .and_then(|row| row.elapsed_seconds);
    let mut pids = Vec::new();
    for row in rows {
        if row.pid == app_pid || !belongs_to_current_app(app_elapsed_seconds, row) {
            continue;
        }
        if is_web_kit_gpu(row) || is_web_kit_networking(row) {
            pids.push(row.pid);
        }
    }
    pids.sort_unstable();
    pids.dedup();
    pids
}

fn classify_footprint_pid(rows: &[Row], app_pid: u32, pid: u32) -> Option<&'static str> {
    if pid == app_pid {
        return Some("app");
    }
    rows.iter().find(|row| row.pid == pid).and_then(|row| {
        if is_web_content(row) {
            Some("web_content")
        } else if is_web_kit_gpu(row) {
            Some("web_kit_gpu")
        } else if is_web_kit_networking(row) {
            Some("web_kit_networking")
        } else {
            None
        }
    })
}

fn parse_size_to_kb(raw: &str) -> Option<u64> {
    let mut parts = raw.split_whitespace();
    let number = parts.next()?.replace(',', "");
    let unit = parts
        .next()?
        .trim_matches(|ch: char| !ch.is_ascii_alphabetic());
    let value = number.parse::<f64>().ok()?;
    let multiplier = match unit.to_ascii_lowercase().as_str() {
        "b" | "byte" | "bytes" => 1.0 / 1024.0,
        "k" | "kb" | "kib" => 1.0,
        "m" | "mb" | "mib" => 1024.0,
        "g" | "gb" | "gib" => 1024.0 * 1024.0,
        "t" | "tb" | "tib" => 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    Some((value * multiplier).round() as u64)
}

fn parse_footprint_header_pid(line: &str) -> Option<u32> {
    if !line.contains("Footprint:") || line.starts_with("Summary Footprint:") {
        return None;
    }
    let before_colon = line.split_once(':')?.0;
    let start = before_colon.rfind('[')?;
    let end = before_colon.rfind(']')?;
    if end <= start {
        return None;
    }
    before_colon[start + 1..end].parse::<u32>().ok()
}

fn parse_size_after_label(line: &str, label: &str) -> Option<u64> {
    let (_, rest) = line.split_once(label)?;
    parse_size_to_kb(rest.trim())
}

fn parse_footprint_output(
    raw: &str,
    rows: &[Row],
    app_pid: u32,
    duration_ms: u64,
) -> FootprintData {
    let mut current_pid = None;
    let mut summary_kb = None;
    let mut app_kb = None;
    let mut web_content = MemoryFootprintBucket::empty();
    let mut web_kit_gpu = MemoryFootprintBucket::empty();
    let mut web_kit_networking = MemoryFootprintBucket::empty();
    let mut process_count = 0_usize;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("Summary Footprint:") {
            summary_kb = parse_size_after_label(trimmed, "Summary Footprint:");
            current_pid = None;
            continue;
        }
        if let Some(pid) = parse_footprint_header_pid(trimmed) {
            current_pid = Some(pid);
            continue;
        }
        if !trimmed.starts_with("phys_footprint:") || trimmed.starts_with("phys_footprint_peak:") {
            continue;
        }
        let Some(pid) = current_pid else {
            continue;
        };
        let Some(footprint_kb) = parse_size_after_label(trimmed, "phys_footprint:") else {
            continue;
        };
        match classify_footprint_pid(rows, app_pid, pid) {
            Some("app") => {
                app_kb = Some(footprint_kb);
                process_count += 1;
            }
            Some("web_content") => {
                web_content.add(footprint_kb);
                process_count += 1;
            }
            Some("web_kit_gpu") => {
                web_kit_gpu.add(footprint_kb);
                process_count += 1;
            }
            Some("web_kit_networking") => {
                web_kit_networking.add(footprint_kb);
                process_count += 1;
            }
            _ => {}
        }
    }

    if process_count == 0 {
        return FootprintData::unavailable(
            "parse_failed",
            Some("footprint output did not include parsable phys_footprint rows".to_string()),
        );
    }

    let summed_kb = app_kb.unwrap_or(0)
        + web_content.total_kb
        + web_kit_gpu.total_kb
        + web_kit_networking.total_kb;
    FootprintData {
        status: "available".to_string(),
        error: None,
        total_kb: summary_kb.or(Some(summed_kb)),
        app_kb,
        web_content,
        web_kit_gpu,
        web_kit_networking,
        age_ms: Some(0),
        duration_ms: Some(duration_ms),
    }
}

enum FootprintRunError {
    Missing(String),
    Timeout,
    Failed(String),
}

fn run_footprint_with_timeout(
    pids: &[u32],
    timeout: Duration,
) -> Result<(Output, u64), FootprintRunError> {
    let mut command = Command::new("footprint");
    for pid in pids {
        command.arg("-p").arg(pid.to_string());
    }
    let started = Instant::now();
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| FootprintRunError::Missing(err.to_string()))?;

    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                let duration_ms = started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64;
                let output = child
                    .wait_with_output()
                    .map_err(|err| FootprintRunError::Failed(err.to_string()))?;
                return Ok((output, duration_ms));
            }
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait_with_output();
                return Err(FootprintRunError::Timeout);
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(err) => return Err(FootprintRunError::Failed(err.to_string())),
        }
    }
}

fn collect_footprint_scope(
    rows: &[Row],
    app_pid: u32,
    pids: Vec<u32>,
    timeout: Duration,
    cache: &'static OnceLock<Mutex<Option<CachedFootprint>>>,
) -> FootprintData {
    if pids.is_empty() {
        return FootprintData::unavailable("no_processes", None);
    }

    let cache = cache.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some(cached) = guard.as_ref() {
            if let Some(sample) = cached.sample_at(&pids, Instant::now()) {
                return sample;
            }
        }
    }

    let data = match run_footprint_with_timeout(&pids, timeout) {
        Ok((output, duration_ms)) if output.status.success() => {
            let raw = String::from_utf8_lossy(&output.stdout);
            let mut parsed = parse_footprint_output(&raw, rows, app_pid, duration_ms);
            if parsed.status == "parse_failed" {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                if !stderr.is_empty() {
                    parsed.error = Some(format!(
                        "{}; stderr: {}",
                        parsed.error.unwrap_or_default(),
                        stderr
                    ));
                }
            }
            parsed
        }
        Ok((output, _)) => FootprintData::unavailable(
            "failed",
            Some(String::from_utf8_lossy(&output.stderr).trim().to_string()),
        ),
        Err(FootprintRunError::Missing(err)) => {
            FootprintData::unavailable("unavailable", Some(err))
        }
        Err(FootprintRunError::Timeout) => FootprintData::unavailable(
            "timeout",
            Some(format!(
                "footprint timed out after {} ms",
                timeout.as_millis()
            )),
        ),
        Err(FootprintRunError::Failed(err)) => FootprintData::unavailable("failed", Some(err)),
    };

    if let Ok(mut guard) = cache.lock() {
        *guard = Some(CachedFootprint {
            pids,
            collected_at: Instant::now(),
            data: data.clone(),
        });
    }

    data
}

fn collect_footprint(rows: &[Row], app_pid: u32) -> CombinedFootprintData {
    if !cfg!(target_os = "macos") {
        return CombinedFootprintData::from_samples(
            FootprintData::unavailable("not_macos", None),
            FootprintData::unavailable("not_macos", None),
        );
    }

    let primary = collect_footprint_scope(
        rows,
        app_pid,
        primary_footprint_pids(rows, app_pid),
        PRIMARY_FOOTPRINT_TIMEOUT,
        &PRIMARY_FOOTPRINT_CACHE,
    );
    let primary_returned_at = Instant::now();
    let diagnostic_pids = diagnostic_footprint_pids(rows, app_pid);
    let diagnostic = if diagnostic_pids.is_empty() {
        FootprintData::unavailable("not_applicable", None)
    } else {
        collect_footprint_scope(
            rows,
            app_pid,
            diagnostic_pids,
            DIAGNOSTIC_FOOTPRINT_TIMEOUT,
            &DIAGNOSTIC_FOOTPRINT_CACHE,
        )
    };
    // Age belongs to the primary observation, not the end of slower helper work.
    let primary = match primary.age_ms {
        Some(age) => primary.with_age(
            age.saturating_add(
                primary_returned_at
                    .elapsed()
                    .as_millis()
                    .min(u128::from(u64::MAX)) as u64,
            ),
        ),
        None => primary,
    };
    CombinedFootprintData::from_samples(primary, diagnostic)
}

pub(crate) fn get_memory_snapshot() -> Result<MemorySnapshot, String> {
    let app_pid = std::process::id();
    let rows = read_process_rows()?;
    let footprint = collect_footprint(&rows, app_pid);
    Ok(build_memory_snapshot(rows, app_pid, footprint))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_footprint_scopes_allow_seven_and_a_half_seconds() {
        assert_eq!(PRIMARY_FOOTPRINT_TIMEOUT, Duration::from_millis(7_500));
        assert_eq!(DIAGNOSTIC_FOOTPRINT_TIMEOUT, Duration::from_millis(7_500));
    }

    #[test]
    fn failed_footprint_cache_retries_after_five_seconds_not_thirty() {
        let now = Instant::now();
        for status in ["timeout", "parse_failed", "unavailable", "failed"] {
            let cached = CachedFootprint {
                pids: vec![10, 20],
                collected_at: now,
                data: FootprintData::unavailable(status, Some("diagnostic".to_string())),
            };
            let reused = cached
                .sample_at(&[10, 20], now + Duration::from_secs(4))
                .unwrap();
            assert_eq!(reused.status, status);
            assert_eq!(reused.error.as_deref(), Some("diagnostic"));
            assert_eq!(reused.age_ms, Some(4000));
            assert!(cached
                .sample_at(&[10, 20], now + Duration::from_secs(5))
                .is_none());
            assert!(cached.sample_at(&[10, 21], now).is_none());
        }
    }

    #[test]
    fn recovered_footprint_keeps_success_cache_and_observation_age() {
        let now = Instant::now();
        let rows = parse_ps_rows("10 1 1000 01:00 S target/debug/Pivan\n");
        let cached = CachedFootprint {
            pids: vec![10],
            collected_at: now,
            data: parse_footprint_output(
                "Pivan [10]: 64-bit Footprint: 45 MB\n    phys_footprint: 45 MB\n",
                &rows,
                10,
                12,
            ),
        };
        let sample = cached
            .sample_at(&[10], now + Duration::from_secs(29))
            .unwrap();
        assert_eq!(sample.status, "available");
        assert_eq!(sample.app_kb, Some(45 * 1024));
        assert_eq!(sample.age_ms, Some(29000));
        assert_eq!(sample.duration_ms, Some(12));
        assert!(cached
            .sample_at(&[10], now + Duration::from_secs(30))
            .is_none());
    }

    #[test]
    fn test_parse_ps_memory_snapshot_filters_stale_webcontent() {
        let raw = "  10  1  1000  01:00 S target/debug/Pivan\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  30  1  3000  02:00 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n";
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
        let raw = "  10  1  1000  01:00 S target/debug/Pivan\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  21  1  300  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU\n  22  1  100  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking\n  40  10  700  00:10 S /Users/me/.nvm/versions/node/v22/bin/node /usr/local/bin/pi --mode rpc\n  41  10  0  00:10 Z (pi) <defunct>\n  42  10  800  00:10 S /Users/me/.nvm/versions/node/v22/bin/node /app/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js --mode rpc\n";
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(snapshot.web_content.count, 1);
        assert_eq!(snapshot.web_kit_gpu.total_rss_kb, 300);
        assert_eq!(snapshot.web_kit_networking.total_rss_kb, 100);
        assert_eq!(snapshot.direct_pi_children.count, 2);
        assert_eq!(snapshot.direct_pi_children.total_rss_kb, 1500);
        assert_eq!(snapshot.defunct_direct_pi_children, 1);
        assert_eq!(
            snapshot.processes.web_content[0].command_basename,
            "com.apple.WebKit.WebContent"
        );
        let direct_pi_child_pids: Vec<u32> = snapshot
            .processes
            .direct_pi_children
            .iter()
            .map(|process| process.pid)
            .collect();
        assert_eq!(direct_pi_child_pids, vec![42, 40]);
        assert_eq!(
            snapshot.processes.direct_pi_children[0].command_basename,
            "node"
        );
        assert_eq!(snapshot.processes.defunct_direct_children[0].pid, 41);
        assert_eq!(snapshot.process_tree_total_rss_kb, 4900);
    }

    #[test]
    fn test_parse_ps_memory_snapshot_counts_plain_defunct_direct_children() {
        let raw = "  10  1  1000  01:00 S target/debug/Pivan\n  41  10  0  00:10 Z <defunct>\n  42  10  0  00:08 Zs <defunct>\n";
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(snapshot.defunct_direct_pi_children, 2);
        assert_eq!(snapshot.processes.defunct_direct_children.len(), 2);
        assert_eq!(snapshot.other_direct_children.count, 0);
        assert_eq!(snapshot.process_tree_total_rss_kb, 1000);
    }

    #[test]
    fn test_parse_ps_memory_snapshot_does_not_count_ps_pid_argument_as_pi_child() {
        let raw = "  10  1  1000  01:00 S target/debug/Pivan\n  42  10  2000  00:00 R ps -axo pid=,ppid=,rss=,etime=,stat=,command=\n  43  10  3000  00:10 S /usr/local/bin/pi --mode rpc\n";
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(snapshot.direct_pi_children.count, 1);
        assert_eq!(snapshot.processes.direct_pi_children[0].pid, 43);
        assert_eq!(snapshot.other_direct_children.count, 1);
        assert_eq!(snapshot.processes.other_direct_children[0].pid, 42);
    }

    #[cfg(unix)]
    #[test]
    fn test_cleanup_stale_pi_rpc_children_signals_only_expected_app_owned_pi_children() {
        let dir = tempfile::tempdir().unwrap();
        let fake_pi = dir.path().join("pi");
        std::fs::write(
            &fake_pi,
            "#!/bin/sh\ntrap 'exit 0' TERM\nwhile :; do sleep 0.05; done\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&fake_pi).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&fake_pi, perms).unwrap();

        let mut child = std::process::Command::new(&fake_pi)
            .args(["--mode", "rpc"])
            .spawn()
            .unwrap();
        std::thread::sleep(Duration::from_millis(100));

        let result = cleanup_stale_pi_rpc_children(vec![child.id()]).unwrap();

        assert_eq!(result.inspected_pids, vec![child.id()]);
        assert_eq!(result.candidate_pids, vec![child.id()]);
        assert_eq!(result.signaled_pids, vec![child.id()]);
        assert_eq!(result.remaining_pids, Vec::<u32>::new());
        let _ = child.wait();
    }

    #[test]
    fn test_helper_footprint_pids_reuses_current_webkit_filter() {
        let raw = "  10  1  1000  01:00 S target/debug/Pivan\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  21  1  300  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU\n  22  1  100  02:00 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking\n";
        let rows = parse_ps_rows(raw);

        assert_eq!(primary_footprint_pids(&rows, 10), vec![10, 20]);
        assert_eq!(diagnostic_footprint_pids(&rows, 10), vec![21]);
    }

    #[test]
    fn test_helper_footprint_pids_ignores_shell_commands_mentioning_webkit() {
        let raw = "  10  1  1000  01:00 S target/debug/Pivan\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  30  10  100  00:01 S /bin/bash -c rg com.apple.WebKit.GPU src-tauri/src/memory_ops.rs\n";
        let rows = parse_ps_rows(raw);
        let snapshot = parse_ps_memory_snapshot(raw, 10);

        assert_eq!(primary_footprint_pids(&rows, 10), vec![10, 20]);
        assert!(diagnostic_footprint_pids(&rows, 10).is_empty());
        assert_eq!(snapshot.web_kit_gpu.count, 0);
        assert_eq!(snapshot.other_direct_children.count, 1);
    }

    #[test]
    fn test_parse_footprint_output_attributes_processes_and_summary() {
        let ps_raw = "  10  1  1000  01:00 S target/debug/Pivan\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n  21  1  300  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU\n  22  1  100  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking\n";
        let rows = parse_ps_rows(ps_raw);
        let footprint_raw = "com.apple.WebKit.WebContent [20]: 64-bit    Footprint: 250 MB (16384 bytes per page)\nShared with com.apple.WebKit.GPU [21]:\n    phys_footprint: 250 MB\nPivan [10]: 64-bit    Footprint: 45 MB (16384 bytes per page)\nShared with com.apple.WebKit.WebContent [20], com.apple.WebKit.GPU [21]:\n    phys_footprint: 45 MB\ncom.apple.WebKit.GPU [21]: 64-bit    Footprint: 38 MB (16384 bytes per page)\nShared with Pivan [10]:\n    phys_footprint: 38 MB\ncom.apple.WebKit.Networking [22]: 64-bit    Footprint: 10 MB (16384 bytes per page)\n    phys_footprint: 10 MB\nSummary Footprint: 343 MB\n";

        let footprint = parse_footprint_output(footprint_raw, &rows, 10, 123);

        assert_eq!(footprint.status, "available");
        assert_eq!(footprint.app_kb, Some(45 * 1024));
        assert_eq!(footprint.web_content.count, 1);
        assert_eq!(footprint.web_content.total_kb, 250 * 1024);
        assert_eq!(footprint.web_kit_gpu.total_kb, 38 * 1024);
        assert_eq!(footprint.web_kit_networking.total_kb, 10 * 1024);
        assert_eq!(footprint.total_kb, Some(343 * 1024));
        assert_eq!(footprint.duration_ms, Some(123));
    }

    #[test]
    fn test_parse_footprint_output_falls_back_to_sum_without_summary() {
        let ps_raw = "  10  1  1000  01:00 S target/debug/Pivan\n  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n";
        let rows = parse_ps_rows(ps_raw);
        let footprint_raw = "Pivan [10]: 64-bit    Footprint: 1.5 GB (16384 bytes per page)\n    phys_footprint: 1536 MB\ncom.apple.WebKit.WebContent [20]: 64-bit    Footprint: 512 KB (16384 bytes per page)\n    phys_footprint: 512 KB\n";

        let footprint = parse_footprint_output(footprint_raw, &rows, 10, 15);

        assert_eq!(footprint.status, "available");
        assert_eq!(footprint.total_kb, Some(1536 * 1024 + 512));
    }

    #[test]
    fn test_combined_footprint_keeps_primary_available_when_diagnostics_timeout() {
        let ps_raw = "  10  1  1000  01:00 S target/debug/Pivan
  20  1  2000  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent
  21  1  300  00:59 S /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU
";
        let rows = parse_ps_rows(ps_raw);
        let primary_raw = "Pivan [10]: 64-bit    Footprint: 45 MB (16384 bytes per page)
    phys_footprint: 45 MB
com.apple.WebKit.WebContent [20]: 64-bit    Footprint: 250 MB (16384 bytes per page)
    phys_footprint: 250 MB
";
        let primary = parse_footprint_output(primary_raw, &rows, 10, 40);
        let diagnostic = FootprintData::unavailable(
            "timeout",
            Some("footprint timed out after 2500 ms".to_string()),
        );

        let footprint = CombinedFootprintData::from_samples(primary, diagnostic);

        assert_eq!(footprint.status, "available");
        assert_eq!(footprint.primary_status, "available");
        assert_eq!(footprint.diagnostic_status, "timeout");
        assert_eq!(footprint.app_kb, Some(45 * 1024));
        assert_eq!(footprint.web_content.total_kb, 250 * 1024);
        assert_eq!(footprint.web_kit_gpu.total_kb, 0);
        assert_eq!(footprint.total_kb, Some((45 + 250) * 1024));
    }

    #[test]
    fn test_parse_footprint_output_reports_parse_failure_shape() {
        let rows = parse_ps_rows("  10  1  1000  01:00 S target/debug/Pivan\n");

        let footprint = parse_footprint_output("not footprint output", &rows, 10, 5);

        assert_eq!(footprint.status, "parse_failed");
        assert!(footprint.total_kb.is_none());
        assert_eq!(footprint.web_content.count, 0);
    }
}
