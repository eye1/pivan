use super::{
    classify_local_ahead_commits, GeneratedConflictPlan, GeneratedConflictResolution, GitMutation,
    SummaryWorkspace,
};
use pivan_domain::git_sync::epic_index_conflict_slug;
use std::collections::BTreeSet;
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Replay {
    Combined,
    Unavailable,
}

fn replay_state_commits(effects: &impl GitMutation, repo_root: &Path) -> Result<Replay, String> {
    if !classify_local_ahead_commits(effects, repo_root)?
        .unsafe_paths
        .is_empty()
    {
        return Ok(Replay::Unavailable);
    }
    effects.replay_local_commits(repo_root)
}

pub fn push_with_rebase_retry(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
) -> Result<Option<GeneratedConflictResolution>, String> {
    let mut last_err = None;
    let mut combined_resolution = GeneratedConflictResolution::default();
    let mut resolved_any = false;
    for attempt in 1..=3 {
        match effects.push_main(repo_root) {
            Ok(()) => {
                return Ok(if resolved_any {
                    Some(combined_resolution)
                } else {
                    None
                });
            }
            Err(err) => last_err = Some(err),
        }
        if attempt == 3 {
            break;
        }
        drop(effects.fetch_main(repo_root));
        if replay_state_commits(effects, repo_root)? == Replay::Combined {
            continue;
        }
        match effects.pull_rebase_main(repo_root) {
            Ok(()) => {}
            Err(pull_err) => match resolve_generated_summary_rebase_conflicts(effects, repo_root) {
                Ok(Some(resolution)) => {
                    resolved_any = true;
                    combined_resolution.merge(resolution);
                }
                Ok(None) => {
                    drop(effects.abort_rebase(repo_root));
                    last_err = Some(pull_err);
                    break;
                }
                Err(resolve_err) => {
                    drop(effects.abort_rebase(repo_root));
                    return Err(format!(
                        "{pull_err}\nGenerated summary conflict autoresolver stopped: {resolve_err}"
                    ));
                }
            },
        }
    }
    Err(last_err.unwrap_or_else(|| format!("Git push failed in {}", repo_root.display())))
}

pub fn resolve_generated_summary_rebase_conflicts(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
) -> Result<Option<GeneratedConflictResolution>, String> {
    if !effects.is_rebase_in_progress(repo_root)? {
        return Ok(None);
    }

    let mut report = GeneratedConflictResolution::default();
    let mut resolved_any = false;
    for _ in 0..20 {
        let unresolved_paths = effects.unmerged_paths(repo_root)?;
        if !unresolved_paths.is_empty() {
            let partial =
                resolve_generated_summary_conflict_set(effects, repo_root, &unresolved_paths)?;
            resolved_any = true;
            report.merge(partial);
        }

        if !effects.is_rebase_in_progress(repo_root)? {
            break;
        }

        let output = effects.continue_rebase(repo_root)?;
        if output.success {
            continue;
        }

        if !effects.unmerged_paths(repo_root)?.is_empty() {
            continue;
        }

        let combined_output = output.output;
        if combined_output.contains("No changes")
            || combined_output.contains("previous cherry-pick is now empty")
            || combined_output.contains("patch contents already upstream")
        {
            effects.skip_rebase(repo_root)?;
            report
                .actions
                .push("skipped an empty regenerated sync commit".to_string());
            continue;
        }

        return Err(format!(
            "git rebase --continue failed after generated conflict regeneration: {}",
            combined_output.trim()
        ));
    }

    if effects.is_rebase_in_progress(repo_root)? {
        return Err(
            "rebase still in progress after generated conflict resolver iteration limit"
                .to_string(),
        );
    }

    Ok(if resolved_any { Some(report) } else { None })
}

