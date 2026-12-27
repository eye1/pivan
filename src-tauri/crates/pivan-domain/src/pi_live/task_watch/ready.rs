use super::{IdleEvent, Publication, Watches};
use serde::{Deserialize, Serialize};

pub const PLAN_READY: &str = "plan-ready";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipient {
    pub assistant: String,
    pub planner_session_id: String,
}

impl Watches {
    pub fn pending_ready(&self) -> impl Iterator<Item = (&str, &Publication, &Recipient)> {
        self.publications.iter().filter_map(|(task, publication)| {
            Some((task.as_str(), publication, publication.ready.as_ref()?))
        })
    }

    pub fn waiting_for_plan(&self, task: &str, assistant: &str) -> bool {
        self.publication(task)
            .and_then(|record| record.ready.as_ref())
            .is_some_and(|recipient| recipient.assistant == assistant)
    }

    pub(super) fn finish_ready(
        &mut self,
        task: &str,
        identity: &str,
        event: IdleEvent,
    ) -> Option<String> {
        let publication = self.publications.get_mut(task)?;
        if publication.identity != identity {
            return None;
        }
        let assistant = publication.ready.take()?.assistant;
        if !self.contains(task, &assistant) {
            return None;
        }
        self.retain(&assistant, event);
        Some(assistant)
    }
}
