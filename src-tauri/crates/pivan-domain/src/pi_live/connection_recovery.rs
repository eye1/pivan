//! Finite admission for wake/network-triggered continuation, never quiet-run replay.

pub const GRACE_MS: u64 = 120_000;
pub const MAX_READS: u8 = 3;

#[derive(Default, Debug)]
pub struct Recovery {
    generation: u64,
    authorized: bool,
    active: bool,
    failed: bool,
    settled: bool,
    excluded: bool,
    deadline: Option<u64>,
    reads: u8,
    consumed: bool,
}

impl Recovery {
    /// Explicit new input owns a fresh budget; automatic continuation never calls this.
    pub fn input(&mut self) {
        let generation = self.generation.wrapping_add(1);
        *self = Self {
            generation,
            authorized: true,
            active: true,
            ..Self::default()
        };
    }

    pub fn invalidate(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.authorized = false;
        self.failed = false;
        self.deadline = None;
    }

    pub fn progress(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.failed = false;
        self.settled = false;
        self.active = true;
    }

    pub fn failure(&mut self, transient: bool) {
        self.generation = self.generation.wrapping_add(1);
        self.failed = transient;
    }

    pub fn settle(&mut self, aborted: bool) {
        self.generation = self.generation.wrapping_add(1);
        self.active = false;
        self.settled = true;
        if aborted || !self.failed {
            self.invalidate();
        }
    }

    pub fn exclude(&mut self) {
        self.excluded = true;
        self.invalidate();
    }

    /// A hint is not evidence of failure. Duplicate hints never extend this run's window.
    pub fn hint(&mut self, now: u64) -> bool {
        if self.authorized
            && (self.active || self.failed)
            && !self.consumed
            && self.deadline.is_none()
        {
            self.deadline = Some(now.saturating_add(GRACE_MS));
            return true;
        }
        false
    }

    pub fn eligible(&self, now: u64) -> bool {
        self.authorized
            && self.failed
            && self.settled
            && !self.active
            && !self.excluded
            && !self.consumed
            && self.reads < MAX_READS
            && self.deadline.is_some_and(|deadline| now <= deadline)
    }

    pub fn reserve_read(&mut self, now: u64) -> Option<u64> {
        if !self.eligible(now) {
            return None;
        }
        self.reads += 1;
        Some(self.generation)
    }

    /// Called under the live owner's effect lock after a fresh complete inactive read.
    pub fn consume(&mut self, generation: u64, now: u64) -> bool {
        // The final reserved read remains admissible, but no fourth read is possible.
        if self.generation != generation
            || !self.authorized
            || !self.failed
            || !self.settled
            || self.active
            || self.excluded
            || self.consumed
            || !self.deadline.is_some_and(|deadline| now <= deadline)
        {
            return false;
        }
        self.consumed = true; // Before pipe IO: even uncertain acceptance cannot be resent.
        self.failed = false;
        self.settled = false;
        true
    }

    pub fn is_current(&self, generation: u64) -> bool {
        self.generation == generation && self.authorized
    }

    pub fn exhausted(&self, now: u64) -> bool {
        self.authorized
            && self.failed
            && self.settled
            && (self.consumed
                || self.reads >= MAX_READS
                || self.deadline.is_some_and(|deadline| now > deadline))
    }
}

/// Only use on an authoritative assistant error, never stderr/tool/command diagnostics.
pub fn transient_connection_error(error: &str) -> bool {
    let error = error
        .chars()
        .take(8192)
        .collect::<String>()
        .to_ascii_lowercase();
    if [
        "unauthorized",
        "authentication",
        "api key",
        "quota",
        "billing",
        "rate limit",
        "permission",
        "denied",
        "invalid",
        "configuration",
        "context length",
        "overloaded",
        "usage limit",
        "expired",
        "payment",
        "credit",
        "http 4",
        "status 4",
    ]
    .iter()
    .any(|term| error.contains(term))
    {
        return false;
    }
    [
        "econnreset",
        "econnrefused",
        "enetunreach",
        "ehostunreach",
        "etimedout",
        "connection reset",
        "connection terminated",
        "network connection",
        "fetch failed",
        "socket hang up",
        "sse response headers timed out",
    ]
    .iter()
    .any(|term| error.contains(term))
}

#[cfg(test)]
mod tests;
