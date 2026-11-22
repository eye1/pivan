use super::*;

impl FileWatcher {
    pub(super) fn start_with_sink(
        scope: WatchScope,
        sink: impl Fn(&str, FileWatchEvent) -> Result<(), String> + Send + 'static,
    ) -> Result<Self, String> {
        Self::start_with_interests(
            scope,
            WatchInterests {
                git_live: true,
                ..Default::default()
            },
            sink,
        )
    }
}
