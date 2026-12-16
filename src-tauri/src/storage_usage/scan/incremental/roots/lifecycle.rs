use super::{policy, Descriptor, Life, RootSession, ScanCategory};
use std::path::Component;
use std::time::{Duration, Instant};

impl RootSession {
    pub(super) fn lifecycle(
        &mut self,
        desc: &Descriptor,
        now: i64,
        mono: Instant,
        bytes: &mut usize,
    ) -> Option<Life> {
        if desc.container {
            return Some(Life::Unknown);
        }
        let parts: Vec<_> = desc
            .path
            .components()
            .filter_map(|c| {
                if let Component::Normal(n) = c {
                    n.to_str()
                } else {
                    None
                }
            })
            .collect();
        let scratch_task = match parts.as_slice() {
            [.., epic, task] if desc.category == ScanCategory::OtherScratch => {
                Some(((*epic).to_owned(), (*task).to_owned()))
            }
            _ => None,
        };
        let owner = if let Some(task) = scratch_task {
            self.task_paths.get(&task).cloned()
        } else if desc.category == ScanCategory::TaskFiles
            && self.task_paths.values().any(|p| *p == desc.path)
        {
            Some(desc.path.clone())
        } else {
            None
        };
        let owner = if desc.category == ScanCategory::Worktrees {
            let key = desc.key();
            if self
                .worktree_hints
                .get(&key)
                .is_none_or(|(at, checked, _)| {
                    now < *at
                        || now.saturating_sub(*at) >= policy::UNKNOWN_AGE
                        || mono.saturating_duration_since(*checked)
                            >= Duration::from_millis(policy::UNKNOWN_AGE as u64)
                })
            {
                if *bytes < 40960 {
                    return None;
                }
                *bytes -= 40960;
                let path = self.binding.as_ref().and_then(|binding| {
                    binding
                        .repositories
                        .as_ref()
                        .and_then(|repos| policy::worktree_task(desc, &binding.workspace, repos))
                });
                self.worktree_hints.insert(key.clone(), (now, mono, path));
            }
            self.worktree_hints
                .get(&key)
                .and_then(|(_, _, p)| p.clone())
                .filter(|p| self.task_paths.values().any(|known| known == p))
        } else {
            owner
        };
        match owner {
            Some(path) => policy::task_life_cached(&path, &mut self.life_hints, bytes),
            None => Some(Life::Unknown),
        }
    }
}
