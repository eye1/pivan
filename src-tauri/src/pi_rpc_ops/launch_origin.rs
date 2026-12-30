use pivan_domain::pi_live::task_watch::Role;
use std::path::Path;

#[derive(Default)]
pub(crate) struct LaunchOriginInput<'a> {
    pub(crate) successor_request_id: Option<&'a str>,
    pub(crate) task_start_claim: Option<&'a crate::task_start::StartClaim>,
    pub(crate) repair_start_key: Option<&'a str>,
    pub(crate) creator_claim: Option<&'a crate::task_start::StartClaim>,
}

#[derive(Clone, Copy)]
pub(super) enum LaunchOrigin<'a> {
    Ordinary,
    TaskStart(&'a crate::task_start::StartClaim),
    Successor(&'a str),
    Repair(&'a str),
    Creator(&'a crate::task_start::StartClaim),
}

impl LaunchOrigin<'_> {
    pub(super) fn worker_task<'task>(
        self,
        role: Role,
        guidance: Option<&str>,
        task: Option<&'task str>,
    ) -> Option<&'task Path> {
        task.filter(|_| !role.is_side_session() && self.starts_task_worker(guidance))
            .map(Path::new)
    }

    fn starts_task_worker(self, role: Option<&str>) -> bool {
        match self {
            Self::Ordinary => role == Some("task-worker"),
            Self::Creator(_) => false,
            Self::TaskStart(_) | Self::Successor(_) | Self::Repair(_) => true,
        }
    }
}

impl<'a> LaunchOriginInput<'a> {
    pub(super) fn resolve(
        self,
        has_shell_context: bool,
        has_session_file: bool,
    ) -> Result<LaunchOrigin<'a>, String> {
        let Self {
            successor_request_id,
            task_start_claim,
            repair_start_key,
            creator_claim,
        } = self;
        if let Some(key) = repair_start_key {
            if task_start_claim.is_some()
                || successor_request_id.is_some()
                || creator_claim.is_some()
            {
                return Err(
                    "Repair Start cannot carry another origin; no authority fallback".into(),
                );
            }
            return Ok(LaunchOrigin::Repair(key));
        }
        if let Some(claim) = creator_claim {
            if task_start_claim.is_some()
                || successor_request_id.is_some()
                || has_shell_context
                || has_session_file
            {
                return Err("Creator request cannot carry task Start/Resume authority".into());
            }
            return Ok(LaunchOrigin::Creator(claim));
        }
        Ok(match (task_start_claim, successor_request_id) {
            (Some(claim), _) => LaunchOrigin::TaskStart(claim),
            (None, Some(request)) => LaunchOrigin::Successor(request),
            (None, None) => LaunchOrigin::Ordinary,
        })
    }
}
