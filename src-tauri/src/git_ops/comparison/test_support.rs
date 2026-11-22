use super::*;

thread_local! { pub(super) static PROCESS_COUNT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }

pub(super) fn observe(
    reader: &NativeDiff<'_>,
    requested: &str,
    base: &str,
    refresh: bool,
) -> Result<GitComparison, String> {
    observe_part(reader, requested, base, refresh, "full")
}
