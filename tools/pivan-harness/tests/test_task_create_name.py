import fcntl
import json
from pathlib import Path
import subprocess
import sys
import time

import pytest

CLI = Path(__file__).resolve().parents[1] / "cli.py"
CAPABILITY = "creator-name-capability.json"


def name(slug):
    return subprocess.run([sys.executable, str(CLI), "task-create-name", f"--slug={slug}"],
                          capture_output=True, text=True, timeout=5)


@pytest.fixture
def channel(tmp_path, monkeypatch):
    directory = tmp_path / "origin-test"
    directory.mkdir()
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(directory))
    return directory


def marker(channel, **overrides):
    return {"creatorName": 1, "origin": channel.name, "expiresAt": int(time.time()) + 600, **overrides}


def test_latest_slug_wins_same_slug_is_no_write(channel):
    with (channel / CAPABILITY).open("w") as lease:
        fcntl.flock(lease, fcntl.LOCK_EX)
        json.dump(marker(channel), lease)
        lease.flush()
        path = channel / "creator-name.json"
        assert name("a").returncode == 0
        inode = path.stat().st_ino
        assert name("a").returncode == 0
        assert path.stat().st_ino == inode
        assert name("9" * 64).returncode == 0
        assert path.stat().st_ino != inode
        assert json.loads(path.read_text()) == {"schemaVersion": 1, "origin": channel.name, "slug": "9" * 64}
        assert not list(channel.glob(".atomic-*"))
    assert name("after-revoke").returncode == 1
    assert json.loads(path.read_text())["slug"] == "9" * 64


@pytest.mark.parametrize("slug", ["", "UPPER", "-edge", "edge-", "double--hyphen", "private_value", "å", "word\n", "x" * 65])
def test_invalid_slug_never_writes_or_echoes_value(channel, slug):
    result = name(slug)
    assert result.returncode == 1
    assert result.stderr.strip() == "slug must be 1–64 lowercase letters or digits separated by optional single hyphens"
    assert not list(channel.iterdir())


@pytest.mark.parametrize("overrides", [{"origin": "origin-foreign"}, {"expiresAt": 0}, {"creatorName": 2}, {"creatorName": True}])
def test_invalid_live_binding_refuses_even_while_leased(channel, overrides):
    with (channel / CAPABILITY).open("w") as lease:
        fcntl.flock(lease, fcntl.LOCK_EX)
        json.dump(marker(channel, **overrides), lease)
        lease.flush()
        result = name("billing")
        assert result.returncode == 1
        assert result.stderr
        assert not (channel / "creator-name.json").exists()


@pytest.mark.parametrize('damage', ['busy', 'alias', 'revoke', 'replace', 'expire'])
def test_writer_or_lease_change_refuses_before_publish(channel, damage, monkeypatch):
    import runpy
    import atomic_write
    capability = channel / CAPABILITY
    writer = channel / 'creator-name-writer.lock'
    with capability.open('w') as lease, (channel / 'legacy').open('w') as legacy:
        fcntl.flock(lease, fcntl.LOCK_EX)
        json.dump(marker(channel), lease)
        lease.flush()
        if damage == 'busy':
            legacy_path = channel / 'legacy'
            legacy_path.rename(writer)
            fcntl.flock(legacy, fcntl.LOCK_EX)
        if damage == 'alias':
            writer.symlink_to(channel / 'legacy')
        publish = atomic_write.write_atomic
        def intervene(*args, **kwargs):
            if damage == 'revoke':
                fcntl.flock(lease, fcntl.LOCK_UN)
            elif damage == 'replace':
                capability.rename(channel / 'old')
                capability.write_text(json.dumps(marker(channel)))
            elif damage == 'expire':
                capability.write_text(json.dumps(marker(channel, expiresAt=0)))
            else:
                pytest.fail('competing writer admitted')
            publish(*args, **kwargs)
        monkeypatch.setattr(atomic_write, 'write_atomic', intervene)
        command = runpy.run_path(str(CLI.parent / 'runtime/agent/rh-task-create-name.py'))
        with pytest.raises(ValueError):
            command['set_slug']('updated')
        assert not (channel / 'creator-name.json').exists()


def test_missing_or_unleased_capability_cannot_name(channel, monkeypatch):
    assert name("without-capability").returncode == 1
    (channel / CAPABILITY).write_text(json.dumps(marker(channel)))
    assert name("without-lease").returncode == 1
    monkeypatch.delenv("PIVAN_TASK_CREATED_CHANNEL")
    assert name("without-channel").returncode == 1
    assert not (channel / "creator-name.json").exists()


def test_operator_wording(channel):
    with (channel / CAPABILITY).open("w") as lease:
        fcntl.flock(lease, fcntl.LOCK_EX)
        json.dump(marker(channel, origin="origin-foreign"), lease)
        lease.flush()
        assert "compatible app and runtime" in name("billing").stderr
