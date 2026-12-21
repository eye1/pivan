import fcntl
import json
import os
import shlex
import signal
import subprocess
import sys
import textwrap
import time
from unittest import mock

from harness_kit import (
    EPIC, HARNESS_ROOT, PUBLICATION_RACE_COMMANDS, build_task, build_workspace, channel, cli, create_stub,
    executable, git, head, held_writer, init_repo_with_remote, isolated_env, publication_race_environment,
    receipts, recorded_calls, recording_proxy, run, tool_env,
)
from checklist_goal import goal_text

TASK = f"epics/{EPIC}/T0001-new-task"


def committed_paths(ws):
    return git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()


def test_cli_publishes_stub_with_receipt_metadata_and_pinned_fast_forward(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    log = tmp_path / "git.log"
    recording_proxy(tmp_path / "bin", "git", '[ "$1" = pull ] && exit 93\nexec "$REAL_GIT" "$@"\n', log)
    executable(tmp_path / "bin/python3", "exit 88\n")
    outbox = channel(tmp_path, ws, "origin-test")
    env = tool_env(tmp_path, ws, outbox, PIVAN_HARNESS_VERSION="2.7.0-creator")
    brief = "Show the real brief before planning is complete."
    result = create_stub(ws, "--brief", brief, env=env, json_output=False)
    assert result.returncode == 0, result.stderr
    fields = dict(line.split("=", 1) for line in result.stdout.splitlines())
    assert (fields["TASK_ID"], fields["PUSH_STATUS"], fields["COMMIT"]) == ("T0001", "pushed", head(ws, "origin/main"))
    task = ws / TASK
    assert {p.name for p in task.iterdir()} == {"checklist.md", "plan.md", "trace.md", "kanban.json"}
    metadata = json.loads((task / "kanban.json").read_text())
    assert (metadata["createdWithPivanVersion"], metadata["classification"]) == (
        "2.7.0-creator", {"workType": "  Fixture change  ", "area": "Kanban & CI"})
    assert json.loads(git(ws, "show", f"origin/main:{TASK}/kanban.json").stdout) == metadata
    published_checklist = git(ws, "show", f"origin/main:{TASK}/checklist.md").stdout
    assert goal_text(published_checklist).strip() == brief
    assert "**Task creation state:** creating" in published_checklist
    assert "T0001-new-task/checklist.md" in (task.parent / "INDEX.md").read_text()
    for check in (cli(HARNESS_ROOT / "runtime/agent/rh-kanban-json-validate.py", task / "kanban.json"),
                  cli("scripts/agent/rh-checklist.py", "verify", task / "checklist.md", cwd=ws, env=env)):
        assert check.returncode == 0, check.stdout + check.stderr
    [receipt] = receipts(outbox)
    contract = json.loads((HARNESS_ROOT / "tests/fixtures/task-created-v1.json").read_text())
    assert set(receipt) == set(contract)
    assert (receipt["taskId"], receipt["eventId"], receipt["sequence"]) == ("T0001", fields["COMMIT"], 1)
    assert not list(outbox.glob("ready-*.json")) and not (ws / ".pivan").exists()
    commands = recorded_calls(log)
    assert ["fetch", "origin", "main"] in commands and ["merge", "--ff-only", head(ws, "HEAD^")] in commands


def test_cli_refusals_have_no_publication_effects(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    before = head(ws)
    conflict = ws / TASK
    no_identity = isolated_env({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                                "HOME": str(tmp_path / "home"), "XDG_CONFIG_HOME": str(tmp_path / "xdg")}, workspace=ws)
    for case in ("target-conflict", "identity"):
        if case == "target-conflict":
            conflict.write_text("local conflicting task path\n")
        else:
            conflict.unlink()
            git(ws, "config", "--unset", "user.name")
        result = create_stub(ws, env=no_identity if case == "identity" else None)
        assert result.returncode == 1 and result.stdout == "", (case, result.stdout)
        assert head(ws) == head(remote, "main") == before
        assert not (conflict.is_dir() or list(conflict.parent.glob("T*-new-task/")))
        if case == "target-conflict":
            assert conflict.read_text() == "local conflicting task path\n"


def test_invalid_brief_refuses_before_reservation_or_git(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    before = head(ws)
    outbox = channel(tmp_path, ws, "origin-invalid-brief")
    log = tmp_path / "git.log"
    recording_proxy(tmp_path / "bin", "git", 'exec "$REAL_GIT" "$@"\n', log)
    result = create_stub(ws, "--brief", "First line\nSecond line", "--allow-pending",
                         env=tool_env(tmp_path, ws, outbox))
    assert result.returncode == 1 and not result.stdout
    assert head(ws) == head(remote, "main") == before
    assert not (ws / TASK).exists() and git(ws, "status", "--porcelain").stdout == ""
    assert receipts(outbox) == [] and not log.exists()


def test_dirty_workspace_publishes_only_owned_paths_and_preserves_other_work(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    assert create_stub(ws, slug="existing-task", title="Existing Task").returncode == 0
    existing = ws / f"epics/{EPIC}/T0001-existing-task"
    checklist = existing / "checklist.md"
    checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress"))
    assert run([sys.executable, "scripts/agent/rh-sync-progress.py", EPIC, "T0001"], cwd=ws).returncode == 0
    preserved = {existing / "trace.md": "local trace noise\n", existing / "friction.md": "untracked task state\n",
                 ws / "audits/a.md": "local audit\n", ws / "epics/E8888-other/T0331-x/kanban.json": "{}\n"}
    for path, text in preserved.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    result = create_stub(ws)
    assert result.returncode == 0 and result.json["task_id"] == "T0002", result.stderr
    paths = committed_paths(ws)
    assert {"README.md", f"epics/{EPIC}/INDEX.md"} <= set(paths)
    assert all("T0002-new-task/" in path or path in ("README.md", f"epics/{EPIC}/INDEX.md") for path in paths)
    assert "🟡 In progress" in checklist.read_text()
    assert all(path.read_text() == text for path, text in preserved.items())


def test_already_published_attempt_retains_original_identity_on_its_last_attempt(tmp_path):
    for mode in ("tip", "notify-failed", "descendant", "evolved", "unrelated"):
        root = tmp_path / mode
        root.mkdir()
        ws, remote = init_repo_with_remote(root)
        env = publication_race_environment(root, ws, "tip" if mode == "notify-failed" else mode)
        if mode == "notify-failed":
            env["PIVAN_TASK_CREATED_CHANNEL"] = str(root / "missing")
        result = create_stub(ws, "--max-retries", "1", env=env)
        assert result.returncode == 0, (mode, result.stderr)
        original = (root / "attempted").read_text().strip()
        payload = result.json
        assert (payload["commit"], payload["task_id"], payload["push_status"]) == (original, "T0001", "pushed")
        assert [a["result"] for a in payload["attempts"]] == ["already-published"] and head(ws) == head(ws, "origin/main")
        assert git(ws, "rev-list", "--count", "origin/main").stdout.strip() == ("3" if (root / "other").exists() else "2")
        if mode == "notify-failed":
            assert receipts(root / "channel") == []
            continue
        assert len(list((ws / f"epics/{EPIC}").glob("T*-new-task"))) == 1
        if mode == "evolved":
            assert "remote progress" in (ws / TASK / "trace.md").read_text()
            assert not list((ws / "scripts/agent").rglob("*.pyc"))
        if mode == "unrelated":
            assert git(ws, "show", ":unrelated-staged.txt").stdout == "concurrent staged work\n"
            assert (ws / "unrelated-untracked.txt").read_text() == "untracked work\n"
            assert (ws / "scripts/agent/task_ids.py").read_text().endswith("# local work\n")
        else:
            assert git(ws, "status", "--porcelain").stdout == ""
        for repository, key in ((ws, "gc.autoDetach"), (root / "other", "maintenance.autoDetach"),
                                (remote, "receive.autogc")):
            assert not repository.exists() or git(repository, "config", "--get", key).stdout.strip() == "false"
        with mock.patch.dict(os.environ, {"PIVAN_TASK_CREATED_CHANNEL": str(root / "channel")}):
            from task_stub_files import emit_warning, notify_task_created
            notify_task_created(ws, payload, emit_warning)
        assert [(r["eventId"], r["sequence"]) for r in receipts(root / "channel")] == [(original, 1)]


def test_unlanded_remote_advance_retries_but_exhaustion_retains_original(tmp_path):
    for attempts in (1, 2):
        root = tmp_path / str(attempts)
        root.mkdir()
        ws, _ = init_repo_with_remote(root)
        result = create_stub(ws, "--max-retries", str(attempts), env=publication_race_environment(root, ws, "unlanded"))
        assert (ws / TASK / "checklist.md").is_file()
        if attempts == 1:
            assert result.returncode == 1 and head(ws) == (root / "attempted").read_text()
            assert receipts(root / "channel") == []
        else:
            assert result.returncode == 0 and len(result.json["attempts"]) == 2, result.stderr
            assert git(ws, "status", "--porcelain").stdout == ""


def test_source_cli_fetch_failure_retains_stub_without_receipt(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    env = publication_race_environment(tmp_path, ws, "fetch-failed", source_cli=True)
    result = cli(HARNESS_ROOT / "cli.py", "--workspace", ws, "create-task-stub", f"epics/{EPIC}", "new-task",
                 "--work-type", "fix", "--area", "kanban", "--title", "New Task", "--json", "--max-retries", "1",
                 cwd=ws, env=env)
    assert (ws / TASK / "checklist.md").is_file()
    assert result.returncode == 1 and receipts(tmp_path / "channel") == []


def test_race_fixture_prefilter_preserves_real_git_and_owns_process_outcomes(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    with mock.patch.object(sys, "executable", str(tmp_path / "missing interpreter")):
        env = publication_race_environment(tmp_path, ws)
    assert env["PYTHONDONTWRITEBYTECODE"] == "1"
    env.update(HOME=str(tmp_path), TMPDIR=str(tmp_path))
    wrapper = str(tmp_path / "bin/git")
    for args in (("status", "--porcelain"), ("rev-parse", "HEAD"), ("config", "--get", "missing.key"), ("not-a-command",)):
        expected, actual = run([env["REAL_GIT"], *args], cwd=ws, env=env), run([wrapper, *args], cwd=ws, env=env)
        assert (actual.returncode, actual.stdout, actual.stderr) == (expected.returncode, expected.stdout, expected.stderr)
    value = "space ' and $(not executed); value"
    assert run([wrapper, "config", "fixture.value", value], cwd=ws, env=env).returncode == 0
    assert git(ws, "config", "--get", "fixture.value").stdout.strip() == value
    for command in PUBLICATION_RACE_COMMANDS:
        result = run([wrapper, command], cwd=ws, env=env)
        assert result.returncode != 0 and "missing interpreter" in result.stderr
    assert not (tmp_path / "attempted").exists()
    child = tmp_path / "controlled git"
    executable(child, "kill -KILL $$\n")
    env.update(REAL_GIT=str(child), READY=str(tmp_path / "ready"))
    assert run([wrapper, "status"], cwd=ws, env=env).returncode == -signal.SIGKILL
    executable(child, 'printf "%s" "$$" > "$READY.partial"; mv "$READY.partial" "$READY"\nexec sleep 20\n')
    neighbor = subprocess.Popen(["sleep", "20"], start_new_session=True)
    process = subprocess.Popen([wrapper, "status"], cwd=ws, env=env, start_new_session=True)
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and not (tmp_path / "ready").exists():
            time.sleep(0.01)
        assert (tmp_path / "ready").read_text() == str(process.pid)
        os.killpg(process.pid, signal.SIGTERM)
        assert process.wait(timeout=10) == -signal.SIGTERM and neighbor.poll() is None
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=10)
        neighbor.terminate()
        neighbor.wait(timeout=10)


def contention_environment(root, ws, mode):
    recording_proxy(root / "bin", "git", textwrap.dedent('''\
        if [ "$1" = add ]; then
          if [ ! -f "$LOCK_TEST_ROOT/lock-created" ]; then
            (set -C; printf "fixture-owned\\n" > .git/index.lock) || exit 99
            touch "$LOCK_TEST_ROOT/lock-created"
          else
            rm -f .git/index.lock
            if [ "$LOCK_TEST_MODE" = concurrent ]; then "$REAL_GIT" add -- unrelated-staged.txt || exit $?; fi
          fi
        fi
        exec "$REAL_GIT" "$@"
        '''), root / "git.log")
    return tool_env(root, ws, channel(root, ws, "lock-test"), LOCK_TEST_ROOT=str(root), LOCK_TEST_MODE=mode)


def test_transient_index_lock_publishes_once_without_operator_retry(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    result = create_stub(ws, env=contention_environment(tmp_path, ws, "clear"))
    assert result.returncode == 0, result.stderr
    assert (result.json["task_id"], len(result.json["attempts"]), result.json["commit"]) == ("T0001", 1, head(ws, "origin/main"))
    assert git(ws, "rev-list", "--count", "origin/main").stdout.strip() == "2"
    assert len(receipts(tmp_path / "channel")) == 1
    assert [args[0] for args in recorded_calls(tmp_path / "git.log") if args and args[0] == "add"] == ["add", "add"]


def test_concurrent_staging_after_lock_clears_is_not_committed(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    (ws / "unrelated-staged.txt").write_text("concurrent content\n")
    result = create_stub(ws, env=contention_environment(tmp_path, ws, "concurrent"))
    assert result.returncode == 1
    assert git(ws, "show", ":unrelated-staged.txt").stdout == "concurrent content\n"
    assert git(ws, "diff", "--cached", "--name-only").stdout.strip() == "unrelated-staged.txt"
    assert not (ws / TASK).exists() and receipts(tmp_path / "channel") == []
    assert git(ws, "rev-list", "--count", "origin/main").stdout.strip() == "1"


def competing_publisher_hook(remote, marker, task_id):
    other = marker.parent / "other"
    epic = build_workspace(marker.parent / "competing-packet")
    source = build_task(epic / f"{task_id}-other-task", title="Other Task", creator="Other User")
    task = f"epics/{EPIC}/{source.name}"
    return textwrap.dedent(f"""\
        set -eu
        unset PIVAN_WORKSPACE_ROOT PIVAN_TASK_CREATED_CHANNEL
        [ -f {shlex.quote(str(marker))} ] && exit 0
        touch {shlex.quote(str(marker))}
        git clone --branch main {shlex.quote(str(remote))} {shlex.quote(str(other))} >/dev/null 2>&1
        cd {shlex.quote(str(other))}
        git config user.email test@example.com
        git config user.name 'Other User'
        cp -R {shlex.quote(str(source))} {shlex.quote(task)}
        python3 scripts/agent/rh-sync-progress.py {EPIC} {task_id} >/dev/null
        git add README.md epics/{EPIC}
        git commit -m 'task-stub({task_id}): create other-task' >/dev/null
        git push origin main >/dev/null
        exit 1
        """)


def test_remote_collision_retries_with_fresh_id_preserving_creation_metadata_and_local_work(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    executable(ws / ".git/hooks/pre-push", competing_publisher_hook(remote, tmp_path / "first-push-seen", "T0001"))
    tracked = ws / "scripts/agent/task_ids.py"
    tracked.write_text(tracked.read_text() + "# local work before retry\n")
    outbox = channel(tmp_path, ws, "origin-retry")
    brief = "Keep the task brief even when another task claims the first ID."
    result = create_stub(ws, "--max-retries", "2", "--brief", brief, env=tool_env(tmp_path, ws, outbox))
    assert result.returncode == 0, result.stderr
    payload = result.json
    assert payload["task_id"] == "T0002" and [a["task_id"] for a in payload["attempts"]] == ["T0001", "T0002"]
    assert [(r["taskId"], r["sequence"]) for r in receipts(outbox)] == [("T0002", 1)]
    remote_paths = git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout
    assert f"{EPIC}/T0001-other-task/checklist.md" in remote_paths and f"{EPIC}/T0002-new-task/checklist.md" in remote_paths
    retried = git(ws, "show", f"origin/main:epics/{EPIC}/{payload['task_id']}-new-task/checklist.md").stdout
    first = git(ws, "show", f"{payload['attempts'][0]['commit']}:{TASK}/checklist.md").stdout
    assert goal_text(first).strip() == goal_text(retried).strip() == brief
    for field in ("**Created by:**", "**Created at:**", "## Status:"):
        assert [l for l in retried.splitlines() if l.startswith(field)] == [l for l in first.splitlines() if l.startswith(field)]
    assert tracked.read_text().endswith("# local work before retry\n")
    assert "scripts/agent/task_ids.py" not in committed_paths(ws)


def test_legacy_reservation_and_receipt_holders_preserve_effect_boundary(tmp_path):
    import git_mutation_lock as locks
    from harness_kit import lock_clock_env, lock_clock_waits
    from task_stub_files import lock_path_for
    ws, remote = init_repo_with_remote(tmp_path)
    outbox = channel(tmp_path, ws, 'origin-test')
    clock = tmp_path / 'lock-clock'
    env = tool_env(tmp_path, ws, outbox, **lock_clock_env(clock))
    reservation = lock_path_for(ws / 'epics' / EPIC, ws)
    reservation.touch()
    before = head(remote, 'main')
    with held_writer(reservation):
        denied = create_stub(ws, env=env, json_output=False)
        assert denied.returncode == 1 and 'no ID reserved' in denied.stderr
        assert not (ws / TASK).exists() and head(remote, 'main') == before
        assert lock_clock_waits(clock) == []
    sequence = outbox / 'sequence.lock'
    sequence.touch()
    with held_writer(sequence):
        published = create_stub(ws, env=env)
        assert published.returncode == 0 and published.json['push_status'] == 'pushed'
        assert 'notification failed after successful push' in published.stderr
        assert 'Do not reserve or publish again' in published.stderr
        assert lock_clock_waits(clock) == [locks.COMMAND]
    assert published.json['commit'] == head(remote, 'main')
    assert head(ws, 'HEAD^') == before and not receipts(outbox)
    assert not (outbox / 'sequence').exists() and sequence.exists()


def test_concurrent_origin_publications_are_ordered(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    outbox = channel(tmp_path, ws, "origin-test")
    env = tool_env(tmp_path, ws, outbox)
    ready, release = tmp_path / "push-ready", tmp_path / "release-push"
    code = (f"import time, pathlib\npathlib.Path({str(ready)!r}).touch()\nend = time.monotonic() + 30\n"
            f"while not pathlib.Path({str(release)!r}).exists() and time.monotonic() < end: time.sleep(0.02)\n")
    executable(ws / ".git/hooks/pre-push", f"exec {shlex.quote(sys.executable)} -c {shlex.quote(code)}\n")
    args = [sys.executable, "scripts/agent/rh-create-task-stub.py", f"epics/{EPIC}"]
    spawn = lambda slug: subprocess.Popen(args + [slug, "--work-type", "fix", "--area", "kanban", "--title", slug], cwd=ws,
                                          env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    first, contender = spawn("first"), None
    try:
        deadline = time.monotonic() + 30
        while not ready.exists():
            assert first.poll() is None and time.monotonic() < deadline
            time.sleep(0.02)
        snapshot = lambda: (head(ws), git(ws, "status", "--porcelain").stdout, head(remote, "main"),
                            sorted(p.name for p in (ws / f"epics/{EPIC}").iterdir()), receipts(outbox))
        before = snapshot()
        with (ws / ".git/pivan-creation-mutation.lock").open("a") as observer:
            try:
                fcntl.flock(observer, fcntl.LOCK_EX | fcntl.LOCK_NB)
                raise AssertionError("Git mutation lock not held during push")
            except BlockingIOError:
                pass
        assert not (outbox / "publication.lock").exists()
        contender = spawn("second")
        assert snapshot() == before
    finally:
        release.touch()
        outputs = [process.communicate(timeout=45) for process in (first, contender) if process]
    assert first.returncode == 0 and contender.returncode == 0, outputs
    published = receipts(outbox)
    assert [(r["sequence"], r["taskId"]) for r in published] == [(1, "T0001"), (2, "T0002")]
    assert published[0]["commit"] == before[0].strip()
    assert git(ws, "merge-base", "--is-ancestor", published[0]["commit"], published[1]["commit"]).returncode == 0
    assert head(remote, "main") == published[1]["commit"]
