use super::{owns_conversation, store, Binding, PiRpcSessionHandle};
use pivan_domain::pi_history::PiSessionDisplayType;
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
    let creator = store::read(&binding.store, &binding.workspace, |w| {
        let creator = w.unrequested_autostart_watcher(task)?;
        handles
            .values()
            .filter(|handle| handle.task_watch.duty.is_some())
            .filter_map(|handle| handle.task_watch.binding())
            .any(|duty| duty.workspace == binding.workspace && w.contains(task, &duty.transcript))
            .then(|| creator.to_owned())
    })?;
    if let Some(creator) = creator.filter(|creator| !is_assistant(handles, binding, creator)) {
        subscribers.remove(&creator);
    }
    Ok(())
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
