const MINUTE: u64 = 60_000;
const COOLDOWN: u64 = 5 * MINUTE;

#[derive(Default)]
pub struct Schedule {
    pending: Option<(u64, String)>,
    periodic: Option<u64>,
    last_cleanup: Option<u64>,
    last_attempt: Option<u64>,
}
impl Schedule {
    pub fn start(now: u64) -> Self {
        Self {
            pending: Some((now + 1000, "startup".into())),
            periodic: Some(now + MINUTE),
            ..Self::default()
        }
    }
    pub fn hint(&mut self, now: u64, reason: String) {
        let deadline = self
            .last_cleanup
            .map_or(now, |last| (last + COOLDOWN).max(now));
        self.pending = Some((deadline, reason));
    }
    pub fn due(&mut self, now: u64, running: bool) -> Option<String> {
        let periodic = self.periodic.is_some_and(|deadline| now >= deadline);
        if periodic {
            self.periodic = Some(now + MINUTE);
        }
        if running {
            return None;
        }
        let pending_due = self
            .pending
            .as_ref()
            .is_some_and(|(deadline, _)| now >= *deadline);
        let reason = if self
            .pending
            .as_ref()
            .is_some_and(|(deadline, _)| now >= *deadline)
        {
            self.pending.take().map(|(_, reason)| reason)
        } else if periodic
            && self
                .last_attempt
                .is_none_or(|last| now.saturating_sub(last) >= MINUTE)
        {
            Some("scheduled-refresh".into())
        } else {
            None
        };
        if reason.is_some() {
            if pending_due {
                self.last_cleanup = Some(now);
            }
            self.mark_attempt(now);
        }
        reason
    }
    pub fn mark_attempt(&mut self, now: u64) {
        self.last_attempt = Some(now);
    }

    pub fn wait_ms(&self, now: u64, running: bool) -> u64 {
        let pending = if running {
            None
        } else {
            self.pending.as_ref().map(|(at, _)| *at)
        };
        pending
            .into_iter()
            .chain(self.periodic)
            .min()
            .unwrap_or(now + MINUTE)
            .saturating_sub(now)
            .max(1)
    }
}

#[cfg(test)]
mod tests;