pub fn resolve_generated_summary_conflict_set(
    effects: &(impl GitMutation + SummaryWorkspace),
    repo_root: &Path,
    unresolved_paths: &[String],
) -> Result<GeneratedConflictResolution, String> {
    let mut report = GeneratedConflictResolution::default();
    let plan = classify_generated_conflicts(effects, repo_root, unresolved_paths)?;

    if !plan.unsafe_paths.is_empty() {
        return Err(format!(
            "unsafe or ambiguous conflicts remain: {}. Generated autoresolution only handles README.md, epics/*/INDEX.md, and status-only epics/*/epic.md conflicts; source-of-truth task files, content, source, protocol, binary, and ambiguous epic.md conflicts stay stopped.",
            plan.unsafe_paths.join(", ")
        ));
    }

    if plan.safe_paths.is_empty() {
        return Ok(report);
    }

    effects.checkout_ours(repo_root, &plan.safe_paths)?;
    report.actions.push(format!(
        "restored generated conflict inputs from upstream side for {}",
        plan.safe_paths.join(", ")
    ));
    report.commands.push(format!(
        "git checkout --ours -- {}",
        plan.safe_paths.join(" ")
    ));

    let sync_targets = build_generated_sync_targets(effects, repo_root, &plan)?;
    if sync_targets.is_empty() {
        return Err(
            "no task checklists found to regenerate generated summary conflicts".to_string(),
        );
    }

    let mut stage_paths = plan.safe_paths.iter().cloned().collect::<BTreeSet<_>>();
    for (epic_slug, task_id) in sync_targets {
        effects.run_sync_progress(repo_root, &epic_slug, &task_id)?;
        report
            .commands
            .push(format!("pivan-harness sync-progress {epic_slug} {task_id}"));
        stage_paths.insert("README.md".to_string());
        stage_paths.insert(format!("epics/{epic_slug}/INDEX.md"));
        stage_paths.insert(format!("epics/{epic_slug}/epic.md"));
    }

    let stage_paths = stage_paths
        .into_iter()
        .filter(|rel| effects.path_exists(repo_root, rel))
        .collect::<Vec<_>>();
    effects.ensure_generated_summary_paths_marker_free(repo_root, &stage_paths)?;
    effects.git_add_paths(repo_root, &stage_paths)?;
    report
        .commands
        .push(format!("git add -- {}", stage_paths.join(" ")));
    report.resolved_paths.extend(plan.safe_paths);

    let remaining = effects.unmerged_paths(repo_root)?;
    if !remaining.is_empty() {
        return Err(format!(
            "generated conflict regeneration left unresolved paths: {}",
            remaining.join(", ")
        ));
    }
    report
        .validation
        .push("no unmerged paths remain after regeneration".to_string());
    Ok(report)
}

pub fn classify_generated_conflicts(
    effects: &impl SummaryWorkspace,
    repo_root: &Path,
    unresolved_paths: &[String],
) -> Result<GeneratedConflictPlan, String> {
    let mut plan = GeneratedConflictPlan::default();
    for rel in unresolved_paths {
        if rel == "README.md" {
            plan.safe_paths.push(rel.clone());
            plan.readme_conflicted = true;
        } else if let Some(epic_slug) = epic_index_conflict_slug(rel) {
            plan.safe_paths.push(rel.clone());
            plan.full_epic_regen.insert(epic_slug);
        } else if let Some(epic_slug) = effects.epic_status_conflict_slug(repo_root, rel)? {
            plan.safe_paths.push(rel.clone());
            plan.single_epic_regen.insert(epic_slug);
        } else {
            plan.unsafe_paths.push(rel.clone());
        }
    }
    Ok(plan)
}

pub fn build_generated_sync_targets(
    effects: &impl SummaryWorkspace,
    repo_root: &Path,
    plan: &GeneratedConflictPlan,
) -> Result<BTreeSet<(String, String)>, String> {
    let mut single_epic_regen = plan.single_epic_regen.clone();
    if plan.readme_conflicted {
        for epic_slug in effects.epics_with_tasks(repo_root)? {
            single_epic_regen.insert(epic_slug);
        }
    }

    let mut sync_targets = BTreeSet::new();
    for epic_slug in &plan.full_epic_regen {
        for task_id in effects.task_ids_for_epic(repo_root, epic_slug)? {
            sync_targets.insert((epic_slug.clone(), task_id));
        }
    }
    for epic_slug in single_epic_regen {
        let task_id = effects.first_task_id_for_epic(repo_root, &epic_slug)?;
        sync_targets.insert((epic_slug, task_id));
    }
    Ok(sync_targets)
}
