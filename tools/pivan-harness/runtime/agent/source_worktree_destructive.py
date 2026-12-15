from __future__ import annotations

from contextlib import contextmanager, ExitStack
import fcntl
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import task_retention as retention
from git_mutation_lock import LOCK_NAME as GIT_MUTATION_LOCK, GitMutationBusy, GitMutationUnsafe, git_mutation
from repository_paths import canonical_root as repositories_root
from task_resource_fence import admission, maintenance, verify_admission, verify_maintenance
from task_scratch import no_symlink_components, path_identity
from task_worktree_owner import git, git_path, registration
from worktree_paths import canonical_root, normalize_segment

CONFIRMATION = "discard-worktree"
COORDINATION_LOCKS = {
    'pivan-primary-sync.lock': 'Primary sync',
    'pivan-task-id-migration.lock': 'Task ID migration',
    'pivan-release-packaging.lock': 'Release packaging',
    GIT_MUTATION_LOCK: 'Creation mutation',
}


def verify_coordination_lock(common, name, fd):
    metadata = os.fstat(fd)
    current = (common / name).lstat()
    if (not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1
            or not stat.S_ISREG(current.st_mode) or current.st_nlink != 1
            or (metadata.st_dev, metadata.st_ino) != (current.st_dev, current.st_ino)):
        raise ValueError(f'Unsafe or changed coordination lock {name}; no locks were removed')


