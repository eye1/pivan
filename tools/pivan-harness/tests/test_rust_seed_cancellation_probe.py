"""Cancellation uncertainty stays pending; EPERM never authorizes seed cleanup."""
import signal
from types import SimpleNamespace

import pytest
from test_rust_worktree_cache import cache, project, create_seed


@pytest.mark.parametrize('probe', ['transient', 'permanent', 'signal-denied'])
def test_owned_shutdown_requires_absent_group_not_permission_error(monkeypatch, probe):
    calls, polls, handlers = [], [], []
    now = [0.0]
    waits = [0]

    def wait():
        waits[0] += 1
        if waits[0] == 1:
            raise KeyboardInterrupt('owned cancellation')
        return 0

    def poll():
        polls.append(True)
        return None

    def killpg(group, number):
        assert group == 12345
        calls.append(number)
        if number == signal.SIGTERM and probe == 'signal-denied':
            raise PermissionError('signal authority unavailable')
        if number == 0:
            if probe == 'permanent' or calls.count(0) == 1:
                raise PermissionError('uncertain group state')
            raise ProcessLookupError('owned group has disappeared')

    child = SimpleNamespace(pid=12345, wait=wait, poll=poll)
    def popen(argv, **kwargs):
        assert argv == ['cargo', 'build']
        assert kwargs['start_new_session'] is True
        return child

    def sleep(seconds):
        now[0] += 1.0  # deterministic deadlines; no wall-clock sleeps/time padding

    monkeypatch.setattr(cache, 'subprocess', SimpleNamespace(Popen=popen))
    monkeypatch.setattr(cache, 'os', SimpleNamespace(killpg=killpg))
    monkeypatch.setattr(cache, 'time', SimpleNamespace(monotonic=lambda: now[0], sleep=sleep))
    monkeypatch.setattr(cache, 'signal', SimpleNamespace(
        SIGINT=signal.SIGINT, SIGTERM=signal.SIGTERM, SIGHUP=signal.SIGHUP,
        SIGKILL=signal.SIGKILL, SIG_IGN=signal.SIG_IGN,
        signal=lambda *args: handlers.append(args)))
    if probe == 'transient':
        with pytest.raises(KeyboardInterrupt, match='owned cancellation'):
            cache.run_cargo(['build'], '/owned/backend')
        assert calls == [signal.SIGTERM, 0, 0]
        assert len(polls) == 2 and waits[0] == 2
    else:
        with pytest.raises(cache.UnsettledCargo):
            cache.run_cargo(['build'], '/owned/backend')
        assert waits[0] == 1  # no successful settlement/reap claim
        if probe == 'permanent':
            assert signal.SIGKILL in calls and calls.count(0) > 2
        else:
            assert calls == [signal.SIGTERM]
    assert len(handlers) == 6  # restore all original interruption handlers


def test_uncertain_shutdown_retains_stage_and_previous_seed(project, monkeypatch):
    repo, _, _ = project
    directory, owner, identity = create_seed(project)
    before = cache.inventory(directory / 'seed')
    def unsettled(*args):
        raise cache.UnsettledCargo('probe remained uncertain')
    monkeypatch.setattr(cache, 'run_cargo', unsettled)
    with pytest.raises(cache.UnsettledCargo, match='uncertain'):
        cache.build_seed(repo, None, identity, directory, owner)
    assert cache.inventory(directory / 'seed') == before
    assert (directory / 'staging' / cache.OWNER).is_file()
    with pytest.raises(cache.Refused, match='interrupted staging'):
        cache.build_seed(repo, None, identity, directory, owner)
