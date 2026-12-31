use super::{owns_conversation, store, Binding, PiRpcSessionHandle};
use pivan_domain::{pi_history::PiSessionDisplayType, pi_live::task_watch::Watches};
use std::{
    collections::{BTreeSet, HashMap},
    path::Path,
};

type Handles = HashMap<String, PiRpcSessionHandle>;

pub(super) fn leave_to_duty(
    handles: &Handles,
    binding: &Binding,
    task: &str,
    subscribers: &mut BTreeSet<String>,
) -> Result<(), String> {
    store::read(&binding.store, &binding.workspace, |watches| {
        if let Some((creator, _)) = handoff(handles, watches, &binding.workspace, task) {
            subscribers.remove(creator);
        }
    })
}

pub(super) fn handoff<'a, 'b>(
    handles: &'a Handles,
    watches: &'b Watches,
    workspace: &str,
    task: &str,
) -> Option<(&'b str, &'a str)> {
    let creator = watches.unrequested_autostart_watcher(task)?;
    let duty = handles
        .values()
        .filter(|handle| handle.task_watch.duty.is_some())
        .filter_map(|handle| handle.task_watch.binding())
        .filter(|duty| duty.workspace == workspace && watches.contains(task, &duty.transcript))
        .min_by_key(|duty| &duty.transcript)?;
    (!is_assistant(handles, duty, creator)).then_some((creator, duty.transcript.as_str()))
}

fn is_assistant(handles: &Handles, binding: &Binding, transcript: &str) -> bool {
    let target = Binding {
        transcript: transcript.to_owned(),
        ..binding.clone()
    };
    handles
        .values()
        .find(|handle| owns_conversation(handle, &target))
        .map_or_else(
            || {
                crate::pi_session_grouping::saved_display_type(
                    Path::new(transcript),
                    Path::new(&binding.workspace),
                )
            },
            |handle| handle.task_watch.display_type,
        )
        .is_some_and(PiSessionDisplayType::is_assistant)
}
