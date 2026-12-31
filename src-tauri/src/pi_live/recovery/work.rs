use super::LiveRecovery;
use pivan_domain::keep_awake::Activity;
use serde_json::Value;

impl LiveRecovery {
    #[cfg(target_os = "macos")]
    pub(crate) fn attach_work(&mut self, signal: crate::keep_awake::SessionSignal) {
        self.work_signal = Some(signal);
        self.publish_work(false);
    }

    pub(crate) fn disconnect_work(&mut self) {
        drop(self.work_signal.take());
        self.work = Default::default();
    }

    pub(crate) fn work_write_failed(&mut self, value: &Value) {
        self.work.write_failed(value);
        self.publish_work(true);
    }

    /// Pi refused the input that would have started a turn.
    pub(crate) fn turn_refused(&mut self) {
        self.running = false;
    }

    pub(super) fn work_command(&mut self, value: &Value) {
        if self.work_signal.is_some() {
            self.work.command(value);
            self.publish_work(false);
        }
    }

    pub(super) fn observe_work(&mut self, value: &Value) -> bool {
        self.work_signal.is_some() && (self.work.observe(value) || self.connection.interrupted())
    }

    pub(super) fn publish_work(&mut self, interrupted: bool) {
        if let Some(signal) = &mut self.work_signal {
            let unfinished = self
                .work
                .unfinished(!self.tools.is_empty() || self.flags.compacting);
            let waiting =
                self.question.is_some() || self.ui_prompt || self.work.operator_reply_pending();
            let activity = if waiting {
                Activity::Waiting { unfinished }
            } else if unfinished {
                Activity::Working
            } else {
                Activity::Idle
            };
            signal.update(activity, interrupted);
        }
    }
}
