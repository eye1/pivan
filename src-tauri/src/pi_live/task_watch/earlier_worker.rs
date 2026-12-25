use super::{close::check_idle, task_reference, Sessions};
use pivan_domain::task_authority::EarlierWorker;
use std::path::Path;

pub(crate) fn set_aside(
    state: &Sessions,
    earlier: &EarlierWorker,
    task: &str,
) -> Result<(), String> {
    let successor = {
        let mut handles = state
            .lock()
            .map_err(|error| format!("Task session registry unavailable: {error}"))?;
        let (handle, workspace) = handles
            .get_mut(&earlier.session_id)
            .and_then(|handle| {
                let binding = handle.task_watch.binding()?;
                (binding.transcript == earlier.transcript)
                    .then(|| binding.workspace.clone())
                    .map(|workspace| (handle, workspace))
            })
            .ok_or("The earlier worker's session changed; nothing was started")?;
        check_idle(handle).map_err(|reason| {
            format!("The earlier worker is no longer idle ({reason}); nothing was started")
        })?;
        if let Some(owner) = &handle.ownership {
            owner.release_task(Path::new(task))?;
        }
        let reference = |path: &str| task_reference(Path::new(&workspace), path, false).ok();
        if handle.task_path.as_deref().and_then(reference) != reference(task) {
            return Ok(());
        }
        handle.task_path = None;
        handle.successor_channel.clone()
    };
    if let Some(channel) = successor {
        crate::task_successor::settle(&channel, None, true)?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "earlier_worker/tests.rs"]
mod tests;
