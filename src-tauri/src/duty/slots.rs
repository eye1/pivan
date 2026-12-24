use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard},
};

type Key = (String, String);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Slot {
    Requested { select: bool },
    Held,
}

#[derive(Default)]
pub(crate) struct Slots(Mutex<BTreeMap<Key, Slot>>);

pub(crate) struct Lease {
    slots: Arc<Slots>,
    pub(crate) workspace: String,
    pub(crate) epic: String,
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.slots
            .lock()
            .remove(&(self.workspace.clone(), self.epic.clone()));
    }
}

impl Slots {
    fn lock(&self) -> MutexGuard<'_, BTreeMap<Key, Slot>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn request(&self, workspace: &str, epic: &str, select: bool) -> bool {
        let mut slots = self.lock();
        let slot = slots
            .entry((workspace.into(), epic.into()))
            .or_insert(Slot::Requested { select });
        match slot {
            Slot::Requested { select: chosen } => {
                *chosen |= select;
                true
            }
            Slot::Held => false,
        }
    }

    pub(crate) fn requested(&self, workspace: &str) -> Vec<(String, bool)> {
        self.lock()
            .iter()
            .filter(|((root, _), _)| root == workspace)
            .filter_map(|((_, epic), slot)| match slot {
                Slot::Requested { select } => Some((epic.clone(), *select)),
                Slot::Held => None,
            })
            .collect()
    }

    pub(crate) fn withdraw(&self, workspace: &str, epic: &str) {
        let key = (workspace.into(), epic.into());
        let mut slots = self.lock();
        if matches!(slots.get(&key), Some(Slot::Requested { .. })) {
            slots.remove(&key);
        }
    }

    pub(crate) fn admit(self: &Arc<Self>, workspace: &str, epic: &str) -> Result<Lease, String> {
        let mut slots = self.lock();
        let key = (workspace.to_owned(), epic.to_owned());
        match slots.get(&key) {
            Some(Slot::Requested { .. }) => {
                slots.insert(key, Slot::Held);
                Ok(Lease {
                    slots: self.clone(),
                    workspace: workspace.into(),
                    epic: epic.into(),
                })
            }
            Some(Slot::Held) => Err(format!("{epic} already has a duty session")),
            None => Err(format!("No duty session was requested for {epic}")),
        }
    }
}

#[cfg(test)]
#[path = "slots_tests.rs"]
mod tests;
