use serde::Serialize;
use std::time::Duration;

const SETTLE: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PowerSource {
    Ac,
    Battery,
    Ups,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LidStatus {
    Covered,
    OnBattery,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LidInput {
    Hold,
    PowerChanged,
    Disturbed,
    Settled,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LidAction {
    Set,
    Clear,
    Leave,
}

pub struct LidRule {
    holding: bool,
    engaged: bool,
    settle_after: Duration,
    settle: Option<Duration>,
}

impl Default for LidRule {
    fn default() -> Self {
        Self::settling_after(SETTLE)
    }
}

impl LidRule {
    pub fn settling_after(settle_after: Duration) -> Self {
        Self {
            holding: false,
            engaged: false,
            settle_after,
            settle: None,
        }
    }

    pub fn advance(&mut self, input: LidInput, source: PowerSource, now: Duration) -> LidAction {
        let wanted_source = source == PowerSource::Ac;
        match input {
            LidInput::Hold => self.holding = true,
            LidInput::Disturbed if self.holding => self.settle = Some(now + self.settle_after),
            LidInput::Settled => {
                if self.settle.is_none_or(|deadline| now < deadline) {
                    return LidAction::Leave;
                }
                self.settle = None;
                if self.holding && wanted_source {
                    self.engaged = true;
                    return LidAction::Set;
                }
            }
            LidInput::Disturbed | LidInput::PowerChanged => {}
        }
        let wanted = self.holding && wanted_source;
        if wanted == self.engaged {
            return LidAction::Leave;
        }
        self.engaged = wanted;
        if wanted {
            LidAction::Set
        } else {
            LidAction::Clear
        }
    }

    pub fn refused(&mut self) {
        *self = Self::settling_after(self.settle_after);
    }

    pub fn engaged(&self) -> bool {
        self.engaged
    }

    pub fn deadline(&self) -> Option<Duration> {
        self.settle
    }
}

#[cfg(test)]
mod tests;
