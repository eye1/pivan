use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[path = "memory_footprint.rs"]
mod footprint;
use footprint::{Kind, Process, Usage};

const FOOTPRINT_CACHE_TTL: Duration = Duration::from_secs(30);
const FOOTPRINT_FAILURE_CACHE_TTL: Duration = Duration::from_secs(5);

#[derive(Clone, Debug)]
struct Row {
    pid: u32,
    ppid: u32,
    elapsed_seconds: Option<u64>,
    stat: String,
    command: String,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryProcessBucket {
    count: usize,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryFootprintBucket {
    count: usize,
    total_kb: Option<u64>,
    largest_kb: Option<u64>,
}
impl MemoryFootprintBucket {
    fn for_sample(sample: &Sample) -> Self {
        Self {
            count: 0,
            total_kb: sample.available().then_some(0),
            largest_kb: sample.available().then_some(0),
        }
    }
    fn add(&mut self, kb: u64) {
        self.count += 1;
        self.total_kb = Some(self.total_kb.unwrap_or(0) + kb);
        self.largest_kb = Some(self.largest_kb.unwrap_or(0).max(kb));
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryProcessSummary {
    pid: u32,
    ppid: u32,
    footprint_kb: Option<u64>,
    process_identity: Option<String>,
    elapsed_seconds: Option<u64>,
    stat: String,
    command_basename: String,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryProcessDetails {
    web_content: Vec<MemoryProcessSummary>,
    web_kit_gpu: Vec<MemoryProcessSummary>,
    web_kit_networking: Vec<MemoryProcessSummary>,
    direct_pi_children: Vec<MemoryProcessSummary>,
    other_direct_children: Vec<MemoryProcessSummary>,
    defunct_direct_children: Vec<MemoryProcessSummary>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemorySnapshot {
    app_pid: u32,
    app_identity: Option<String>,
    attribution_status: String,
    sample_id: Option<String>,
    measured_at_ms: Option<u64>,
    web_content_count: usize,
    web_content: MemoryProcessBucket,
    web_kit_gpu: MemoryProcessBucket,
    web_kit_networking: MemoryProcessBucket,
    direct_pi_children: MemoryProcessBucket,
    defunct_direct_pi_children: usize,
    other_direct_children: MemoryProcessBucket,
    processes: MemoryProcessDetails,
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
struct Sample {
    status: String,
    error: Option<String>,
    values: BTreeMap<u32, Usage>,
    collected_at: Instant,
    measured_at_ms: u64,
}
impl Sample {
    fn failed(error: String) -> Self {
        Self {
            status: "unavailable".into(),
            error: Some(error),
            values: BTreeMap::new(),
            collected_at: Instant::now(),
            measured_at_ms: 0,
        }
    }
    fn available(&self) -> bool {
        self.status == "available"
    }
}

#[derive(Clone)]
struct CachedSample {
    identities: Vec<(Process, Option<u64>)>,
    sample: Sample,
}
static PRIMARY_CACHE: OnceLock<Mutex<Option<CachedSample>>> = OnceLock::new();
static HELPER_CACHE: OnceLock<Mutex<Option<CachedSample>>> = OnceLock::new();
static COLLECTION: Mutex<()> = Mutex::new(());

type Measurements = BTreeMap<u32, Result<Usage, String>>;

fn stable_sample(
    processes: &[Process],
    after_processes: &[Process],
    before: &Measurements,
    after: &Measurements,
) -> Sample {
    if processes != after_processes {
        return Sample::failed("process cohort changed during collection".into());
    }
    let mut values = BTreeMap::new();
    for process in processes {
        match (before.get(&process.pid), after.get(&process.pid)) {
            (Some(Ok(first)), Some(Ok(last))) if first.start == last.start => {
                if values.insert(process.pid, first.clone()).is_some() {
                    return Sample::failed("duplicate process measurement".into());
                }
            }
            _ => {
                return Sample::failed(format!(
                    "incomplete footprint or changed identity for PID {}",
                    process.pid
                ))
            }
        }
    }
    Sample {
        status: "available".into(),
        error: None,
        values,
        collected_at: Instant::now(),
        measured_at_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
    }
}

fn cached_sample(
    processes: &[Process],
    measured: Sample,
    cache: &OnceLock<Mutex<Option<CachedSample>>>,
) -> Sample {
    let identities = processes
        .iter()
        .map(|p| (p.clone(), measured.values.get(&p.pid).map(|v| v.start)))
        .collect::<Vec<_>>();
    let Ok(mut guard) = cache.get_or_init(|| Mutex::new(None)).lock() else {
        return measured;
    };
    if let Some(cached) = guard.as_ref() {
        let ttl = if cached.sample.available() {
            FOOTPRINT_CACHE_TTL
        } else {
            FOOTPRINT_FAILURE_CACHE_TTL
        };
        if cached.identities == identities
            && cached.sample.status == measured.status
            && cached.sample.collected_at.elapsed() < ttl
        {
            return cached.sample.clone();
        }
    }
    *guard = Some(CachedSample {
        identities,
        sample: measured.clone(),
    });
    measured
}

fn parse_ps_elapsed_seconds(raw: &str) -> Option<u64> {
    let (days, time) = if let Some((days, time)) = raw.split_once('-') {
        (days.parse::<u64>().ok()?, time)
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
    raw.lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let pid = fields.next()?.parse().ok()?;
            let ppid = fields.next()?.parse().ok()?;
            let elapsed_seconds = parse_ps_elapsed_seconds(fields.next()?);
            let stat = fields.next()?.to_string();
            let command = fields.collect::<Vec<_>>().join(" ");
            Some(Row {
                pid,
                ppid,
                elapsed_seconds,
                stat,
                command,
            })
        })
        .collect()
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
fn process_summary(row: &Row, usage: Option<&Usage>) -> MemoryProcessSummary {
    MemoryProcessSummary {
        pid: row.pid,
        ppid: row.ppid,
        footprint_kb: usage.map(|v| v.footprint_kb),
        process_identity: usage.map(|v| format!("{}:{}", row.pid, v.start)),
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
fn read_process_rows() -> Result<Vec<Row>, String> {
    let raw = footprint::run_bounded(
        Command::new("ps").args(["-axo", "pid=,ppid=,etime=,stat=,command="]),
        footprint::TIMEOUT,
    )?;
    Ok(parse_ps_rows(&raw))
}

fn build_memory_snapshot(
    rows: &[Row],
    app_pid: u32,
    app_identity: Option<String>,
    cohort: &[Process],
    primary: Sample,
    helpers: Sample,
    duration_ms: u64,
) -> MemorySnapshot {
    let mut processes = MemoryProcessDetails::default();
    let mut web_content_footprint = MemoryFootprintBucket::for_sample(&primary);
    let mut web_kit_gpu_footprint = MemoryFootprintBucket::for_sample(&helpers);
    let mut web_kit_networking_footprint = MemoryFootprintBucket::for_sample(&helpers);
    for process in cohort {
        if process.kind == Kind::App {
            continue;
        }
        let sample = if process.kind == Kind::WebContent {
            &primary
        } else {
            &helpers
        };
        let value = sample.values.get(&process.pid);
        let placeholder = Row {
            pid: process.pid,
            ppid: 0,
            elapsed_seconds: None,
            stat: "unknown".into(),
            command: match process.kind {
                Kind::WebContent => "com.apple.WebKit.WebContent",
                Kind::Gpu => "com.apple.WebKit.GPU",
                _ => "com.apple.WebKit.Networking",
            }
            .into(),
        };
        let row = rows
            .iter()
            .find(|r| r.pid == process.pid)
            .unwrap_or(&placeholder);
        let (details, bucket) = match process.kind {
            Kind::WebContent => (&mut processes.web_content, &mut web_content_footprint),
            Kind::Gpu => (&mut processes.web_kit_gpu, &mut web_kit_gpu_footprint),
            _ => (
                &mut processes.web_kit_networking,
                &mut web_kit_networking_footprint,
            ),
        };
        details.push(process_summary(row, value));
        if let Some(value) = value {
            bucket.add(value.footprint_kb);
        }
    }
    for row in rows.iter().filter(|r| r.ppid == app_pid) {
        let details = if looks_defunct(row) {
            &mut processes.defunct_direct_children
        } else if looks_like_pi_command(row) {
            &mut processes.direct_pi_children
        } else {
            &mut processes.other_direct_children
        };
        details.push(process_summary(row, None));
    }
    let app_footprint_kb = primary.values.get(&app_pid).map(|v| v.footprint_kb);
    let total = app_footprint_kb
        .zip(web_content_footprint.total_kb)
        .map(|(app, web)| app + web);
    MemorySnapshot {
        app_pid,
        app_identity,
        attribution_status: if primary.available() {
            "verified"
        } else {
            "unavailable"
        }
        .into(),
        sample_id: primary
            .available()
            .then(|| format!("{app_pid}:{}", primary.measured_at_ms)),
        measured_at_ms: primary.available().then_some(primary.measured_at_ms),
        web_content_count: processes.web_content.len(),
        web_content: MemoryProcessBucket {
            count: processes.web_content.len(),
        },
        web_kit_gpu: MemoryProcessBucket {
            count: processes.web_kit_gpu.len(),
        },
        web_kit_networking: MemoryProcessBucket {
            count: processes.web_kit_networking.len(),
        },
        direct_pi_children: MemoryProcessBucket {
            count: processes.direct_pi_children.len(),
        },
        defunct_direct_pi_children: processes.defunct_direct_children.len(),
        other_direct_children: MemoryProcessBucket {
            count: processes.other_direct_children.len(),
        },
        processes,
        footprint_status: primary.status.clone(),
        footprint_error: primary.error.clone(),
        footprint_total_kb: total,
        app_footprint_kb,
        web_content_footprint,
        web_kit_gpu_footprint,
        web_kit_networking_footprint,
        footprint_age_ms: primary
            .available()
            .then(|| primary.collected_at.elapsed().as_millis() as u64),
        footprint_duration_ms: Some(duration_ms),
        primary_footprint_status: primary.status,
        primary_footprint_error: primary.error,
        primary_footprint_duration_ms: Some(duration_ms),
        diagnostic_footprint_status: if helpers.available() && helpers.values.is_empty() {
            "not_applicable".into()
        } else {
            helpers.status
        },
        diagnostic_footprint_error: helpers.error,
        diagnostic_footprint_duration_ms: Some(duration_ms),
    }
}

pub(crate) fn get_memory_snapshot() -> Result<MemorySnapshot, String> {
    // Serialize collection so toolbar/About/bridge requests cannot create a subprocess storm.
    let _guard = COLLECTION
        .lock()
        .map_err(|_| "memory collection lock unavailable")?;
    let started = Instant::now();
    let app_pid = std::process::id();
    let app_before = footprint::usage(app_pid);
    let app_identity = app_before
        .as_ref()
        .ok()
        .map(|v| format!("{app_pid}:{}", v.start));
    let rows = read_process_rows()?;
    let result = (|| {
        let cohort = footprint::discover(app_pid)?;
        let observed_at = Instant::now();
        let observed_at_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let before = footprint::measure(&cohort);
        let after_cohort = footprint::discover(app_pid)?;
        let after = footprint::measure(&after_cohort);
        if app_before.as_ref().ok().map(|v| v.start)
            != after
                .get(&app_pid)
                .and_then(|v| v.as_ref().ok())
                .map(|v| v.start)
        {
            return Err("app identity changed during collection".into());
        }
        let primary_scope = |items: &[Process]| {
            items
                .iter()
                .filter(|p| matches!(p.kind, Kind::App | Kind::WebContent))
                .cloned()
                .collect::<Vec<_>>()
        };
        let helper_scope = |items: &[Process]| {
            items
                .iter()
                .filter(|p| matches!(p.kind, Kind::Gpu | Kind::Networking))
                .cloned()
                .collect::<Vec<_>>()
        };
        let primary_processes = primary_scope(&cohort);
        let helper_processes = helper_scope(&cohort);
        let at_observation = |mut sample: Sample| {
            sample.collected_at = observed_at;
            sample.measured_at_ms = observed_at_ms;
            sample
        };
        let primary = cached_sample(
            &primary_processes,
            at_observation(stable_sample(
                &primary_processes,
                &primary_scope(&after_cohort),
                &before,
                &after,
            )),
            &PRIMARY_CACHE,
        );
        let helpers = cached_sample(
            &helper_processes,
            at_observation(stable_sample(
                &helper_processes,
                &helper_scope(&after_cohort),
                &before,
                &after,
            )),
            &HELPER_CACHE,
        );
        Ok((cohort, primary, helpers))
    })();
    let (cohort, primary, helpers) = result.unwrap_or_else(|error: String| {
        (vec![], Sample::failed(error.clone()), Sample::failed(error))
    });
    Ok(build_memory_snapshot(
        &rows,
        app_pid,
        app_identity,
        &cohort,
        primary,
        helpers,
        started.elapsed().as_millis() as u64,
    ))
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

#[cfg(test)]
mod tests {
    use super::*;
    fn process(pid: u32, kind: Kind) -> Process {
        Process {
            pid,
            kind,
            service: format!("service-{pid}"),
        }
    }
    fn measurements() -> Measurements {
        [
            (
                10,
                Ok(Usage {
                    start: 1,
                    footprint_kb: 100,
                }),
            ),
            (
                20,
                Ok(Usage {
                    start: 2,
                    footprint_kb: 200,
                }),
            ),
        ]
        .into()
    }
    #[test]
    fn complete_primary_rejects_missing_duplicate_changed_or_reused_processes() {
        let cohort = vec![process(10, Kind::App), process(20, Kind::WebContent)];
        let before = measurements();
        assert!(stable_sample(&cohort, &cohort, &before, &before).available());
        let mut after = measurements();
        after.remove(&20);
        assert!(!stable_sample(&cohort, &cohort, &before, &after).available());
        after.insert(
            20,
            Ok(Usage {
                start: 99,
                footprint_kb: 300,
            }),
        );
        assert!(!stable_sample(&cohort, &cohort, &before, &after).available());
        assert!(!stable_sample(&cohort, &cohort[..1], &before, &before).available());
        let duplicate = vec![cohort[0].clone(), cohort[0].clone()];
        assert!(!stable_sample(&duplicate, &duplicate, &before, &before).available());
    }
    #[test]
    fn cache_keeps_measurement_provenance_and_invalidates_birth_or_service_changes() {
        let cache = OnceLock::new();
        let cohort = vec![process(10, Kind::App), process(20, Kind::WebContent)];
        let before = measurements();
        let first = cached_sample(
            &cohort,
            stable_sample(&cohort, &cohort, &before, &before),
            &cache,
        );
        let repeat = cached_sample(
            &cohort,
            stable_sample(&cohort, &cohort, &before, &before),
            &cache,
        );
        assert_eq!(first.collected_at, repeat.collected_at);
        let mut changed = measurements();
        changed.get_mut(&20).unwrap().as_mut().unwrap().start = 7;
        let fresh = cached_sample(
            &cohort,
            stable_sample(&cohort, &cohort, &changed, &changed),
            &cache,
        );
        assert_eq!(fresh.values[&20].start, 7);
        let failed = cached_sample(&cohort, Sample::failed("permission denied".into()), &cache);
        assert!(!failed.available());
        assert!(cached_sample(
            &cohort,
            stable_sample(&cohort, &cohort, &before, &before),
            &cache
        )
        .available());
    }
    #[cfg(unix)]
    #[test]
    fn cleanup_signals_only_expected_app_owned_pi_children() {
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
        let mut child = Command::new(&fake_pi)
            .args(["--mode", "rpc"])
            .spawn()
            .unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let result = cleanup_stale_pi_rpc_children(vec![child.id()]).unwrap();
        assert_eq!(result.inspected_pids, vec![child.id()]);
        assert_eq!(result.candidate_pids, vec![child.id()]);
        assert_eq!(result.signaled_pids, vec![child.id()]);
        assert!(result.remaining_pids.is_empty());
        let _ = child.wait();
    }
    #[test]
    fn helper_failure_preserves_primary_and_nested_snapshot_has_no_resident_fields() {
        let cohort = vec![
            process(10, Kind::App),
            process(20, Kind::WebContent),
            process(30, Kind::Gpu),
        ];
        let values = measurements();
        let primary = stable_sample(&cohort[..2], &cohort[..2], &values, &values);
        let rows = parse_ps_rows("10 1 01:00 S /Applications/Pivan\n20 1 00:30 S com.apple.WebKit.WebContent\n40 10 00:10 S node /bundle/pi-coding-agent/dist/bundle/cli.js\n41 10 00:01 Z (pi)\n42 10 00:01 S ps -p 40\n");
        let snapshot = build_memory_snapshot(
            &rows,
            10,
            Some("10:1".into()),
            &cohort,
            primary,
            Sample::failed("helper unavailable".into()),
            2,
        );
        assert_eq!(snapshot.primary_footprint_status, "available");
        assert_eq!(snapshot.footprint_total_kb, Some(300));
        assert_eq!(snapshot.web_kit_gpu_footprint.total_kb, None);
        assert_eq!(snapshot.direct_pi_children.count, 1);
        assert_eq!(snapshot.defunct_direct_pi_children, 1);
        assert_eq!(snapshot.other_direct_children.count, 1);
        let json = serde_json::to_string(&snapshot).unwrap().to_lowercase();
        assert!(!json.contains("rss"));
        assert!(!json.contains("resident"));
        assert!(!json.contains("/bundle/"));
    }
}
