use super::*;

impl RootSession {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn cycle_at(
        &mut self,
        workspace: &Path,
        generation: u64,
        repositories: Option<&Path>,
        worktrees: Option<&Path>,
        cancelled: &AtomicBool,
        now: i64,
        budget: Option<usize>,
        cache_dir: Option<&Path>,
    ) -> Cycle {
        let mono = self
            .last_mono
            .zip(self.last_wall)
            .map(|(at, previous)| {
                at.checked_add(Duration::from_millis(
                    now.saturating_sub(previous).max(0) as u64
                ))
                .unwrap_or(at)
            })
            .unwrap_or_else(Instant::now);
        self.cycle_with_clock(
            workspace,
            generation,
            repositories,
            worktrees,
            cancelled,
            || now,
            || mono,
            budget,
            cache_dir,
        )
    }
}
