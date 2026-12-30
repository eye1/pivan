use super::{LiveRecovery, PiRpcShellContextInput, RpcGlobalState};
use pivan_domain::pi_history::PiSessionDisplayType;
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InventoryItem {
    pub(super) session_id: String,
    pub(super) cockpit_session_id: u32,
    pub(super) context: Option<PiRpcShellContextInput>,
    duty_epic_id: Option<String>,
    epic_assistant_epic_id: Option<String>,
}

impl LiveRecovery {
    pub(super) fn inventory_item(&self, session_id: &str, root: &str) -> Option<InventoryItem> {
        (self.workspace.as_deref() == Some(root) && self.cockpit_id != 0).then(|| InventoryItem {
            session_id: session_id.into(),
            cockpit_session_id: self.cockpit_id,
            context: self.context.clone(),
            duty_epic_id: None,
            epic_assistant_epic_id: None,
        })
    }
}

pub(crate) fn inventory(state: &RpcGlobalState, root: &str) -> Result<Vec<InventoryItem>, String> {
    let handles = state.0.lock().map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for (id, handle) in handles.iter() {
        let recovery = handle.recovery.lock().map_err(|e| e.to_string())?;
        if let Some(mut item) = recovery.inventory_item(id, root) {
            item.duty_epic_id = handle.task_watch.duty_epic();
            items.push((item, recovery.grouping.recovery_grouping()));
        }
    }
    drop(handles);
    let mut items: Vec<_> = items
        .into_iter()
        .map(|(mut item, grouping)| {
            match grouping.assistant(root) {
                Some((PiSessionDisplayType::Duty, epic)) => item.duty_epic_id = Some(epic),
                Some((PiSessionDisplayType::Epic, epic)) => {
                    item.epic_assistant_epic_id = Some(epic)
                }
                _ => {}
            }
            item
        })
        .collect();
    items.sort_by_key(|item| item.cockpit_session_id);
    Ok(items)
}
