pub const INITIAL_DELAY_MS: u64 = 15_000;
pub const MAX_DELAY_MS: u64 = 300_000;

pub fn next_delay(delay_ms: u64) -> u64 {
    delay_ms
        .saturating_mul(2)
        .clamp(INITIAL_DELAY_MS, MAX_DELAY_MS)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Phase {
    #[default]
    Active,
    Waiting,
    Checking,
    Resuming,
}

#[derive(Default, Debug)]
pub struct Recovery {
    generation: u64,
    authorized: bool,
    failed: bool,
    phase: Phase,
    delay_ms: u64,
    not_before: u64,
    signalled: bool,
}

impl Recovery {
    pub fn input(&mut self) {
        self.invalidate();
        self.authorized = true;
    }

    pub fn invalidate(&mut self) {
        *self = Self {
            generation: self.generation.wrapping_add(1),
            ..Self::default()
        };
    }

    pub fn phase(&self) -> Phase {
        self.phase
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn activity(&mut self) {
        if matches!(self.phase, Phase::Waiting | Phase::Checking) {
            self.generation = self.generation.wrapping_add(1);
            self.phase = Phase::Active;
            self.signalled = false;
        }
        self.failed = false;
    }

    pub fn progress(&mut self) {
        self.activity();
        self.phase = Phase::Active;
        self.delay_ms = 0;
        self.not_before = 0;
    }

    pub fn failure(&mut self, transient: bool) {
        if transient {
            self.failed = true;
        } else {
            self.activity();
        }
    }

    pub fn settle(&mut self, aborted: bool, now: u64) {
        if aborted || !self.authorized {
            self.invalidate();
        } else if self.failed {
            if self.phase == Phase::Resuming {
                self.defer(now);
            } else if self.phase == Phase::Active {
                self.wait();
            }
        } else {
            self.invalidate();
        }
    }

    fn wait(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.phase = Phase::Waiting;
        self.signalled = false;
    }

    pub fn defer(&mut self, now: u64) {
        self.delay_ms = next_delay(self.delay_ms);
        self.not_before = now.saturating_add(self.delay_ms);
        self.wait();
    }

    pub fn signal(&mut self, restored: bool) {
        if self.phase == Phase::Waiting {
            if restored {
                self.delay_ms = 0;
                self.not_before = 0;
            }
            self.signalled = true;
        }
    }

    pub fn lookup_succeeded(&mut self, now: u64) -> bool {
        if self.phase != Phase::Waiting || now < self.not_before {
            return false;
        }
        self.signal(false);
        true
    }

    pub fn offline(&mut self) {
        self.signalled = false;
        if self.phase == Phase::Checking {
            self.wait();
        }
    }

    pub fn next_check(&self, online: bool) -> Option<u64> {
        (online && self.phase == Phase::Waiting && self.signalled).then_some(self.not_before)
    }

    pub fn reserve_read(&mut self, now: u64, online: bool) -> Option<u64> {
        if now < self.next_check(online)? {
            return None;
        }
        self.phase = Phase::Checking;
        self.signalled = false;
        Some(self.generation)
    }

    pub fn checking(&self, generation: u64) -> bool {
        self.phase == Phase::Checking && self.generation == generation
    }

    pub fn consume(&mut self, generation: u64, online: bool) -> bool {
        if !online || !self.checking(generation) {
            return false;
        }
        self.phase = Phase::Resuming;
        self.failed = false;
        true
    }
}

pub fn transient_connection_error(error: &str) -> bool {
    let error = error
        .chars()
        .take(8192)
        .collect::<String>()
        .to_ascii_lowercase();
    let exclusions = error.replace("native retries denied ", "native retry count ");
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
        "command timed out",
        "command timeout",
        "tool timed out",
        "tool timeout",
        "tool execution error",
        "policy violation",
        "not allowed",
    ]
    .iter()
    .any(|term| exclusions.contains(term))
        || has_http_error_status(&error)
    {
        return false;
    }
    [
        "getaddrinfo",
        "enotfound",
        "eai_again",
        "econnreset",
        "econnrefused",
        "econnaborted",
        "enetunreach",
        "ehostunreach",
        "etimedout",
        "epipe",
        "connection lost",
        "connection closed",
        "stream ended before",
        "connection reset",
        "connection terminated",
        "network connection",
        "network error",
        "fetch failed",
        "failed to fetch",
        "socket hang up",
        "sse response headers timed out",
        "websocket error",
        "websocket idle timeout",
        "other side closed",
    ]
    .iter()
    .any(|term| error.contains(term))
}

fn has_http_error_status(error: &str) -> bool {
    let mut previous = "";
    for word in error.split(|c: char| !c.is_ascii_alphanumeric() && c != '.') {
        if word.is_empty() {
            continue;
        }
        if matches!(
            previous,
            "" | "http"
                | "http1"
                | "http2"
                | "1.1"
                | "2.0"
                | "status"
                | "statuscode"
                | "code"
                | "response"
        ) && word.len() == 3
            && word
                .parse::<u16>()
                .is_ok_and(|code| (400..600).contains(&code))
        {
            return true;
        }
        previous = word;
    }
    false
}

#[cfg(test)]
mod tests;
