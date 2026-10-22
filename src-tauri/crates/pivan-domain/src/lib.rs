//! Framework-independent capability values and policy. No runtime effects.
pub mod ci_monitor;
pub mod ci_notification;
pub mod frontend_recovery;
pub mod git_inspection;
pub mod git_sync;
pub mod local_ci_history;
pub mod native_diagnostics;
pub mod remote_ci;
pub mod task_retention;

pub mod source_browser;
pub mod task;
pub mod task_authority;
pub mod watching;
pub mod workspace;

pub mod readiness;

pub mod pi_auth;
pub mod pi_history;
pub mod pi_live;
