use pivan_domain::native_diagnostics::{
    looks_defunct, looks_like_pi_command, pi_tree, stable_pi_total, stable_values, Measurements,
    Row,
};
use serde::Serialize;
use std::collections::BTreeMap;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[path = "memory_footprint.rs"]
mod footprint;
use pivan_domain::native_diagnostics::{Kind, Process, Usage};

/// Fresh native birth identity only; no process discovery or cached footprint.
pub(crate) fn current_app_identity() -> Result<String, String> {
    let pid = std::process::id();
    let usage = footprint::usage(pid)?;
    Ok(format!("{pid}:{}", usage.start))
}

const FOOTPRINT_CACHE_TTL: Duration = Duration::from_secs(30);
const FOOTPRINT_FAILURE_CACHE_TTL: Duration = Duration::from_secs(5);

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
struct PiMemory {
    scope: &'static str,
    status: &'static str,
    total_kb: Option<u64>,
    process_count: usize,
    measured_at_ms: Option<u64>,
    app_identity: Option<String>,
    duration_ms: u64,
}

impl PiMemory {
    fn unavailable() -> Self {
        Self {
            scope: "pi-and-tools",
            status: "unavailable",
            total_kb: None,
            process_count: 0,
            measured_at_ms: None,
            app_identity: None,
            duration_ms: 0,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemorySnapshot {
    pi_memory: PiMemory,
    history: Option<crate::memory_history::History>,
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

fn stable_sample(
    processes: &[Process],
    after_processes: &[Process],
    before: &Measurements,
    after: &Measurements,
) -> Sample {
    let values = match stable_values(processes, after_processes, before, after) {
        Ok(values) => values,
        Err(error) => return Sample::failed(error),
    };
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
fn read_process_rows() -> Result<Vec<Row>, String> {
    let raw = footprint::run_bounded(
        Command::new("ps").args(["-axo", "pid=,ppid=,etime=,stat=,command="]),
        footprint::TIMEOUT,
    )?;
    checked_ps_rows(&raw)
}

fn checked_ps_rows(raw: &str) -> Result<Vec<Row>, String> {
    let rows = parse_ps_rows(raw);
    if rows.len() != raw.lines().filter(|line| !line.trim().is_empty()).count()
        || rows
            .iter()
            .any(|row| row.command.is_empty() || row.elapsed_seconds.is_none())
    {
        return Err("incomplete process table".into());
    }
    Ok(rows)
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
        pi_memory: PiMemory::unavailable(),
        history: None,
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

/// One extra bounded table cut and at most 2 * 128 + 1 direct rusage calls.
/// No cache: each completed request owns a fresh secondary observation, even when
/// primary attribution fails or its sample ID replays the independent primary cache.
fn collect_pi_memory(
    rows: &[Row],
    app_pid: u32,
    app_before: &Result<Usage, String>,
    mut usage: impl FnMut(u32) -> Result<Usage, String>,
    read_after: impl FnOnce() -> Result<Vec<Row>, String>,
) -> PiMemory {
    let started = Instant::now();
    let result = (|| {
        let app = app_before.as_ref().map_err(|_| "app birth unavailable")?;
        let members = pi_tree(rows, app_pid)?;
        let before: Measurements = std::iter::once((app_pid, Ok(app.clone())))
            .chain(members.iter().map(|(pid, _)| (*pid, usage(*pid))))
            .collect();
        let after_rows = read_after()?;
        let after_members = pi_tree(&after_rows, app_pid)?;
        // Reject changed membership before probing, so churn cannot enlarge the budget.
        if members != after_members {
            return Err("Pi ancestry changed during collection".into());
        }
        let after = std::iter::once(app_pid)
            .chain(members.iter().map(|(pid, _)| *pid))
            .map(|pid| (pid, usage(pid)))
            .collect();
        let total = stable_pi_total(app_pid, &members, &after_members, &before, &after)?;
        Ok(PiMemory {
            scope: "pi-and-tools",
            status: "available",
            total_kb: Some(total),
            process_count: members.len(),
            measured_at_ms: Some(
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64,
            ),
            app_identity: Some(format!("{app_pid}:{}", app.start)),
            duration_ms: 0,
        })
    })();
    let mut observation = result.unwrap_or_else(|_: String| PiMemory::unavailable());
    observation.duration_ms = started.elapsed().as_millis() as u64;
    observation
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
    let pi_memory = collect_pi_memory(&rows, app_pid, &app_before, footprint::usage, || {
        let raw = footprint::run_bounded(
            Command::new("ps").args(["-axo", "pid=,ppid=,etime=,stat=,command="]),
            Duration::from_secs(2),
        )?;
        checked_ps_rows(&raw)
    });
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
    let mut snapshot = build_memory_snapshot(
        &rows,
        app_pid,
        app_identity,
        &cohort,
        primary,
        helpers,
        started.elapsed().as_millis() as u64,
    );
    snapshot.pi_memory = pi_memory;
    snapshot.history =
        crate::memory_history::observe(snapshot.app_identity.as_deref(), history_point(&snapshot));
    Ok(snapshot)
}

fn history_point(snapshot: &MemorySnapshot) -> Option<crate::memory_history::Point> {
    // Accept only the same complete verified primary cohort used by the display.
    (snapshot.attribution_status == "verified"
        && snapshot.primary_footprint_status == "available"
        && snapshot.web_content_footprint.count == snapshot.web_content_count)
        .then(|| {
            Some(crate::memory_history::Point {
                sample_id: snapshot.sample_id.clone()?,
                value_kb: snapshot
                    .app_footprint_kb?
                    .checked_add(snapshot.web_content_footprint.total_kb?)?,
                backend_kb: snapshot.app_footprint_kb?,
                frontend_kb: snapshot.web_content_footprint.total_kb?,
                collected_at_ms: snapshot.measured_at_ms?,
            })
        })
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    fn live_pi_tree_uses_native_footprint_without_provider_or_per_pid_commands() {
        use std::os::unix::process::CommandExt;
        struct OwnedTree(std::process::Child);
        impl Drop for OwnedTree {
            fn drop(&mut self) {
                // The test created this fresh process group; never signal by name.
                unsafe {
                    libc::kill(-(self.0.id() as i32), libc::SIGTERM);
                }
                let _ = self.0.wait();
            }
        }
        let temp = tempfile::tempdir().unwrap();
        let dir = temp
            .path()
            .join("Application Support/@earendil-works/pi-coding-agent");
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("cli.js");
        let ready = temp.path().join("ready");
        std::fs::write(&script, "const cp = require('child_process'); const fs = require('fs'); const tool = cp.spawn('/bin/sleep', ['30']); tool.on('spawn', () => fs.writeFileSync(process.argv[3], String(tool.pid)));").unwrap();
        let child = Command::new("node")
            .arg(&script)
            .arg("--fixture")
            .arg(&ready)
            .process_group(0)
            .spawn()
            .unwrap();
        let child = OwnedTree(child);
        let deadline = Instant::now() + Duration::from_secs(3);
        while !ready.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(ready.exists(), "owned fixture failed to start");
        let tool_pid: u32 = std::fs::read_to_string(&ready).unwrap().parse().unwrap();
        let app_pid = std::process::id();
        let app = footprint::usage(app_pid);
        let table_started = Instant::now();
        let rows = read_process_rows().unwrap();
        let table_ms = table_started.elapsed().as_millis();
        let members = pi_tree(&rows, app_pid).unwrap();
        assert!(
            members.contains(&(child.0.id(), app_pid)),
            "root with spaced path must be recognized"
        );
        assert!(members.contains(&(tool_pid, child.0.id())));
        let mut calls = 0;
        let mut table_reads = 0;
        let pi = collect_pi_memory(
            &rows,
            app_pid,
            &app,
            |pid| {
                calls += 1;
                footprint::usage(pid)
            },
            || {
                table_reads += 1;
                read_process_rows()
            },
        );
        assert_eq!(pi.status, "available");
        assert!(pi.total_kb.unwrap() > 0);
        assert_eq!(calls, 2 * members.len() + 1);
        assert_eq!(table_reads, 1);
        println!("Pi native smoke: rows={} members={} extra_rusage_calls={} extra_table_reads={} original_table_ms={} secondary_duration_ms={} total_kb={}", rows.len(), members.len(), calls, table_reads, table_ms, pi.duration_ms, pi.total_kb.unwrap());
    }

    #[test]
    fn pi_collection_is_complete_bounded_fresh_and_independent_of_primary() {
        let app = Ok(Usage {
            start: 1,
            footprint_kb: 999,
        });
        let rows = parse_ps_rows("10 1 01:00 S Pivan\n20 10 00:30 S pi\n21 20 00:10 S tool\n");
        let mut calls = Vec::new();
        let pi = collect_pi_memory(
            &rows,
            10,
            &app,
            |pid| {
                calls.push(pid);
                Ok(Usage {
                    start: pid as u64,
                    footprint_kb: 100,
                })
            },
            || Ok(rows.clone()),
        );
        // App birth must match the initial proof, not its footprint value.
        assert_eq!(pi.status, "unavailable");
        assert_eq!(pi.total_kb, None);
        let pi = collect_pi_memory(
            &rows,
            10,
            &app,
            |pid| {
                Ok(Usage {
                    start: if pid == 10 { 1 } else { pid as u64 },
                    footprint_kb: 100,
                })
            },
            || Ok(rows.clone()),
        );
        assert_eq!(pi.status, "available");
        assert_eq!(pi.total_kb, Some(200));
        assert_eq!(pi.process_count, 2);
        assert_eq!(pi.app_identity.as_deref(), Some("10:1"));
        assert_eq!(calls, [20, 21, 10, 20, 21]);
        let failed = collect_pi_memory(
            &rows,
            10,
            &app,
            |_| Err("denied".into()),
            || Ok(rows.clone()),
        );
        assert_eq!(failed.total_kb, None);
        assert_eq!(failed.measured_at_ms, None);
        let empty = &rows[..1];
        let zero = collect_pi_memory(
            empty,
            10,
            &app,
            |_| {
                Ok(Usage {
                    start: 1,
                    footprint_kb: 999,
                })
            },
            || Ok(empty.to_vec()),
        );
        assert_eq!(zero.status, "available");
        assert_eq!(zero.total_kb, Some(0));
        let over = (100..229).map(|pid| Row {
            pid,
            ppid: 10,
            elapsed_seconds: None,
            stat: "S".into(),
            command: "pi".into(),
        });
        let over = std::iter::once(rows[0].clone())
            .chain(over)
            .collect::<Vec<_>>();
        let capped = collect_pi_memory(
            &over,
            10,
            &app,
            |_| panic!("budget must reject before any probe"),
            || panic!("budget must reject before second table"),
        );
        assert_eq!(capped.status, "unavailable");
        let mut calls = 0;
        let max = &over[..129];
        let at_cap = collect_pi_memory(
            max,
            10,
            &app,
            |pid| {
                calls += 1;
                Ok(Usage {
                    start: if pid == 10 { 1 } else { pid as u64 },
                    footprint_kb: 1,
                })
            },
            || Ok(max.to_vec()),
        );
        assert_eq!(at_cap.status, "available");
        assert_eq!(calls, 257);
        let churn = collect_pi_memory(
            &rows,
            10,
            &app,
            |pid| {
                Ok(Usage {
                    start: pid as u64,
                    footprint_kb: 1,
                })
            },
            || Ok(empty.to_vec()),
        );
        assert_eq!(churn.total_kb, None);
        let timeout = collect_pi_memory(
            &rows,
            10,
            &app,
            |pid| {
                Ok(Usage {
                    start: pid as u64,
                    footprint_kb: 1,
                })
            },
            || Err("timed out".into()),
        );
        assert_eq!(timeout.total_kb, None);
        assert!(checked_ps_rows("10 1 00:10 S Pivan\nbroken row").is_err());
        assert!(checked_ps_rows("10 1 00:10 S").is_err());
        // Additive observation does not affect native history, including failed secondary.
        let mut snapshot = build_memory_snapshot(
            &[],
            10,
            Some("10:1".into()),
            &[],
            Sample::failed("primary unavailable".into()),
            Sample::failed("helper".into()),
            0,
        );
        snapshot.pi_memory = pi;
        assert_eq!(snapshot.pi_memory.status, "available");
        assert!(history_point(&snapshot).is_none());
    }

    #[test]
    fn history_only_accepts_complete_verified_primary_not_helper_failures() {
        let mut snapshot = build_memory_snapshot(
            &[],
            10,
            Some("10:1".into()),
            &[process(10, Kind::App), process(20, Kind::WebContent)],
            Sample {
                status: "available".into(),
                error: None,
                values: BTreeMap::from([
                    (
                        10,
                        Usage {
                            start: 1,
                            footprint_kb: 100,
                        },
                    ),
                    (
                        20,
                        Usage {
                            start: 2,
                            footprint_kb: 200,
                        },
                    ),
                ]),
                collected_at: Instant::now(),
                measured_at_ms: 10_000,
            },
            Sample::failed("optional helper".into()),
            0,
        );
        let point = history_point(&snapshot).unwrap();
        assert_eq!(
            (point.value_kb, point.backend_kb, point.frontend_kb),
            (300, 100, 200)
        );
        assert_eq!(point.collected_at_ms, 10_000);
        snapshot.pi_memory = PiMemory {
            scope: "pi-and-tools",
            status: "available",
            total_kb: Some(999_999),
            process_count: 2,
            measured_at_ms: Some(20_000),
            app_identity: Some("10:1".into()),
            duration_ms: 1,
        };
        assert_eq!(snapshot.footprint_total_kb, Some(300));
        assert_eq!(history_point(&snapshot).unwrap().value_kb, 300);
        snapshot.pi_memory = PiMemory::unavailable();
        assert_eq!(history_point(&snapshot).unwrap().value_kb, 300);
        snapshot.web_content_footprint.count = 0;
        assert!(history_point(&snapshot).is_none());
        snapshot.web_content_footprint.count = 1;
        snapshot.attribution_status = "unavailable".into();
        assert!(history_point(&snapshot).is_none());
    }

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
