//! Observed process facts and diagnostic classification, never signal authority.
use serde::Serialize;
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PiMemoryUnavailable {
    ProcessLimit,
    ProcessTable,
    AppIdentity,
    Overflow,
}

/// Current-app direct Pi roots plus their live attached descendants, sorted/deduplicated.
/// Parent edges are retained for comparison across cuts; no detached-process recovery.
pub fn pi_tree(rows: &[Row], app_pid: u32) -> Result<Vec<(u32, u32)>, PiMemoryUnavailable> {
    if rows.len() > PI_TREE_MAX_ROWS {
        return Err(PiMemoryUnavailable::ProcessLimit);
    }
    let mut by_pid = BTreeMap::new();
    let mut children: BTreeMap<u32, Vec<&Row>> = BTreeMap::new();
    for row in rows {
        if row.pid == 0 || row.pid == row.ppid || by_pid.insert(row.pid, row).is_some() {
            return Err(PiMemoryUnavailable::ProcessTable);
        }
        children.entry(row.ppid).or_default().push(row);
    }
    if !by_pid.contains_key(&app_pid) {
        return Err(PiMemoryUnavailable::AppIdentity);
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
            return Err(PiMemoryUnavailable::ProcessTable);
        }
        members.insert(row.pid, row.ppid);
        if members.len() > PI_TREE_MAX_PROCESSES {
            return Err(PiMemoryUnavailable::ProcessLimit);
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

/// Edge comparison of two validated, bounded `pi_tree` cuts.
pub struct PiTreeComparison {
    stable_pids: Vec<u32>,
    skipped_edges: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub struct PiFootprint {
    pub total_kb: u64,
    pub process_count: usize,
    pub skipped_count: usize,
}

impl PiTreeComparison {
    pub fn between(before: &[(u32, u32)], after: &[(u32, u32)]) -> Self {
        let before: BTreeSet<_> = before.iter().copied().collect();
        let after: BTreeSet<_> = after.iter().copied().collect();
        let stable_pids: Vec<_> = before.intersection(&after).map(|&(pid, _)| pid).collect();
        Self {
            skipped_edges: before.len() + after.len() - 2 * stable_pids.len(),
            stable_pids,
        }
    }

    pub fn stable_pids(&self) -> impl Iterator<Item = u32> + '_ {
        self.stable_pids.iter().copied()
    }

    /// The app's birth gates the sum but its footprint is never included.
    pub fn footprint(
        &self,
        app_pid: u32,
        before: &Measurements,
        after: &Measurements,
    ) -> Result<PiFootprint, PiMemoryUnavailable> {
        let verified_first = |pid| match (before.get(&pid), after.get(&pid)) {
            (Some(Ok(first)), Some(Ok(last))) if first.start != 0 && first.start == last.start => {
                Some(first)
            }
            _ => None,
        };
        if verified_first(app_pid).is_none() {
            return Err(PiMemoryUnavailable::AppIdentity);
        }
        let mut result = PiFootprint {
            total_kb: 0,
            process_count: 0,
            skipped_count: self.skipped_edges,
        };
        for pid in self.stable_pids() {
            if let Some(first) = verified_first(pid) {
                result.total_kb = result
                    .total_kb
                    .checked_add(first.footprint_kb)
                    .ok_or(PiMemoryUnavailable::Overflow)?;
                result.process_count += 1;
            } else {
                result.skipped_count += 1;
            }
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests;
