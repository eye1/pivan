use super::{AtomicBool, BTreeMap, Cache, Record};

impl Cache {
    pub(in super::super) fn use_previous_task_layout(&mut self) {
        use sha2::{Digest, Sha256};
        self.scope.admission_policy = "physical-checkout-depth-1-2/root-remainders-v1".into();
        self.base = format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&self.scope).unwrap())
        );
    }

    pub(in super::super) fn load(&mut self) -> Result<BTreeMap<String, Record>, &'static str> {
        self.load_cancelled(&AtomicBool::new(false))
    }
}

#[derive(Default)]
pub(in super::super) struct Faults {
    pub(in super::super) point: Option<&'static str>,
}

impl Faults {
    pub(super) fn error_for(&self, point: &str) -> Option<&'static str> {
        if self.point == Some(point) {
            Some(match point {
                "sync" => "cache-sync",
                "rename" => "cache-rename",
                "directory-sync" => "cache-directory-sync",
                _ => "cache-write",
            })
        } else {
            None
        }
    }
}
