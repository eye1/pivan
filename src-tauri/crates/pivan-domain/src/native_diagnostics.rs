//! Observed process facts and diagnostic classification, never signal authority.
use serde::Serialize;
use std::collections::BTreeMap;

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

pub fn direct_pi_child_rows(rows: &[Row], app_pid: u32) -> Vec<&Row> {
    rows.iter()
        .filter(|row| row.ppid == app_pid && !looks_defunct(row) && looks_like_pi_command(row))
        .collect()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StalePiChildCleanupResult {
    pub inspected_pids: Vec<u32>,
    pub candidate_pids: Vec<u32>,
    pub signaled_pids: Vec<u32>,
    pub remaining_pids: Vec<u32>,
    pub before_count: usize,
    pub signaled_count: usize,
    pub remaining_count: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classification_rejects_foreign_defunct_and_non_pi_rows() {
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
            direct_pi_child_rows(&rows, 10)
                .iter()
                .map(|r| r.pid)
                .collect::<Vec<_>>(),
            [1, 6, 7]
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
