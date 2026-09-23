//! Bounded cleanup uses fresh observations, not memory-cache snapshots.
use pivan_domain::native_diagnostics::{direct_pi_child_rows, Row, StalePiChildCleanupResult};
use std::collections::HashSet;
use std::time::Duration;

/// Native composition supplies the current app PID and concrete ps/signal effects.
/// Rows retain the existing parent/name checks, not a new birth-token guarantee.
pub trait PiChildCleanup {
    fn rows(&mut self) -> Result<Vec<Row>, String>;
    fn signal(&mut self, pid: u32) -> bool;
    fn wait(&mut self, duration: Duration);
}

pub fn cleanup_stale_pi_rpc_children(
    effects: &mut impl PiChildCleanup,
    app_pid: u32,
    expected_pids: Vec<u32>,
) -> Result<StalePiChildCleanupResult, String> {
    let mut inspected_pids: Vec<u32> = expected_pids
        .into_iter()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    inspected_pids.sort_unstable();
    let expected: HashSet<u32> = inspected_pids.iter().copied().collect();
    let rows = effects.rows()?;
    let mut candidate_pids: Vec<u32> = direct_pi_child_rows(&rows, app_pid)
        .into_iter()
        .filter(|row| expected.contains(&row.pid))
        .map(|row| row.pid)
        .collect();
    candidate_pids.sort_unstable();
    candidate_pids.dedup();
    let mut signaled_pids = Vec::new();
    for pid in &candidate_pids {
        if effects.signal(*pid) {
            signaled_pids.push(*pid);
        }
    }
    let mut remaining_pids = candidate_pids.clone();
    for _ in 0..10 {
        effects.wait(Duration::from_millis(50));
        let rows = effects.rows()?;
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
mod tests;
