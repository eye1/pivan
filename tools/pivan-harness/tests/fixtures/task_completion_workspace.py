from harness_kit import (
    HARNESS_ROOT as HARNESS_ROOT, add_metadata_history as add_metadata_history,
    build_task, build_workspace, copy_agent_scripts, git, init_repository, scheduler_record, write_raw,
)


SCRIPTS = """atomic_write checklist_progress checklist_rules rh-checklist
kanban_classification kanban_schema kanban_schema_runtime kanban_terminal_verification
rh-kanban-terminal-state rh-sync-progress task_completion_policy task_finalize
task_start task_start_policy task_successor task_successor_policy task_channel_io task_channel_records
task_index_rules task_index_checklist task_index_sync task_index_output checklist_dependencies
task_ids caller_paths pr_delivery_feedback""".split()


def copy_script(workspace, name):
    copy_agent_scripts(workspace, [name.removesuffix(".py")])


def make_workspace(root, *, kanban=True, status="🟡 In progress", progress="█████████░  90%",
                   phase_box="x", lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                   evidence="PR #12 merged to main; final canonical smoke passed.",
                   last_outcome="All lifecycle evidence recorded.", malformed_index=False,
                   repositories=None, remote_ci=None, transitions=None):
    epic = build_workspace(root, "E9999-fixture")
    task = epic / "T0999-fixture"
    metadata = dict(currentLane=lane, substate=substate, handoffNextAction="Close task.", handoffEvidence=evidence,
                    repositories=repositories or [], transitions=transitions or [], scheduler=scheduler_record(
                        runState=run_state, runId="run-1", attempt=1, controller="fixture", taskPath=str(task),
                        started="2026-06-19T11:00:00Z", lastHeartbeat="2026-06-19T12:00:00Z", lastOutcome=last_outcome))
    if remote_ci is not None:
        metadata["remoteCi"] = remote_ci
    build_task(task, status=status, items=((phase_box, "Fixture work complete."),), metadata=metadata,
               lock_owner="tester", progress=progress)
    if not kanban:
        (task / "kanban.json").unlink()
    if malformed_index:
        write_raw(epic / "INDEX.md", "# Broken index\n")
    copy_agent_scripts(root, SCRIPTS)
    init_repository(root, name="tester", email="tester@example.invalid")
    if git(root, "rev-parse", "--verify", "HEAD", check=False).returncode:
        git(root, "symbolic-ref", "HEAD", "refs/heads/main")
        for key, value in (("user.name", "tester"), ("user.email", "tester@example.invalid"), ("commit.gpgsign", "false")):
            if git(root, "config", "--local", "--get", key, check=False).returncode:
                git(root, "config", "--local", key, value)
        git(root, "add", "--", ".")
        git(root, "commit", "-qm", "Initialize disposable completion workspace")
    return task