@contextmanager
def coordination_lock(common, name):
    if name == GIT_MUTATION_LOCK:
        try:
            with git_mutation(common, anchor=common) as fd:
                yield fd
        except GitMutationBusy as exc:
            raise ValueError(f'{COORDINATION_LOCKS[name]} is active ({name}); '
                             'no removal started. Recheck after it finishes.') from exc
        except (GitMutationUnsafe, OSError) as exc:
            raise ValueError(f'Cannot safely coordinate {name}: {exc}; no locks were removed') from exc
        return
    fd = None
    try:
        fd = os.open(common / name,
                     os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        verify_coordination_lock(common, name, fd)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ValueError(f'{COORDINATION_LOCKS[name]} is active ({name}); '
                             'no removal started. Recheck after it finishes.') from exc
        verify_coordination_lock(common, name, fd)
        yield fd
    except OSError as exc:
        raise ValueError(f'Cannot safely coordinate {name}: {exc}; no locks were removed') from exc
    finally:
        if fd is not None:
            os.close(fd)


def topology(root, requested):
    path, configured = Path(requested), canonical_root()
    if (not path.is_absolute() or str(path) != requested or '..' in path.parts
            or len(path.relative_to(configured).parts) != 2):
        raise ValueError('Not an exact configured worktree root')
    no_symlink_components(path, configured)
    if path.resolve() != path or not path.is_dir():
        raise ValueError('Missing or aliased worktree')
    admin = registration(path)
    common = Path(git_path(path, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
    repositories = repositories_root()
    primary = repositories / path.parent.name
    if common == root / '.git' and normalize_segment(root.name) == path.parent.name:
        primary = root
    else:
        no_symlink_components(primary, repositories)
    if (primary.resolve() != primary or common != primary / '.git'
            or not common.is_dir() or common.is_symlink() or path == primary):
        raise ValueError('Worktree does not belong to the configured primary repository')
    no_symlink_components(admin, common)
    if Path(git_path(primary, 'rev-parse', '--absolute-git-dir')) != common:
        raise ValueError('Primary repository identity mismatch')
    for pointer in (path / '.git', admin / 'gitdir', admin / 'commondir'):
        if pointer.is_symlink() or not pointer.is_file():
            raise ValueError('Aliased or missing Git registration pointer')
    blockers = ([admin / 'locked'] if os.path.lexists(admin / 'locked') else [])
    blockers += sorted(admin.glob('*.lock'))
    blockers += sorted(item for item in common.glob('*.lock') if item.name not in COORDINATION_LOCKS)
    if blockers:
        names = ', '.join(repr(str(item.relative_to(common)))[:180] for item in blockers[:3])
        raise ValueError(f'Git operation/worktree lock present: {names}; no locks were removed. '
                         'Recheck after the owning operation finishes.')
    proof = {
        'intent': CONFIRMATION, 'workspace': str(root), 'checkout': requested,
        'primary': str(primary), 'common': str(common), 'admin': str(admin),
        'identities': [path_identity(item) for item in
                       (root, configured, path.parent, path, path / '.git', primary, common, admin)],
        'pointers': [(str(item), path_identity(item), item.read_text()) for item in
                     (path / '.git', admin / 'gitdir', admin / 'commondir')],
    }
    branch = git(path, 'branch', '--show-current') or 'Detached HEAD (no branch protects these commits)'
    return proof, branch


def fingerprint(proof):
    return hashlib.sha256(json.dumps(proof, sort_keys=True).encode()).hexdigest()


def execute(root, requested, *, expected=None, confirmation=None, app_pid=None, parent_stream=None):
    root = Path(root)
    result = dict(state='refused', workspace=str(root), checkout=requested,
                  repository='', branch='', reason='', token='')
    started = False
    try:
        if expected is None and confirmation is not None:
            raise ValueError('Inspection cannot confirm removal')
        if expected is not None and confirmation != CONFIRMATION:
            raise ValueError('Explicit discard-worktree confirmation required; no removal started')
        with admission(root) as root_fd, ExitStack() as locks:
            proof, branch = topology(root, requested)
            common = Path(proof['common'])
            coordination = [(name, locks.enter_context(coordination_lock(common, name)))
                            for name in COORDINATION_LOCKS]
            token = fingerprint(proof)
            result.update(repository=Path(proof['primary']).name, branch=branch)
            if retention.cancelled(app_pid, parent_stream):
                raise ValueError('Workspace operation cancelled; no removal started')
            if expected is None:
                result.update(state='eligible', token=token,
                              reason='Physical worktree verified. Explicit loss/disruption confirmation required.')
                return result
            if expected != token:
                raise ValueError('Worktree identity changed; Recheck and confirm again')
            with maintenance(root) as directory, admission(proof['admin'], exclusive=True) as admin_fd:
                fresh, branch = topology(root, requested)
                if fresh != proof:
                    raise ValueError('Worktree identity changed before removal; Recheck')
                verify_admission(root, root_fd)
                verify_admission(proof['admin'], admin_fd)
                verify_maintenance(root, directory)
                for name, fd in coordination:
                    verify_coordination_lock(common, name, fd)
                if retention.cancelled(app_pid, parent_stream):
                    raise ValueError('Workspace operation cancelled immediately before removal')
                from task_retention_worktrees import measurement_change
                locks.enter_context(measurement_change(
                    Path(requested), {'identity': proof['identities'][3]}, scheduled=False))
                started = True
                effect = subprocess.run(
                    ['git', '-C', proof['primary'], 'worktree', 'remove', '--force', '--', requested],
                    text=True, capture_output=True, timeout=60, check=False)
                if effect.returncode:
                    raise RuntimeError('Git worktree removal failed: ' + effect.stderr.strip()[:450])
                if os.path.lexists(requested) or os.path.lexists(proof['admin']):
                    raise RuntimeError('Git returned success but residual directory/registration remains')
                result.update(state='removed', branch=branch,
                              reason='Worktree removed. Branch refs, task documents and scratch preserved. '
                                     'Running processes were not stopped and may recreate files.')
    except (OSError, ValueError, RuntimeError, TypeError, subprocess.SubprocessError) as exc:
        result.update(state='failed' if started else 'refused', reason=str(exc)[:700])
        if started:
            result['reason'] += ' Reconcile Git registration and residual files before retrying.'
    return result
