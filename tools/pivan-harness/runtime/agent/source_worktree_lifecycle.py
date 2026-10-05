"""Explicit, confirmed worktree-only removal. Retention clocks/scratch are untouched."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
from datetime import datetime, timezone

import task_retention as retention
import task_retention_worktrees as worktrees
from task_resource_fence import AdmissionBusy, admission, maintenance, verify_admission, verify_maintenance
from task_retention_policy import terminal_generation, iso
from task_retention_processes import file_use
from task_scratch import no_symlink_components, task_workspace, task_scratch_path
from task_worktree_owner import NAME, owner, registration
from worktree_paths import canonical_root


def target(root, requested):
    path = Path(requested)
    configured = canonical_root()
    if (not path.is_absolute() or str(path) != requested or '..' in path.parts
            or len(path.relative_to(configured).parts) != 2):
        raise ValueError('Not an exact configured worktree root')
    no_symlink_components(path, configured)
    try:
        (registration(path) / NAME).lstat()
    except FileNotFoundError:
        task, _, receipt = worktrees.legacy_candidate(root, path, retention.canonical_tasks(root))
    else:
        # An existing invalid/nonexclusive receipt is never legacy absence.
        receipt = owner(path)
        if receipt.get('workspace') != str(root) or not isinstance(receipt.get('task'), str):
            raise ValueError('Worktree is not owned by the selected workspace')
        task = root / receipt['task']
    task_workspace(task, root)
    try:
        state = retention.read_task(root, task)
    except ValueError as exc:
        raise worktrees.metadata_refusal(root, task, 'task state', str(exc)[:250]) from exc
    checklist, metadata, revision = state
    if terminal_generation(checklist, metadata, revision) is None:
        raise ValueError('Owning task is not terminal; preserve its worktree')
    reason = retention.protected(task, metadata)
    if reason:
        raise ValueError(reason)
    resources = worktrees.associated(root, task, metadata, task_scratch_path(task, root),
                                     manual_target=path, allow_branch_drift=receipt.get('mode') != 'manual-legacy')
    matches = [item for item in resources if item['path'] == path]
    if len(matches) != 1:
        raise worktrees.metadata_refusal(root, task, 'repositories',
                                         'worktree has no unique canonical task repository association')
    return task, matches[0], state, receipt


def target_use(task, paths):
    return file_use(retention.command, [task, *paths], own_pins=[task])


def execute(root, requested, *, expected=None, app_pid=None, parent_stream=None):
    """Inspect is read-only; confirm pins the task and serializes maintenance.

    The digest detects stale confirmations; it is never authorization. No force,
    branch deletion, receipt adoption or scratch purge is exposed.
    """
    root = Path(root)
    result = {'state': 'refused', 'workspace': str(root), 'checkout': requested,
              'repository': '', 'branch': '', 'reason': '', 'token': ''}
    started = False
    try:
        # Manual intent permits unrelated sessions; automatic sweeps stay exclusive.
        with admission(root) as root_fd:
            task, resource, state, receipt = target(root, requested)
            result.update(repository=resource['metadata']['name'], branch=resource['branch'])
            legacy = receipt if receipt.get('mode') == 'manual-legacy' else None
            proof = worktrees.inspect(root, task, resource, retention.canonical_tasks(root),
                                      manual_legacy=legacy, manual=True)
            fingerprint = hashlib.sha256(json.dumps(
                [str(root), requested, receipt, state, proof], sort_keys=True
            ).encode()).hexdigest()
            paths = [task_scratch_path(task, root), resource['path']]
            reason = target_use(task, paths)
            if reason:
                raise ValueError(reason)
            if retention.cancelled(app_pid, parent_stream):
                raise ValueError('Workspace operation cancelled; preserve worktree')
            if expected is None:
                result.update(state='eligible', reason='Fresh safety checks passed; confirmation rechecks them',
                              token=fingerprint)
                return result
            if not expected or expected != fingerprint:
                raise ValueError('Worktree or task changed since confirmation; inspect again')
        # Pin the selected inode without restoring the removed writer framework.
        # Fresh provenance, locks and live-use checks remain authoritative.
        with maintenance(root) as directory, admission(root) as root_fd, admission(task, exclusive=True) as task_fd:
            fresh = target(root, requested)
            if fresh != (task, resource, state, receipt):
                raise ValueError('Worktree ownership/task changed before removal')
            reason = target_use(task, paths)
            if reason:
                raise ValueError(reason)
            if retention.cancelled(app_pid, parent_stream):
                raise ValueError('Workspace operation cancelled; preserve worktree')
            ledger = retention.read_ledger(root)
            def journal(status, reason):
                ledger['reports'] = (ledger['reports'] + [{
                    'at': iso(datetime.now(timezone.utc)), 'task': str(task.relative_to(root)),
                    'resource': requested[:512], 'state': status, 'reason': reason[:500],
                    'operation': 'manual-worktree-only',
                }])[-retention.REPORT_LIMIT:]
                verify_maintenance(root, directory)
                retention.persist(directory, ledger)
            journal('started', 'Confirmed worktree-only removal; branches and scratch preserved')
            verify_admission(root, root_fd)
            verify_maintenance(root, directory)
            started = True
            def final_admission():
                reason = target_use(task, paths)
                if reason:
                    raise ValueError(reason)
                if retention.cancelled(app_pid, parent_stream):
                    raise ValueError('Workspace operation cancelled immediately before removal')
                if target(root, requested) != (task, resource, state, receipt):
                    raise ValueError('Worktree ownership/task changed immediately before removal; Recheck')
                references = worktrees.shared_reference(root, task, resource, retention.canonical_tasks(root), manual=True)
                if references != proof['references']:
                    raise ValueError('Worktree reference evidence changed immediately before removal; Recheck')
                verify_admission(task, task_fd)
                verify_admission(root, root_fd)
                verify_maintenance(root, directory)
            try:
                worktrees.remove(root, task, resource, proof, retention.canonical_tasks(root),
                                 before_remove=final_admission, manual_legacy=legacy, manual=True)
                if os.path.lexists(resource['path']):
                    raise RuntimeError('Git returned success but worktree remains; reconcile residuals')
                journal('removed', 'Ordinary Git worktree removal completed; branches and scratch preserved')
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
                journal('failed', str(exc))
                raise
            result.update(state='removed', reason='Worktree removed. Branches, task documents and scratch preserved.')
    except AdmissionBusy:
        result.update(state='failed' if started else 'refused', reason=(
            'Workspace cleanup admission busy: an exclusive maintenance operation or selected task pin '
            'holds a lease. Let it finish, then choose Recheck. Unrelated sessions may stay connected. '
            'Do not delete locks or receipts to bypass this protection. '
            + ('Reconcile Git registration and residual files before retrying.' if started else 'No removal started.')
        ))
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        result.update(state='failed' if started else 'refused', reason=str(exc)[:700])
        if started:
            result['reason'] += ' Reconcile Git registration and residual files before retrying.'
    return result
