import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def installation(tmp_path):
    root = tmp_path.resolve()
    for name in ("pivan_managed_layout.sh", "pivan_git_tools_setup.sh"):
        shutil.copy2(ROOT / "installer" / name, root)
    shutil.copy2(ROOT / "tools/pivan-harness/managed_tools.py", root)
    python = root / "python/bin/python3"
    python.parent.mkdir(parents=True)
    python.write_text("#!/bin/sh\nexec " + shlex.quote(sys.executable) + ' "$@"\n')
    python.chmod(0o755)
    brew = root / "brew"
    brew_body = root / "brew.py"
    brew_body.write_text('''import os, pathlib, sys
root = pathlib.Path(os.environ['FIXTURE_ROOT'])
with (root / 'actions').open('a') as stream: stream.write(' '.join(sys.argv[1:]) + '\\n')
if sys.argv[1] == '--prefix': print(root / 'backing')
elif sys.argv[1] == 'list': print('git 2.43.0')
elif sys.argv[1] in ('upgrade', 'install'):
    if os.environ.get('FAIL_BREW'): sys.exit(9)
    target = root / 'backing/bin/git'
    target.parent.mkdir(parents=True, exist_ok=True)
    version = '2.43.0' if os.environ.get('STALE_BREW') else '2.55.0'
    target.write_text('#!/bin/sh\\necho git version ' + version + '\\n')
    target.chmod(0o755)
else: sys.exit(10)
''')
    brew.write_text("#!/bin/sh\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(brew_body)) + ' "$@"\n')
    brew.chmod(0o755)
    prefix = (ROOT / "installer/pivan_prereq_setup.sh").read_text().split('log "Pivan prerequisite setup starting')[0]
    script = root / "setup.sh"
    script.write_text(prefix + '''
brew_bin() { [ "${NO_BREW:-0}" = 1 ] || printf '%s\\n' "$FIXTURE_ROOT/brew"; }
console_user() { printf '%s\\n' fixture; }
capture_as_console_user() { /bin/bash -c "$1"; }
run_as_console_user() { /bin/bash -c "$1"; }
mv() {
  case "${FAIL_PUBLISH:-}" in
    failure) return 77 ;;
    interrupt) "$HARNESS_PYTHON_PATH" -I -B -c 'import os, signal; os.kill(os.getppid(), signal.SIGTERM)'; return 143 ;;
  esac
  command mv "$@"
}
case "$MODE" in
 install) ensure_managed_git_tool git; exit "$FAILED_ACTIONS" ;;
 verify) managed_git_summary git ;;
 dry-run) managed_git_summary git || true ;;
esac
''')
    env = {k: v for k, v in os.environ.items() if not k.startswith("PIVAN_") and k != "BASH_ENV"}
    env.update(FIXTURE_ROOT=str(root), PIVAN_MANAGED_HARNESS_PYTHON=str(python),
               PIVAN_MANAGED_GIT_TOOLS_ROOT=str(root / "managed"))
    def run(mode="install", **extra):
        return subprocess.run(["/bin/bash", str(script), "--" + mode, "--log", str(root / "log")],
                              env={**env, **extra}, text=True, capture_output=True, timeout=20)
    return root, run


def test_fresh_repeat_and_inspection(installation):
    root, run = installation
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    wrapper = root / "managed/bin/git"
    metadata = next(line.split(": ", 1)[1] for line in wrapper.read_text().splitlines()
                    if line.startswith("# Pivan Git/gh source: "))
    assert json.loads(metadata)["version"] == "2.55.0"
    record = wrapper
    before = (record.read_bytes(), wrapper.read_bytes())
    (root / "actions").unlink()
    assert run().returncode == 0
    assert "upgrade" not in (root / "actions").read_text()
    assert before == (record.read_bytes(), wrapper.read_bytes())
    (root / "actions").unlink()
    assert run("verify").returncode == 0
    assert run("dry-run").returncode == 0
    assert not (root / "actions").exists()
    assert before == (record.read_bytes(), wrapper.read_bytes())


def test_failed_upgrade_preserves_previous_entrypoint(installation):
    root, run = installation
    assert run().returncode == 0
    wrapper = root / "managed/bin/git"
    record = wrapper
    before = (record.read_bytes(), wrapper.read_bytes())
    (root / "backing/bin/git").write_text("#!/bin/sh\necho git version 2.43.0\n")
    result = run(FAIL_BREW="1")
    assert result.returncode != 0
    assert "previous entrypoint preserved" in result.stdout
    assert before == (record.read_bytes(), wrapper.read_bytes())
    assert run().returncode == 0


def test_unsafe_destination_rejected_before_brew(installation):
    root, run = installation
    outside = root / "outside"
    outside.mkdir()
    (root / "managed").symlink_to(outside)
    result = run()
    assert result.returncode != 0
    assert not (root / "actions").exists()
    assert not list(outside.iterdir())


def test_both_package_payloads_carry_the_same_policy():
    for name in ("package-unified-installer-pkg.sh", "package-prerequisite-pkg.sh"):
        script = (ROOT / "scripts" / name).read_text()
        assert 'cp installer/pivan_git_tools_setup.sh tools/pivan-harness/managed_tools.py "$INSTALL_DIR/"' in script
        assert 'cp installer/pivan_git_tools_setup.sh tools/pivan-harness/managed_tools.py "$SCRIPTS_DIR/"' in script
    assert "git-tools" in (ROOT / "installer/pivan_managed_layout.sh").read_text()


@pytest.mark.parametrize("failure", ["failure", "interrupt"])
def test_failed_or_interrupted_publication_is_atomic(installation, failure):
    root, run = installation
    assert run().returncode == 0
    wrapper = root / "managed/bin/git"
    before = wrapper.read_bytes()
    (root / "backing/bin/git").write_text("#!/bin/sh\necho git version 2.55.1\n")
    result = run(FAIL_PUBLISH=failure)
    assert result.returncode != 0, result.stdout + result.stderr
    assert wrapper.read_bytes() == before
    assert not list(wrapper.parent.glob(".git.*"))
    assert run().returncode == 0
    assert wrapper.read_bytes() != before


def test_stale_catalog_does_not_claim_repair(installation):
    root, run = installation
    result = run(STALE_BREW="1")
    assert result.returncode != 0
    assert "source still fails minimum 2.55.0" in result.stdout
    assert not (root / "managed/bin/git").exists()


def test_missing_homebrew_is_deferred_without_managed_writes(installation):
    root, run = installation
    result = run(NO_BREW="1")
    assert "DEFERRED:" in result.stdout
    assert not (root / "managed").exists()
    assert not (root / "actions").exists()


def test_installed_entrypoint_preserves_arguments_stdin_and_exit_status(installation):
    root, run = installation
    assert run().returncode == 0
    backing = root / "backing/bin/git"
    backing.write_text('#!/bin/sh\nif [ "$1" = --version ]; then echo "git version 2.55.0"; else printf "%s\\n" "$@"; cat; exit 23; fi\n')
    env = {key:value for key,value in os.environ.items() if key != "BASH_ENV" and not key.startswith("PIVAN_")}
    result = subprocess.run([str(root / "managed/bin/git"), "with spaces", "quote's", "--"],
                            input="stdin preserved\n", env=env, text=True, capture_output=True, timeout=10)
    assert result.returncode == 23, result.stderr
    assert result.stdout == "with spaces\nquote's\n--\nstdin preserved\n"
