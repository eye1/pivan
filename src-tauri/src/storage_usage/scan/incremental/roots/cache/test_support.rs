use super::{AtomicBool, BTreeMap, Cache, Record};

impl Cache {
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
