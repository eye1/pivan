use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard},
};

type Key = (String, String);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Slot {
    Requested,
    Held,
}

#[derive(Default)]
pub(crate) struct Slots(Mutex<BTreeMap<Key, Slot>>);

pub(crate) struct Lease {
    slots: Arc<Slots>,
    pub(crate) workspace: String,
    pub(crate) epic: String,
    /// A launch request to hand back if the resumed conversation never comes up.
    requested: bool,
}

impl Lease {
    /// The session is live: closing it frees the place.
    pub(crate) fn keep(&mut self) {
        self.requested = false;
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let key = (self.workspace.clone(), self.epic.clone());
        let mut slots = self.slots.lock();
        if self.requested {
            slots.insert(key, Slot::Requested);
        } else {
            slots.remove(&key);
        }
    }
}

impl Slots {
    fn lock(&self) -> MutexGuard<'_, BTreeMap<Key, Slot>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn request(&self, workspace: &str, epic: &str) -> bool {
        *self
            .lock()
            .entry((workspace.into(), epic.into()))
            .or_insert(Slot::Requested)
            == Slot::Requested
    }

    pub(crate) fn requested(&self, workspace: &str) -> Vec<String> {
        self.lock()
            .iter()
            .filter(|((root, _), slot)| root == workspace && **slot == Slot::Requested)
            .map(|((_, epic), _)| epic.clone())
            .collect()
    }

    pub(crate) fn withdraw(&self, workspace: &str, epic: &str) {
        let key = (workspace.into(), epic.into());
        let mut slots = self.lock();
        if slots.get(&key) == Some(&Slot::Requested) {
            slots.remove(&key);
        }
    }

    pub(crate) fn withdraw_all(&self) {
        self.lock().retain(|_, slot| *slot == Slot::Held);
    }

    fn lease(self: &Arc<Self>, workspace: &str, epic: &str, requested: bool) -> Lease {
        Lease {
            slots: self.clone(),
            workspace: workspace.into(),
            epic: epic.into(),
            requested,
        }
    }

    /// Takes a free or requested place for a resumed Duty conversation.
    pub(crate) fn resume(self: &Arc<Self>, workspace: &str, epic: &str) -> Option<Lease> {
        let previous = {
            let mut slots = self.lock();
            let key = (workspace.to_owned(), epic.to_owned());
            if slots.get(&key) == Some(&Slot::Held) {
                return None;
            }
            slots.insert(key, Slot::Held)
        };
        Some(self.lease(workspace, epic, previous.is_some()))
    }

    pub(crate) fn admit(self: &Arc<Self>, workspace: &str, epic: &str) -> Result<Lease, String> {
        let mut slots = self.lock();
        let key = (workspace.to_owned(), epic.to_owned());
        match slots.get(&key) {
            Some(Slot::Requested) => {
                slots.insert(key, Slot::Held);
                Ok(self.lease(workspace, epic, false))
            }
            Some(Slot::Held) => Err(format!("{epic} already has a duty session")),
            None => Err(format!("No duty session was requested for {epic}")),
        }
    }
}

#[cfg(test)]
#[path = "slots_tests.rs"]
mod tests;
