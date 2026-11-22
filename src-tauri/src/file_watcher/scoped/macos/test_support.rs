use super::*;

impl Native {
    pub(in super::super) fn registered_paths(&self) -> BTreeSet<PathBuf> {
        self.files.keys().cloned().collect()
    }
}
