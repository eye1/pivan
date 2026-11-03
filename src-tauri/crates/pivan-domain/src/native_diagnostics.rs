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
mod tests {
    use super::*;

    fn row(pid: u32, ppid: u32, command: &str) -> Row {
        Row {
            pid,
            ppid,
            elapsed_seconds: None,
            stat: "S".into(),
            command: command.into(),
        }
    }

    #[test]
    fn pi_membership_is_current_app_tree_only_with_dedup_and_bounded_work() {
        let rows = vec![
            row(10, 1, "Pivan"),
            row(11, 1, "Other Pivan"),
            row(
                20,
                10,
                "node /Applications/Pivan.app/@earendil-works/pi-coding-agent/cli.js --mode rpc",
            ),
            row(21, 20, "bash"),
            row(22, 21, "rg defunct"),
            row(23, 22, "pi"),
            row(24, 10, "pi"),
            row(25, 24, "python"),
            row(30, 11, "pi"),
            row(31, 30, "tool"),
            row(40, 10, "sleep 1"),
            row(41, 40, "pi"),
            row(50, 1, "pi"),
            row(51, 1, "detached tool"),
            Row {
                stat: "Z".into(),
                ..row(60, 10, "pi")
            },
            Row {
                stat: "Z".into(),
                ..row(61, 20, "zombie tool")
            },
        ];
        assert_eq!(
            pi_tree(&rows, 10).unwrap(),
            [(20, 10), (21, 20), (22, 21), (23, 22), (24, 10), (25, 24)]
        );
        assert_eq!(pi_tree(&[row(10, 1, "Pivan")], 10).unwrap(), []);
        let mut duplicate = rows.clone();
        duplicate.push(rows[2].clone());
        assert!(pi_tree(&duplicate, 10).is_err());
        assert!(pi_tree(&[row(10, 10, "Pivan")], 10).is_err());
        assert!(pi_tree(&[row(20, 10, "pi")], 10).is_err());
        // Disconnected cycles cannot acquire app ancestry or stall traversal.
        let mut cycle = rows.clone();
        cycle.extend([row(70, 71, "pi"), row(71, 70, "tool")]);
        assert_eq!(pi_tree(&cycle, 10).unwrap().len(), 6);
        let over_budget = std::iter::once(row(10, 1, "Pivan"))
            .chain((100..100 + PI_TREE_MAX_PROCESSES as u32 + 1).map(|pid| row(pid, 10, "pi")))
            .collect::<Vec<_>>();
        assert!(pi_tree(&over_budget, 10).is_err());
        assert!(pi_tree(&vec![row(10, 1, "Pivan"); PI_TREE_MAX_ROWS + 1], 10).is_err());
    }

    #[test]
    fn pi_identity_requires_executable_or_node_script_not_arbitrary_arguments() {
        for command in [
            "echo pi",
            "bash -c pi",
            "python /path/pi",
            "node helper.js /@earendil-works/pi-coding-agent/cli.js",
            "node /path/helper.js /@earendil-works/pi-coding-agent/cli.js",
            "node /path/helper /pi",
            "node /path/helper /@earendil-works/pi-coding-agent/cli.js",
            "node --eval /@earendil-works/pi-coding-agent/cli.js",
            "ps -p pi",
        ] {
            assert!(!looks_like_pi_command(&row(20, 10, command)), "{command}");
        }
        assert!(looks_like_pi_command(&row(20,10,"/opt/bin/node /Library/Application Support/pivan/@earendil-works/pi-coding-agent/dist/cli.js --mode rpc")));
        assert!(looks_like_pi_command(&row(
            20,
            10,
            "node /opt/bin/pi --mode rpc"
        )));
    }

    #[test]
    fn pi_sum_rejects_exit_reuse_denial_reparent_and_overflow_without_partial_totals() {
        let members = [(20, 10), (21, 20)];
        let before: Measurements = [
            (
                10,
                Ok(Usage {
                    start: 1,
                    footprint_kb: 999,
                }),
            ),
            (
                20,
                Ok(Usage {
                    start: 2,
                    footprint_kb: 100,
                }),
            ),
            (
                21,
                Ok(Usage {
                    start: 3,
                    footprint_kb: 200,
                }),
            ),
        ]
        .into();
        assert_eq!(
            stable_pi_total(10, &members, &members, &before, &before).unwrap(),
            300
        );
        assert_eq!(stable_pi_total(10, &[], &[], &before, &before).unwrap(), 0);
        for pid in [10, 20, 21] {
            let mut after = before.clone();
            after.remove(&pid);
            assert!(stable_pi_total(10, &members, &members, &before, &after).is_err());
            after.insert(pid, Err("permission denied".into()));
            assert!(stable_pi_total(10, &members, &members, &before, &after).is_err());
            after.insert(
                pid,
                Ok(Usage {
                    start: 999,
                    footprint_kb: 1,
                }),
            );
            assert!(stable_pi_total(10, &members, &members, &before, &after).is_err());
        }
        assert!(stable_pi_total(10, &members, &[(20, 10), (21, 10)], &before, &before).is_err());
        let mut overflow = before.clone();
        overflow
            .get_mut(&20)
            .unwrap()
            .as_mut()
            .unwrap()
            .footprint_kb = u64::MAX;
        assert!(stable_pi_total(10, &members, &members, &overflow, &overflow).is_err());
    }

    #[test]
    fn classification_identifies_pi_and_defunct_rows() {
        let rows = [
            (
                1,
                10,
                "S",
                "node /bundle/pi-coding-agent/dist/bundle/cli.js",
            ),
            (2, 99, "S", "pi"),
            (3, 10, "Z", "pi"),
            (4, 10, "S", "sleep 30"),
            (5, 10, "S", "(pi) defunct"),
            (6, 10, "S", "'/path/pi' --mode rpc"),
            (7, 10, "S", "node /@earendil-works/pi-coding-agent/cli.js"),
        ]
        .map(|(pid, ppid, stat, command)| Row {
            pid,
            ppid,
            stat: stat.into(),
            command: command.into(),
            elapsed_seconds: None,
        });
        assert_eq!(
            rows.iter()
                .filter(|row| looks_like_pi_command(row) && !looks_defunct(row))
                .map(|row| row.pid)
                .collect::<Vec<_>>(),
            [1, 2, 6, 7]
        );
    }

    #[test]
    fn stable_measurements_preserve_first_values_and_reject_unavailable_or_reused_identity() {
        let cohort = [Process {
            pid: 10,
            kind: Kind::App,
            service: "pid/10".into(),
        }];
        let before = [(
            10,
            Ok(Usage {
                start: 1,
                footprint_kb: 100,
            }),
        )]
        .into();
        let mut after = [(
            10,
            Ok(Usage {
                start: 1,
                footprint_kb: 200,
            }),
        )]
        .into();
        assert_eq!(
            stable_values(&cohort, &cohort, &before, &after).unwrap()[&10].footprint_kb,
            100
        );
        after.insert(10, Err("probe denied".into()));
        assert_eq!(
            stable_values(&cohort, &cohort, &before, &after).unwrap_err(),
            "incomplete footprint or changed identity for PID 10"
        );
        after.insert(
            10,
            Ok(Usage {
                start: 2,
                footprint_kb: 200,
            }),
        );
        assert!(stable_values(&cohort, &cohort, &before, &after).is_err());
        assert!(stable_values(&cohort, &[], &before, &before).is_err());
        let duplicate = [cohort[0].clone(), cohort[0].clone()];
        assert_eq!(
            stable_values(&duplicate, &duplicate, &before, &before).unwrap_err(),
            "duplicate process measurement"
        );
    }
}
