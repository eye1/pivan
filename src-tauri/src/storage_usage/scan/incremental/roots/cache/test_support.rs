use super::{AtomicBool, BTreeMap, Cache, Record};

#[test]
fn next_scan_cache_write_succeeds_while_a_child_inherits_the_previous_writers_descriptor() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let workspace = root.join("workspace");
    std::fs::create_dir(&workspace).unwrap();
    let cache = Cache::open(&root.join("cache"), &workspace, None, None).unwrap();
    let records = BTreeMap::new();
    let cancelled = AtomicBool::new(false);
    let second_write = crate::test_support::inherited_writer::check_while_child_holds_descriptors(
        || cache.write(&records, &cancelled).unwrap(),
        || cache.write(&records, &cancelled),
    );
    cache
        .write(&records, &cancelled)
        .expect("checkpoint after the forked child exits");
    second_write.expect("checkpoint while the forked child still holds the descriptor");
}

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
