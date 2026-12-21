import fcntl
import importlib.util
import errno
import json
import os
from pathlib import Path
import shlex
import shutil
import stat
import subprocess
import sys
import time

import pytest

PACKAGE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("managed_tools", PACKAGE / "managed_tools.py")
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)


def executable(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n" + body + "\n")
    path.chmod(0o755)
    return path


def fake(path, tool="git", version="2.55.0"):
    return executable(path, f"printf '%s\\n' '{tool} version {version}'")


def managed_record(root, tool, source):
    return executable(root / "bin" / tool, tools.MARKER.decode() + "\n" +
                      tools.SOURCE_MARKER + json.dumps({"source": str(source)}) + "\nexit 99")


@pytest.mark.parametrize("tool,output,expected", [
    ("git", "git version 2.55.0", (2, 55, 0)),
    ("git", "git version 2.55.0 (Apple Git-999)", (2, 55, 0)),
    ("gh", "gh version 2.100.0 (2026-09-03)\nlink", (2, 100, 0)),
    ("git", "git version 2.55.0-rc1", None),
    ("git", "git version rubbish", None),
    ("git", "gh version 2.55.0", None),
])
def test_parser(tool, output, expected):
    assert tools.parse_version(tool, output) == expected


@pytest.mark.parametrize("tool,version,valid", [
    ("git", "2.54.9", False), ("git", "2.55.0", True), ("git", "3.0.0", True),
    ("gh", "2.97.9", False), ("gh", "2.98.0", True), ("gh", "2.100.0", True),
])
def test_minimum_boundary(tmp_path, tool, version, valid):
    binary = fake(tmp_path / tool, tool, version)
    if valid:
        assert tools.probe(tool, binary) == tuple(map(int, version.split(".")))
    else:
        with pytest.raises(tools.ToolUnavailable, match="below minimum"):
            tools.probe(tool, binary)


def test_managed_first_and_replaced_source_fallback(tmp_path):
    root = tmp_path / "managed"
    root.mkdir()
    managed = fake(tmp_path / "brew/git")
    fallback = fake(tmp_path / "fallback/git", version="2.56.0")
    old = fake(tmp_path / "old/git", version="2.24.3 (Apple Git-128)")
    managed_record(root, "git", managed)
    selection = tools.select("git", root=root, candidates=[old, fallback])
    assert selection["origin"] == "managed", selection
    assert selection["path"] == str(managed)
    fake(managed, version="2.43.0")
    selection = tools.select("git", root=root, candidates=[old, fallback])
    assert selection["origin"] == "fallback"
    assert selection["path"] == str(fallback)
    assert "2.43.0 below minimum" in selection["reason"]
    managed.unlink()
    assert tools.select("git", root=root, candidates=[fallback])["path"] == str(fallback)


@pytest.fixture
def app_git(tmp_path):
    root = tmp_path.resolve()
    directory = root / "adapter"
    directory.mkdir(mode=0o700)
    module = directory / "managed_tools.py"
    shutil.copyfile(PACKAGE / "managed_tools.py", module)
    managed = root / "managed"
    backing, fallback = root / "backing/git", root / "fallback/git"
    log = root / "probes"

    def candidate(path, label, version="2.55.0"):
        return executable(path, f'''if [ "$1" = --version ]; then
    printf '%s\\n' {label} >> {shlex.quote(str(log))}
    echo 'git version {version}'
else
    echo {label}
fi''')

    candidate(backing, "backing")
    candidate(fallback, "fallback")
    entry = managed_record(managed, "git", backing)
    env = dict(PATH=f"{fallback.parent}:/usr/bin:/bin", HOME=str(root), LC_ALL="C")

    def invoke(label="backing", *, managed_root=managed, diagnostic=False, **overrides):
        mode = (["select", "git", "--managed-root", managed_root] if diagnostic else
                ["app-git", "contributor", managed_root, "test-argument"])
        result = subprocess.run([sys.executable, "-I", "-B", module, *mode],
                                env=env | overrides, text=True, capture_output=True, timeout=15)
        assert result.returncode == 0, result.stderr
        if diagnostic:
            assert json.loads(result.stdout)["path"] == str(backing)
        else:
            assert result.stdout == label + "\n"
        return log.read_text().splitlines()

    return invoke, env, entry, backing, candidate, directory / ".git-selection"


def test_app_git_reuses_positive_probe_but_diagnostics_and_context_are_fresh(app_git):
    invoke, env, entry, _, _, cache = app_git
    assert invoke() == ["backing"]
    assert invoke() == ["backing"]
    assert invoke(diagnostic=True) == ["backing"] * 2
    assert invoke(HOME=env["HOME"] + "/other") == ["backing"] * 3
    assert invoke(PATH=env["PATH"] + ":/nonexistent") == ["backing"] * 4
    assert invoke("fallback", managed_root=entry.parent / "absent")[-1] == "fallback"
    assert invoke("fallback", managed_root=entry.parent / "absent").count("fallback") == 1
    assert invoke().count("backing") == 5
    row = json.loads(cache.read_bytes())
    row[2] = time.monotonic_ns() - tools.SELECTION_CACHE_NS
    cache.write_text(json.dumps(row))
    assert invoke().count("backing") == 6


def test_app_git_reselects_on_backing_and_entry_identity_changes(app_git):
    invoke, _, entry, backing, candidate, _ = app_git
    original = candidate(backing.with_name("first"), "first")
    replacement = candidate(backing.with_name("next"), "next")
    backing.unlink()
    backing.symlink_to(original)
    assert invoke("first") == ["first"]
    replacement_link = backing.with_name("new-link")
    replacement_link.symlink_to(replacement)
    replacement_link.rename(backing)
    assert invoke("next") == ["first", "next"]
    replacement.chmod(0o644)
    assert invoke("fallback")[-1] == "fallback"
    replacement.chmod(0o755)
    assert invoke("next")[-1] == "next"
    replacement.unlink()
    assert invoke("fallback")[-1] == "fallback"
    managed_record(entry.parents[1], "git", original)
    assert invoke("first")[-1] == "first"
    entry.unlink()
    assert invoke("fallback")[-1] == "fallback"


def test_app_git_does_not_cache_a_version_from_a_replaced_binary(app_git):
    invoke, _, _, backing, candidate, cache = app_git
    replacement = candidate(backing.with_name("old-version"), "incompatible", "2.54.9")
    executable(backing, f'''if [ "$1" = --version ]; then
    /bin/mv {shlex.quote(str(replacement))} {shlex.quote(str(backing))}
    echo 'git version 2.55.0'
else
    exit 42
fi''')
    assert invoke("fallback") == ["incompatible", "fallback"]
    assert not cache.exists()
    assert invoke("fallback")[-2:] == ["incompatible", "fallback"]


def test_app_git_ignores_corrupt_busy_or_unsafe_cache(app_git):
    invoke, _, _, _, _, cache = app_git
    assert invoke() == ["backing"]
    assert stat.S_IMODE(cache.stat().st_mode) == 0o600
    valid = cache.read_bytes()
    cache.write_bytes(b"not a cache")
    assert invoke() == ["backing"] * 2
    parent = os.open(cache.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(parent, fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert invoke() == ["backing"] * 3
    finally:
        os.close(parent)
    cache.chmod(0o644)
    assert invoke() == ["backing"] * 4
    assert stat.S_IMODE(cache.stat().st_mode) == 0o644
    cache.unlink()
    elsewhere = cache.with_name("not-the-cache")
    elsewhere.write_bytes(valid)
    cache.symlink_to(elsewhere)
    assert invoke() == ["backing"] * 5
    assert elsewhere.read_bytes() == valid
    cache.unlink()
    cache.parent.chmod(0o755)
    assert invoke() == ["backing"] * 6
    assert not cache.exists()


def test_app_git_cache_replacement_preserves_old_snapshot_on_failure(app_git, monkeypatch):
    invoke, _, _, _, _, cache = app_git
    invoke()
    original = cache.read_bytes()
    stale = cache.with_suffix(".pending")
    stale.write_bytes(b"interrupted write")
    row = json.loads(original)

    def fail(_source, _destination, **_kwargs):
        raise OSError("cache publication failed")

    with monkeypatch.context() as patch:
        patch.setattr(tools.os, "replace", fail)
        tools.selection_cache(cache, [row[0], row[1], time.monotonic_ns()])
    assert cache.read_bytes() == original
    assert not stale.exists()
    assert invoke() == ["backing"]


@pytest.mark.skipif(sys.platform != "darwin", reason="macOS ACL admission")
def test_app_git_rechecks_managed_ancestor_acl_on_warm_use(app_git):
    invoke, _, entry, _, _, _ = app_git
    assert invoke() == ["backing"]
    subprocess.run(["/bin/chmod", "+a", "everyone allow read", entry.parent], check=True)
    assert invoke("fallback") == ["backing", "fallback"]
    subprocess.run(["/bin/chmod", "-a#", "0", entry.parent], check=True)
    assert invoke() == ["backing", "fallback", "backing"]


def test_managed_acl_is_one_bounded_metadata_only_call(tmp_path, monkeypatch):
    from types import SimpleNamespace
    root = tmp_path / "managed"
    source = fake(tmp_path / "brew/git")
    record = managed_record(root, "git", source)
    calls = []
    def acl(command, **kwargs):
        calls.append((command, kwargs))
        return SimpleNamespace(stdout="safe metadata")
    monkeypatch.setattr(tools.sys, "platform", "darwin")
    monkeypatch.setattr(tools.subprocess, "run", acl)
    selection = tools.select("git", root=root, candidates=[])
    assert selection["origin"] == "managed", selection
    assert len(calls) == 1
    assert calls[0][0] == ["/bin/ls", "-lde", "--", *map(str, reversed((record, *record.parents)))]
    assert calls[0][1]["timeout"] == tools.PROBE_TIMEOUT
    assert calls[0][1]["check"] is True
    calls.clear()
    with pytest.raises(tools.ToolUnavailable):
        tools.select("git", root=tmp_path / "missing", candidates=[])
    assert calls == []
    monkeypatch.setattr(tools.subprocess, "run", lambda *a, **kw: SimpleNamespace(stdout=" 0: group:everyone allow write"))
    with pytest.raises(tools.ToolUnavailable, match="ACL requires administrator review"):
        tools.select("git", root=root, candidates=[])


def test_operator_wording(tmp_path):
    old = fake(tmp_path / "git", version="2.43.0")
    with pytest.raises(tools.ToolUnavailable, match="No compatible git >= 2.55.0"):
        tools.select("git", root=tmp_path / "absent", candidates=[old, old])
    gh = fake(tmp_path / "gh", "gh", "2.98.0")
    assert tools.select("gh", root=tmp_path / "absent", candidates=[gh])["version"] == "2.98.0"


@pytest.mark.parametrize("body", ["exit 3", "printf malformed", "sleep 20", "yes flooded"])
def test_unusable_probes_are_bounded(tmp_path, body):
    candidate = executable(tmp_path / "git", body)
    start = time.monotonic()
    with pytest.raises(tools.ToolUnavailable):
        tools.probe("git", candidate, timeout=0.15)
    assert time.monotonic() - start < 2


def test_unsafe_managed_record_and_recursive_adapters_are_not_executed(tmp_path):
    root = tmp_path / "managed"
    root.mkdir()
    marker = tmp_path / "executed"
    unsafe = executable(tmp_path / "unsafe/git", f"touch {shlex.quote(str(marker))}")
    record = managed_record(root, "git", unsafe)
    record.chmod(0o666)
    fallback = fake(tmp_path / "fallback/git")
    alias = tmp_path / "alias"
    alias.symlink_to(fallback)
    adapter = executable(tmp_path / "adapter/git", "# Pivan Git/gh adapter\nexit 99")
    result = tools.select("git", root=root, candidates=[adapter, fallback, alias])
    assert result["path"] == str(fallback)
    assert "writable managed path" in result["reason"]
    assert not marker.exists()


def test_child_adapters_preserve_node_and_gh_git_after_shell_startup_and_scrub(tmp_path):
    adapter = tmp_path / "adapter ' with spaces"
    adapter.mkdir()
    sentinels = [tmp_path / ".bash_profile", tmp_path / ".gitconfig", tmp_path / ".config/gh/hosts.yml"]
    for sentinel in sentinels:
        sentinel.parent.mkdir(parents=True, exist_ok=True)
        sentinel.write_text("# operator-owned fixture; preserve\n")
    old = fake(tmp_path / "old/git", version="2.24.3")
    git = fake(tmp_path / "compatible/git")
    node = executable(tmp_path / "old/node", "echo original-node")
    executable(tmp_path / "compatible/gh", 'if [ "$1" = --version ]; then echo "gh version 2.98.0"; else git --version; node --version; fi')
    tools.write_adapters(adapter, PACKAGE / "managed_tools.py", sys.executable, tmp_path / "absent")
    hook = tmp_path / "context"
    hook.write_text("export PATH=" + shlex.quote(str(adapter)) + ":" +
                    shlex.quote(str(old.parent)) + ":" + shlex.quote(str(git.parent)) + ':"$PATH"\n')
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env.update(BASH_ENV=str(hook), HOME=str(tmp_path), PATH="/usr/bin:/bin")
    result = subprocess.run(["/bin/bash", "-lc", "gh child; unset BASH_ENV; /bin/bash -c 'git --version; node --version'"],
                            env=env, text=True, capture_output=True, timeout=15)
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ["git version 2.55.0", "original-node"] * 2
    assert node.read_text().endswith("echo original-node\n")
    assert set(path.name for path in adapter.iterdir()) == {"git", "gh"}
    assert all(path.read_text() == "# operator-owned fixture; preserve\n" for path in sentinels)


def test_executable_publication_has_final_mode_and_utf8_content(tmp_path):
    path = tmp_path / "wrapper"
    path.touch(mode=0o600)
    tools._write_executable(path, "#!/bin/sh\n# café\n")
    assert path.read_bytes() == "#!/bin/sh\n# café\n".encode("utf-8")
    assert stat.S_IMODE(path.stat().st_mode) == 0o755
    assert list(tmp_path.iterdir()) == [path]


def test_failed_executable_publication_keeps_original_and_cleans_temp(tmp_path, monkeypatch):
    path = tmp_path / "wrapper"
    path.write_bytes(b"old")

    injected = OSError(errno.EIO, "fixture replace failure")

    def fail(_source, _destination):
        raise injected

    monkeypatch.setattr(tools.os, "replace", fail)
    with pytest.raises(OSError) as failure:
        tools._write_executable(path, "new")
    assert failure.value is injected
    assert path.read_bytes() == b"old"
    assert list(tmp_path.iterdir()) == [path]


def test_executable_publication_refuses_symlink(tmp_path):
    target = tmp_path / "other"
    target.write_bytes(b"old")
    link = tmp_path / "wrapper"
    link.symlink_to(target)
    with pytest.raises(OSError) as refused:
        tools._write_executable(link, "new")
    assert (refused.value.errno, refused.value.filename) == (errno.ELOOP, str(link))
    assert link.readlink() == target
    assert target.read_bytes() == b"old"


def test_inspection_leaves_files_unchanged(tmp_path):
    source = fake(tmp_path / "git")
    before = {str(p): (p.stat().st_mode, p.read_bytes()) for p in tmp_path.rglob("*") if p.is_file()}
    tools.select("git", root=tmp_path / "missing", candidates=[source])
    after = {str(p): (p.stat().st_mode, p.read_bytes()) for p in tmp_path.rglob("*") if p.is_file()}
    assert before == after


def test_nonexecutable_managed_entry_and_fifo_candidate_fail_closed(tmp_path, monkeypatch):
    fallback = fake(tmp_path / "fallback/git")
    backing = fake(tmp_path / "backing/git")
    root = tmp_path / "managed"
    entry = managed_record(root, "git", backing)
    entry.chmod(0o644)
    fifo = tmp_path / "fifo-git"
    os.mkfifo(fifo)
    opened_fifo = []
    real_open = os.open
    real_popen = subprocess.Popen

    def checked_open(path, flags, *args, **kwargs):
        if Path(path) == fifo:
            assert flags & os.O_NONBLOCK, "FIFO inspection must never block"
            opened_fifo.append(path)
        return real_open(path, flags, *args, **kwargs)

    def checked_popen(argv, *args, **kwargs):
        assert argv[0] not in (str(entry), str(backing), str(fifo)), "unsafe candidate executed"
        return real_popen(argv, *args, **kwargs)

    monkeypatch.setattr(os, "open", checked_open)
    monkeypatch.setattr(subprocess, "Popen", checked_popen)
    selected = tools.select("git", root=root, candidates=[fifo, fallback])
    assert selected["origin"] == "fallback"
    assert selected["path"] == str(fallback)
    assert opened_fifo, "the real FIFO must remain exercised"
