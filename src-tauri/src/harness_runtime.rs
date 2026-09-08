//! Package-owned runtime contract shared by readiness and Pi RPC shell context.
//! There is deliberately no environment override or ambient interpreter fallback.
pub(crate) const INSTALLED_HARNESS_PYTHON: &str = "/Library/Pivan/python/bin/python3";
pub(crate) const INSTALLED_HARNESS_RUNTIME: &str = "/Library/Pivan/harness/runtime";
pub(crate) const REQUIRED_PYTHON_VERSION: (u64, u64) = (3, 12);
