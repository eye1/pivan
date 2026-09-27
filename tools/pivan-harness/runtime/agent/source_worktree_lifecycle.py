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
from task_scratch import no_symlink_components, task_workspace, task_scratch_path
from task_worktree_owner import owner
from worktree_paths import canonical_root


def target(root, requested):
    path = Path(requested)
    configured = canonical_root()
    if (not path.is_absolute() or str(path) != requested or '..' in path.parts
            or len(path.relative_to(configured).parts) != 2):
        raise ValueError('Not an exact configured worktree root')
    no_symlink_components(path, configured)
    receipt = owner(path)
    if receipt.get('workspace') != str(root) or not isinstance(receipt.get('task'), str):
        raise ValueError('Worktree is not owned by the selected workspace')
    task = root / receipt['task']
    task_workspace(task, root)
    state = retention.read_task(root, task)
    checklist, metadata, revision = state
    if terminal_generation(checklist, metadata, revision) is None:
        raise ValueError('Owning task is not terminal; preserve its worktree')
    reason = retention.protected(task, metadata)
    if reason:
        raise ValueError(reason)
    resources = worktrees.associated(root, task, metadata, task_scratch_path(task, root))
    matches = [item for item in resources if item['path'] == path]
    if len(matches) != 1:
        raise ValueError('Worktree has no unique canonical task repository association')
    return task, matches[0], state, receipt


def execute(root, requested, *, expected=None, app_pid=None, parent_stream=None):
    """Inspect is read-only. Confirm repeats every proof under exclusive admission.

    The digest detects stale confirmations; it is never authorization. Even a
    forged digest must pass every fresh safety check. No arbitrary deletion path,
    age override, receipt adoption, force removal or scratch deletion is exposed.
    """
    root = Path(root)
    result = {'state': 'refused', 'workspace': str(root), 'checkout': requested,
              'repository': '', 'branch': '', 'reason': '', 'token': ''}
    started = False
    try:
        # Inspection also needs quiescent admission, but creates no state/ledger.
        with admission(root, exclusive=True) as root_fd:
            task, resource, state, receipt = target(root, requested)
            result.update(repository=resource['metadata']['name'], branch=resource['branch'])
            conflict = retention.participant_conflict(app_pid, root)
            if conflict:
                raise ValueError(conflict)
            proof = worktrees.inspect(root, task, resource, retention.canonical_tasks(root))
            fingerprint = hashlib.sha256(json.dumps(
                [str(root), requested, receipt, state, proof], sort_keys=True
            ).encode()).hexdigest()
            paths = [task_scratch_path(task, root), resource['path']]
            reason = retention.live_use(root, task, paths, app_pid)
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
        # Maintenance serializes with retention; reacquire exclusive admission and
        # repeat the entire observation after acquiring it. Never upgrade a lease.
        with maintenance(root) as directory, admission(root, exclusive=True) as root_fd:
            fresh_task, fresh_resource, fresh_state, fresh_receipt = target(root, requested)
            if (fresh_task, fresh_resource, fresh_state, fresh_receipt) != (task, resource, state, receipt):
                raise ValueError('Worktree ownership/task changed before removal')
            reason = retention.live_use(root, task, paths, app_pid)
            if reason:
                raise ValueError(reason)
            if retention.cancelled(app_pid, parent_stream):
                raise ValueError('Workspace operation cancelled; preserve worktree')
            if retention.read_task(root, task) != state or retention.protected(task, state[1]):
                raise ValueError('Task changed before removal')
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
                reason = retention.live_use(root, task, paths, app_pid)
                if reason:
                    raise ValueError(reason)
                if retention.cancelled(app_pid, parent_stream):
                    raise ValueError('Workspace operation cancelled immediately before removal')
                if retention.read_task(root, task) != state or retention.protected(task, state[1]):
                    raise ValueError('Task changed immediately before removal')
                verify_admission(root, root_fd)
                verify_maintenance(root, directory)
            try:
                worktrees.remove(root, task, resource, proof, retention.canonical_tasks(root),
                                 before_remove=final_admission)
                if os.path.lexists(resource['path']):
                    raise RuntimeError('Git returned success but worktree remains; reconcile residuals')
                journal('removed', 'Ordinary Git worktree removal completed; branches and scratch preserved')
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
                journal('failed', str(exc))
                raise
            result.update(state='removed', reason='Worktree removed. Branches, task documents and scratch preserved.')
    except AdmissionBusy:
        result.update(state='failed' if started else 'refused', reason=(
            'Workspace resource admission busy: a connected session or workspace operation '
            'still holds a resource lease; holder not identified. '
            'Let the operation finish or close the session normally, then choose Recheck. '
            'Do not delete locks or receipts to bypass this protection. '
            + ('Reconcile Git registration and residual files before retrying.' if started
               else 'No removal started.')
        ))
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        result.update(state='failed' if started else 'refused', reason=str(exc)[:700])
        if started:
            result['reason'] += ' Reconcile Git registration and residual files before retrying.'
    return result
