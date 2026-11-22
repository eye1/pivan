//! Observed process facts and diagnostic classification, never signal authority.
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub struct Row {
    pub pid: u32,
    pub ppid: u32,
    pub elapsed_seconds: Option<u64>,
    pub stat: String,
    pub command: String,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Process {
    pub pid: u32,
    pub kind: Kind,
    pub service: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    App,
    WebContent,
    Gpu,
    Networking,
}

#[derive(Clone, Debug)]
pub struct Usage {
    pub start: u64,
    pub footprint_kb: u64,
}

pub type Measurements = BTreeMap<u32, Result<Usage, String>>;

/// Keep the first measurements only when both observations prove the same cohort.
/// This validates display provenance; it grants no process termination capability.
pub fn stable_values(
    processes: &[Process],
    after_processes: &[Process],
    before: &Measurements,
    after: &Measurements,
) -> Result<BTreeMap<u32, Usage>, String> {
    if processes != after_processes {
        return Err("process cohort changed during collection".into());
    }
    let mut values = BTreeMap::new();
    for process in processes {
        match (before.get(&process.pid), after.get(&process.pid)) {
            (Some(Ok(first)), Some(Ok(last))) if first.start == last.start => {
                if values.insert(process.pid, first.clone()).is_some() {
                    return Err("duplicate process measurement".into());
                }
            }
            _ => {
                return Err(format!(
                    "incomplete footprint or changed identity for PID {}",
                    process.pid
                ))
            }
        }
    }
    Ok(values)
}

pub fn looks_defunct(row: &Row) -> bool {
    row.stat.contains('Z') || row.command.to_lowercase().contains("defunct")
}

pub fn looks_like_pi_command(row: &Row) -> bool {
    let mut tokens = row.command.split_whitespace();
    let executable = tokens
        .next()
        .unwrap_or("")
        .trim_matches(['\'', '"', '(', ')']);
    let basename = executable.rsplit('/').next().unwrap_or(executable);
    if matches!(basename, "pi" | "[pi]") {
        return true;
    }
    // Only the node script position identifies Pi; an arbitrary tool argument does not.
    if basename != "node" {
        return false;
    }
    // ps does not quote paths with spaces. The app launches node + script + flags;
    // stop at the first flag boundary instead of accepting later argument matches.
    let script = row
        .command
        .trim()
        .split_once(char::is_whitespace)
        .map(|(_, rest)| rest.trim().split(" --").next().unwrap_or(""))
        .unwrap_or("")
        .trim_matches(['\'', '"']);
    script.starts_with('/')
        && !script.contains(" /")
        && !script.contains(".js ")
        && !script.contains(".mjs ")
        && (script.ends_with("/pi")
            || script.ends_with("/pi-coding-agent/dist/bundle/cli.js")
            || (script.contains("/@earendil-works/pi-coding-agent/")
                && (script.ends_with("/cli.js") || script.ends_with("/pi.mjs"))))
}

/// Bound both process-table work and direct native probes, independently of primary sampling.
pub const PI_TREE_MAX_ROWS: usize = 8_192;
pub const PI_TREE_MAX_PROCESSES: usize = 128;

/// Current-app direct Pi roots plus their live attached descendants, sorted/deduplicated.
/// Parent edges are retained for comparison across cuts; no detached-process recovery.
pub fn pi_tree(rows: &[Row], app_pid: u32) -> Result<Vec<(u32, u32)>, String> {
    if rows.len() > PI_TREE_MAX_ROWS {
        return Err("Pi process table budget exceeded".into());
    }
    let mut by_pid = BTreeMap::new();
    let mut children: BTreeMap<u32, Vec<&Row>> = BTreeMap::new();
    for row in rows {
        if row.pid == 0 || row.pid == row.ppid || by_pid.insert(row.pid, row).is_some() {
            return Err("malformed Pi process table".into());
        }
        children.entry(row.ppid).or_default().push(row);
    }
    if !by_pid.contains_key(&app_pid) {
        return Err("app missing from Pi process table".into());
    }
    let mut pending = rows
        .iter()
        .filter(|r| r.ppid == app_pid && !r.stat.contains('Z') && looks_like_pi_command(r))
        .collect::<Vec<_>>();
    let mut visited = BTreeSet::new();
    let mut members = BTreeMap::new();
    while let Some(row) = pending.pop() {
        if !visited.insert(row.pid) {
            continue;
        }
        if row.pid == app_pid || row.stat.contains('Z') {
            return Err("invalid Pi ancestry".into());
        }
        members.insert(row.pid, row.ppid);
        if members.len() > PI_TREE_MAX_PROCESSES {
            return Err("Pi process budget exceeded".into());
        }
        if let Some(descendants) = children.get(&row.pid) {
            // Zombies are not live memory members; do not cross their unprovable edges.
            pending.extend(
                descendants
                    .iter()
                    .copied()
                    .filter(|r| !r.stat.contains('Z')),
            );
        }
    }
    Ok(members.into_iter().collect())
}

/// Complete same-tree sum, including the app birth proof but never its footprint.
pub fn stable_pi_total(
    app_pid: u32,
    members: &[(u32, u32)],
    after_members: &[(u32, u32)],
    before: &Measurements,
    after: &Measurements,
) -> Result<u64, String> {
    if members != after_members || members.len() > PI_TREE_MAX_PROCESSES {
        return Err("Pi ancestry changed during collection".into());
    }
    let mut seen = BTreeSet::new();
    let mut total = 0u64;
    for pid in std::iter::once(app_pid).chain(members.iter().map(|(pid, _)| *pid)) {
        if !seen.insert(pid) {
            return Err("duplicate Pi measurement".into());
        }
        match (before.get(&pid), after.get(&pid)) {
            (Some(Ok(first)), Some(Ok(last))) if first.start != 0 && first.start == last.start => {
                if pid != app_pid {
                    total = total
                        .checked_add(first.footprint_kb)
                        .ok_or("Pi footprint overflow")?;
                }
            }
            _ => return Err("incomplete Pi footprint or changed birth identity".into()),
        }
    }
    Ok(total)
}

#[cfg(test)]
mod tests;
