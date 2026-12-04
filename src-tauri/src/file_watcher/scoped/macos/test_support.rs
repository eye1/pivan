use super::*;

impl Native {
    pub(in super::super) fn registered_paths(&self) -> BTreeSet<PathBuf> {
        self.files.keys().cloned().collect()
    }

    pub(in super::super) fn registered_descriptors(
        &self,
    ) -> impl Iterator<Item = libc::c_int> + '_ {
        self.files.values().map(AsRawFd::as_raw_fd)
    }
}
