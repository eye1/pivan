pub mod lid;

use std::collections::HashMap;
use std::time::Duration;

const GRACE: Duration = Duration::from_secs(30);
const STARTUP_QUIET: Duration = Duration::from_secs(10 * 60);
const NOTICE_WINDOW: Duration = Duration::from_secs(10 * 60);
const POST_LIMIT: Duration = Duration::from_secs(7);
const SOUND: Duration = Duration::from_secs(5);
const SPEECH_HOLD_LIMIT: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Activity {
    #[default]
    Idle,
    Waiting {
        unfinished: bool,
    },
    Working,
}

impl Activity {
    pub fn unfinished(self) -> bool {
        matches!(self, Self::Working | Self::Waiting { unfinished: true })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Notice {
    Waiting(usize),
    Finished,
    Stopped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Acquire,
    Notify { notice: Notice, token: u64 },
    Release,
}

#[derive(Clone, Copy)]
enum Hold {
    Working,
    Grace(Duration),
    Posting {
        deadline: Duration,
        token: u64,
    },
    Sound(Duration),
    Speaking {
        token: u64,
        sound_until: Duration,
        deadline: Duration,
    },
}

#[derive(Default)]
pub struct Policy {
    sessions: HashMap<u64, Activity>,
    hold: Option<Hold>,
    interrupted: bool,
    next_token: u64,
    last_notice: HashMap<Notice, Duration>,
}

impl Policy {
    pub fn observe(&mut self, session: u64, activity: Activity, interrupted: bool) {
        let previous = if activity == Activity::Idle {
            self.sessions.remove(&session)
        } else {
            self.sessions.insert(session, activity)
        };
        if self.hold.is_some() {
            if interrupted && (activity.unfinished() || previous.is_some_and(Activity::unfinished))
            {
                self.interrupted = true;
            }
            if activity == Activity::Working {
                self.hold = Some(Hold::Working);
            }
        }
    }

    pub fn acquired(&mut self) {
        self.hold = Some(Hold::Working);
        self.interrupted = false;
    }

    pub fn posted(&mut self, token: u64, now: Duration, speaking: bool) -> bool {
        if !matches!(self.hold, Some(Hold::Posting { token: current, .. }) if current == token) {
            return false;
        }
        let sound_until = now + SOUND;
        self.hold = Some(if speaking {
            Hold::Speaking {
                token,
                sound_until,
                deadline: now + SPEECH_HOLD_LIMIT,
            }
        } else {
            Hold::Sound(sound_until)
        });
        true
    }

    pub fn spoken(&mut self, token: u64) -> bool {
        let Some(Hold::Speaking {
            token: current,
            sound_until,
            ..
        }) = self.hold
        else {
            return false;
        };
        if token != current {
            return false;
        }
        self.hold = Some(Hold::Sound(sound_until));
        true
    }

    pub fn holding(&self) -> bool {
        self.hold.is_some()
    }

    pub fn deadline(&self) -> Option<Duration> {
        match self.hold {
            Some(
                Hold::Grace(deadline)
                | Hold::Posting { deadline, .. }
                | Hold::Sound(deadline)
                | Hold::Speaking { deadline, .. },
            ) => Some(deadline),
            None | Some(Hold::Working) => None,
        }
    }

    pub fn notification_dispatched(&mut self, notice: Notice, elapsed: Duration) {
        self.last_notice.insert(notice, elapsed);
    }

    pub fn advance(&mut self, enabled: bool, now: Duration, elapsed: Duration) -> Option<Action> {
        if !enabled {
            return self.hold.take().map(|_| Action::Release);
        }
        if self.sessions.values().any(|a| *a == Activity::Working) {
            return self.hold.is_none().then_some(Action::Acquire);
        }
        match self.hold? {
            Hold::Working => self.hold = Some(Hold::Grace(now + GRACE)),
            Hold::Grace(deadline) if now >= deadline => {
                let waiting = self
                    .sessions
                    .values()
                    .filter(|a| matches!(a, Activity::Waiting { .. }))
                    .count();
                let notice = if waiting != 0 {
                    Notice::Waiting(waiting)
                } else if self.interrupted {
                    Notice::Stopped
                } else {
                    Notice::Finished
                };
                self.last_notice
                    .retain(|_, posted| elapsed.saturating_sub(*posted) < NOTICE_WINDOW);
                if elapsed < STARTUP_QUIET || self.last_notice.contains_key(&notice) {
                    self.hold = None;
                    return Some(Action::Release);
                }
                self.next_token = self.next_token.wrapping_add(1);
                let token = self.next_token;
                self.hold = Some(Hold::Posting {
                    deadline: now + POST_LIMIT,
                    token,
                });
                return Some(Action::Notify { notice, token });
            }
            Hold::Posting { deadline, .. }
            | Hold::Sound(deadline)
            | Hold::Speaking { deadline, .. }
                if now >= deadline =>
            {
                self.hold = None;
                return Some(Action::Release);
            }
            Hold::Grace(_) | Hold::Posting { .. } | Hold::Sound(_) | Hold::Speaking { .. } => {}
        }
        None
    }
}

#[cfg(test)]
mod tests;
