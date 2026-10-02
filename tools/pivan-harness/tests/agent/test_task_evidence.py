"""Public durable journal tests: real commands and commits, no native channel."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(RUNTIME))
from test_checklist_checkpoint import task, checkpoint, bytes_pair

CLI = RUNTIME.parents[1] / "cli.py"


def invoke(folder, *args):
    return subprocess.run([sys.executable, str(CLI), "--workspace", str(folder.parents[2]), "task-evidence", *args[:1], str(folder), *args[1:]],
                          capture_output=True, text=True, timeout=30,
                          env={k: v for k, v in os.environ.items() if k not in ("PIVAN_TASK_PATH", "PIVAN_TASK_START_CHANNEL", "PI_SESSION_FILE")})


def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=True).stdout.strip()


@pytest.fixture
def fixture(tmp_path, task):
    folder = task
    metadata = json.loads((folder / "kanban.json").read_text())
    metadata.update(schemaVersion=3, phaseDeclaredAt=None, substate="Working",
                    localValidation={"version": 2, "legacyFailure": None, "requirements": [], "observations": []})
    repo = tmp_path / "source"
    repo.mkdir()
    git(repo, "init", "-b", "main")
    git(repo, "config", "user.email", "fixture@example.com")
    git(repo, "config", "user.name", "Fixture")
    (repo / "source.txt").write_text("source\n")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "source")
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
    metadata["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}]
    (folder / "kanban.json").write_text(json.dumps(metadata))
    scratch = tmp_path / "tmp/E9999/T0999"
    (scratch / "source-worktrees").mkdir(parents=True)
    (scratch / "source-worktrees/fixture").symlink_to(repo, target_is_directory=True)
    return folder, repo, scratch


def run(fixture, kind, code="print('real check')", **options):
    folder, _, _ = fixture
    return invoke(folder, "run", "--repository", "fixture", "--kind", kind,
                  *sum((["--" + k, str(v)] for k, v in options.items()), []), "--", sys.executable, "-c", code)


def assess(fixture):
    result = invoke(fixture[0], "assess", "--json")
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_disposable_smoke_git_failure_retains_original_diagnostic(monkeypatch, tmp_path):
    import runpy
    driver = runpy.run_path(str(Path(__file__).resolve().parents[1] / "fixtures/task_evidence_rpc_driver.py"))
    def failed(*args, **kwargs):
        raise subprocess.CalledProcessError(128, args[0], stderr="fatal: fixture diagnostic\n")
    monkeypatch.setattr(subprocess, "run", failed)
    with pytest.raises(RuntimeError, match=r"Fixture git commit failed \(128\): fatal: fixture diagnostic"):
        driver["git"](tmp_path, "commit", "-am", "fixture")


def test_public_run_survives_session_replacement_and_smoke_failure(fixture):
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    assert run(fixture, "focused").returncode == 0
    assert assess(fixture)["blocked"] is False
    folder, _, _ = fixture
    data = json.loads((folder / "kanban.json").read_text())
    history = data["localValidation"]["observations"][:]
    data["scheduler"].update(runId="new-run", piSession="new-rpc", piSessionPath="/new-session", runState="failed")
    (folder / "kanban.json").write_text(json.dumps(data))
    assert assess(fixture)["blocked"] is False
    assert run(fixture, "smoke", "raise SystemExit(1)").returncode == 1
    projection = assess(fixture)
    assert projection["purposes"][0]["status"] == "passed"
    assert projection["purposes"][1]["status"] == "failed"
    assert json.loads((folder / "kanban.json").read_text())["localValidation"]["observations"][:len(history)] == history


def test_failed_durable_observation_survives_factual_checkpoint_and_stale_refusal(fixture, monkeypatch):
    monkeypatch.delenv('PI_SESSION_FILE', raising=False)
    monkeypatch.delenv('PIVAN_TASK_PATH', raising=False)
    assert run(fixture, 'focused', 'raise SystemExit(1)').returncode == 1
    folder, _, _ = fixture
    path = folder / 'kanban.json'
    data = json.loads(path.read_text())
    data['scheduler']['runState'] = 'failed'
    path.write_text(json.dumps(data))
    checkpoint(folder)
    actual = json.loads(path.read_text())
    assert actual['scheduler']['runState'] == 'failed'
    assert actual['localValidation'] == data['localValidation']
    assert assess(fixture)['blocked']
    before = bytes_pair(folder)
    with pytest.raises(ValueError, match='expected-kanban'):
        checkpoint(folder, expected_kanban_sha256='stale')
    assert bytes_pair(folder) == before


def test_focused_failure_requires_later_final_but_success_is_not_required(fixture):
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    assert run(fixture, "focused", "raise SystemExit(2)").returncode == 1
    assert assess(fixture)["blocked"]
    assert run(fixture, "focused").returncode == 0
    assert assess(fixture)["blocked"]  # A diagnostic green cannot clear the preceding failure.
    assert run(fixture, "final-validation", "print('different adequate command')").returncode == 0
    assert not assess(fixture)["blocked"]


def test_record_truthful_report_and_refuse_provenance_forgery(fixture):
    folder, repo, scratch = fixture
    log = scratch / "shell.log"
    command = [sys.executable, "-c", "print('shell evidence')"]
    with log.open("w") as out:
        result = subprocess.run(command, cwd=repo, stdout=out, check=True)
    report = scratch / "report.json"
    data = {"revision": git(repo, "rev-parse", "HEAD"), "logPath": str(log), "outcome": "passed", "argv": command}
    report.write_text(json.dumps(data))
    result = invoke(folder, "record", "--repository", "fixture", "--kind", "final-validation", "--report-file", str(report))
    assert result.returncode == 0, result.stderr
    obs = json.loads((folder / "kanban.json").read_text())["localValidation"]["observations"][-1]
    assert obs["provenance"] == "worker-report"
    for field in ("provenance", "sequence", "taskPath"):
        report.write_text(json.dumps({**data, field: "forged"}))
        assert invoke(folder, "record", "--repository", "fixture", "--kind", "smoke", "--report-file", str(report)).returncode != 0


def test_source_mutation_missing_smoke_and_timeout(fixture):
    assert run(fixture, "final-validation").returncode == 0
    assert assess(fixture)["blocked"]
    assert run(fixture, "smoke", "import time; time.sleep(5)", timeout=0.1).returncode == 1
    assert assess(fixture)["purposes"][1]["status"] == "incomplete"
    assert run(fixture, "smoke", "from pathlib import Path; Path('source.txt').write_text('changed')").returncode != 0
    assert assess(fixture)["blocked"]


def test_stale_duplicate_and_foreign_writes_refused(fixture):
    folder, repo, scratch = fixture
    log = scratch / "log"
    log.write_text("report\n")
    report = scratch / "report.json"
    report.write_text(json.dumps({"revision": git(repo, "rev-parse", "HEAD"), "logPath": str(log), "outcome": "passed", "argv": ["true"]}))
    args = ("record", "--repository", "fixture", "--kind", "smoke", "--report-file", str(report), "--submission", "a" * 64)
    assert invoke(folder, *args, "--expected-sequence", "9").returncode != 0
    assert invoke(folder, *args).returncode == 0
    assert invoke(folder, *args).returncode != 0
    assert invoke(folder, "record", "--repository", "foreign", "--kind", "smoke", "--report-file", str(report)).returncode != 0


def test_later_final_failure_and_changed_revision_never_select_old_green(fixture):
    folder, repo, _ = fixture
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    assert run(fixture, "final-validation", "raise SystemExit(1)").returncode == 1
    assert assess(fixture)["purposes"][0]["status"] == "failed"
    (repo / "source.txt").write_text("new source\n")
    git(repo, "commit", "-am", "change validation inputs")
    assert all(r["status"] == "stale" for r in assess(fixture)["purposes"])


def test_log_drift_redirected_log_and_cross_repository_isolation(fixture):
    folder, repo, scratch = fixture
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    data = json.loads((folder / "kanban.json").read_text())
    data["repositories"].append({**data["repositories"][0], "name": "second"})
    (scratch / "source-worktrees/second").symlink_to(repo, target_is_directory=True)
    (folder / "kanban.json").write_text(json.dumps(data))
    for kind in ("final-validation", "smoke"):
        result = invoke(folder, "run", "--repository", "second", "--kind", kind, "--", sys.executable, "-c", "print('second')")
        assert result.returncode == 0, result.stderr
    assert run(fixture, "smoke", "raise SystemExit(1)").returncode == 1
    projection = assess(fixture)
    assert [p["status"] for p in projection["purposes"] if p["repository"] == "second"] == ["passed", "passed"]
    observation = next(o for o in data["localValidation"]["observations"] if o["outcome"] == "passed")
    Path(observation["logPath"]).write_text("changed log")
    assert assess(fixture)["purposes"][0]["status"] == "unknown"
    alias = scratch / "redirected.log"
    alias.symlink_to(Path(observation["logPath"]))
    report = scratch / "redirected-report.json"
    report.write_text(json.dumps({"revision": git(repo, "rev-parse", "HEAD"), "argv": ["true"], "outcome": "passed", "logPath": str(alias)}))
    assert invoke(folder, "record", "--repository", "fixture", "--kind", "smoke", "--report-file", str(report)).returncode != 0


def test_shared_publication_and_app_result_contract(fixture):
    folder, _, _ = fixture
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    from local_validation import delivery_reasons
    from task_delivery import assess as delivery
    data = json.loads((folder / "kanban.json").read_text())
    assert not assess(fixture)["blocked"]  # local facts alone are not delivery permission
    answer = delivery(data, folder, "publication")
    assert answer["state"] != "eligible"  # no exact source/release/visual decisions
    assert delivery_reasons(data, folder) == [r["message"] for r in answer["reasons"]]
    assert delivery_reasons(data, folder, scope="merge-close") == [r["message"] for r in delivery(data, folder, "close")["reasons"]]
    assert run(fixture, "smoke", "raise SystemExit(1)").returncode == 1
    data = json.loads((folder / "kanban.json").read_text())
    assert assess(fixture)["blocked"]
    assert delivery_reasons(data, folder) == [r["message"] for r in delivery(data, folder, "publication")["reasons"]]
    request = {"version": 1, "id": "test", "operation": "task.evidence-assess", "workspace": str(folder.parents[2]), "payload": {"taskPath": str(folder)}}
    environment = {k: v for k, v in os.environ.items() if k not in ("PIVAN_TASK_PATH", "PIVAN_TASK_START_CHANNEL", "PI_SESSION_FILE")}
    response = subprocess.run([sys.executable, str(CLI), "app"], input=json.dumps(request),
                              env=environment, capture_output=True, text=True, timeout=30)
    assert response.returncode == 0, response.stderr
    result = json.loads(response.stdout)
    assert result["ok"] and result["effects"] == []
    assert result["result"] == assess(fixture)


def test_historical_journals_are_readable_but_never_adopted_or_executed(fixture):
    folder, _, _ = fixture
    data = json.loads((folder / "kanban.json").read_text())
    journal = data["localValidation"]
    journal.update(version=1, legacyFailure="f" * 64)
    (folder / "kanban.json").write_text(json.dumps(data))
    before = (folder / "kanban.json").read_bytes()
    result = run(fixture, "final-validation", "print('must not execute')")
    assert result.returncode != 0 and "must not execute" not in result.stdout
    result = invoke(folder, "run", "--repository", "fixture", "--kind", "final-validation", "--adopt-legacy", "--", sys.executable, "-c", "print('must not execute')")
    assert result.returncode != 0 and "must not execute" not in result.stdout
    assert (folder / "kanban.json").read_bytes() == before
    assert json.loads(before)["localValidation"] == journal
    assert assess(fixture)["blocked"]


def test_standalone_script_check_needs_no_invented_native_scheduler(fixture):
    folder, _, _ = fixture
    path = folder / 'kanban.json'
    metadata = json.loads(path.read_text())
    metadata['scheduler'] = None
    path.write_text(json.dumps(metadata))
    assert run(fixture, 'final-validation').returncode == 0
    assert run(fixture, 'smoke').returncode == 0
    actual = json.loads(path.read_text())
    assert actual['scheduler'] is None
    assert not assess(fixture)['blocked']
    assert all(o['provenance'] == 'helper-execution' for o in actual['localValidation']['observations'])


def test_changed_known_environment_is_not_a_pass(fixture, monkeypatch):
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    monkeypatch.setenv("NODE_ENV", "different-validation-input")
    assert all(p["status"] == "unknown" and p["code"] == "changed-environment" for p in assess(fixture)["purposes"])


def test_stop_blocks_execution_not_honest_reports(fixture):
    folder, repo, scratch = fixture
    data = json.loads((folder / "kanban.json").read_text())
    data["scheduler"]["stopRequested"] = True
    (folder / "kanban.json").write_text(json.dumps(data))
    assert run(fixture, "focused").returncode != 0
    log = scratch / "prior.log"
    log.write_text("retained prior command result\n")
    report = scratch / "prior.json"
    report.write_text(json.dumps({"argv": ["true"], "revision": git(repo, "rev-parse", "HEAD"), "logPath": str(log), "outcome": "passed"}))
    assert invoke(folder, "record", "--repository", "fixture", "--kind", "focused", "--report-file", str(report)).returncode == 0


def test_helper_cleans_descendants_even_when_parent_exits(fixture):
    _, _, scratch = fixture
    ready = scratch / "descendant-ready"
    pid_file = scratch / "descendant-pid"
    child_code = (
        "import signal,time; from pathlib import Path; "
        "signal.signal(signal.SIGTERM, signal.SIG_IGN); "
        f"Path({str(ready)!r}).write_text('ready'); time.sleep(30)"
    )
    parent_code = (
        "import subprocess,time; from pathlib import Path; "
        f"p=subprocess.Popen([{sys.executable!r}, '-c', {child_code!r}]); "
        f"Path({str(pid_file)!r}).write_text(str(p.pid)); "
        f"\nwhile not Path({str(ready)!r}).exists(): time.sleep(.02)\n"
    )
    assert run(fixture, "focused", parent_code).returncode == 0
    pid = int(pid_file.read_text())
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            break
        # A dead orphan can remain a zombie briefly until init reaps it.
        state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True, timeout=3)
        if state.stdout.strip().startswith("Z"):
            break
        time.sleep(.02)
    else:
        os.kill(pid, 9)
        pytest.fail("Owned descendant survived helper completion")


def test_writer_actor_and_foreign_task_binding_refused(fixture):
    folder, _, _ = fixture
    environment = {k: v for k, v in os.environ.items() if k not in ("PIVAN_TASK_PATH", "PIVAN_TASK_START_CHANNEL", "PI_SESSION_FILE")}
    command = [sys.executable, str(CLI), "--workspace", str(folder.parents[2]), "task-evidence", "run", str(folder),
               "--repository", "fixture", "--kind", "smoke", "--", sys.executable, "-c", "print('must not run')"]
    for binding in ({"PIVAN_TASK_PATH": str(folder.parent / "foreign")}, {"PI_SESSION_FILE": "/foreign-session"}):
        before = (folder / "kanban.json").read_bytes()
        result = subprocess.run(command, env={**environment, **binding}, capture_output=True, text=True, timeout=30)
        assert result.returncode == 2 and "writer" in result.stderr
        assert (folder / "kanban.json").read_bytes() == before


def test_corrupt_sequence_and_completion_do_not_become_passes(fixture):
    folder, _, _ = fixture
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    original = json.loads((folder / "kanban.json").read_text())
    for field, invalid in (("sequence", 19), ("executionId", "b" * 64), ("provenance", "invented-native-proof")):
        corrupted = json.loads(json.dumps(original))
        corrupted["localValidation"]["observations"][-1][field] = invalid
        (folder / "kanban.json").write_text(json.dumps(corrupted))
        assert invoke(folder, "assess", "--json").returncode == 2
    (folder / "kanban.json").write_text(json.dumps(original))
    assert not assess(fixture)["blocked"]


def test_durable_scoped_exception_is_not_a_pass_and_cannot_waive_smoke(fixture):
    from test_local_validation import validation_exception
    folder, _, _ = fixture
    assert run(fixture, "final-validation", "raise SystemExit(1)").returncode == 1
    data = json.loads((folder / "kanban.json").read_text())
    observation = data["localValidation"]["observations"][-1]
    exception = validation_exception(requirementId=observation["requirementId"],
                                     failedObservation=observation["requestId"], revision=observation["revision"],
                                     allowedScopes=["publication"])
    data["localValidation"]["exceptions"] = [exception]
    (folder / "kanban.json").write_text(json.dumps(data))
    result = assess(fixture)
    assert result["blocked"]  # Smoke remains missing.
    assert result["purposes"][0]["status"] == "excepted"
    assert run(fixture, "smoke").returncode == 0
    assert not assess(fixture)["blocked"]
    from durable_validation import assess as assess_metadata
    data = json.loads((folder / "kanban.json").read_text())
    assert assess_metadata(data, folder, scope="merge-close")["blocked"]
    data["localValidation"]["exceptions"][0]["reason"] = "source-test-failure"
    (folder / "kanban.json").write_text(json.dumps(data))
    assert invoke(folder, "assess", "--json").returncode == 2


def test_current_report_revision_and_optimistic_concurrent_writes(fixture):
    folder, repo, scratch = fixture
    log, report = scratch / "concurrent.log", scratch / "concurrent.json"
    command = [sys.executable, "-c", "print('actual report command')"]
    with log.open("w") as output:
        subprocess.run(command, cwd=repo, stdout=output, check=True)
    data = {"argv": command, "revision": "a" * 40, "logPath": str(log), "outcome": "passed"}
    report.write_text(json.dumps(data))
    args = ["record", str(folder), "--repository", "fixture", "--kind", "focused", "--report-file", str(report), "--expected-sequence", "0"]
    cli = [sys.executable, str(CLI), "--workspace", str(folder.parents[2]), "task-evidence"]
    environment = {k: v for k, v in os.environ.items() if k not in ("PIVAN_TASK_PATH", "PIVAN_TASK_START_CHANNEL", "PI_SESSION_FILE")}
    before = (folder / "kanban.json").read_bytes()
    assert subprocess.run(cli + args, env=environment, capture_output=True, timeout=30).returncode == 2
    assert (folder / "kanban.json").read_bytes() == before
    data["revision"] = git(repo, "rev-parse", "HEAD")
    report.write_text(json.dumps(data))
    children = [subprocess.Popen(cli + args, env=environment, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(2)]
    for child in children:
        child.communicate(timeout=30)
    assert sorted(child.returncode for child in children) == [0, 2]
    assert len(json.loads((folder / "kanban.json").read_text())["localValidation"]["observations"]) == 1


def test_durable_assessment_refuses_legacy_profile_claim(fixture):
    folder, _, _ = fixture
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    data = json.loads((folder / "kanban.json").read_text())
    data["schemaVersion"] = 2
    (folder / "kanban.json").write_text(json.dumps(data))
    result = invoke(folder, "assess", "--json")
    assert result.returncode == 2 and "schema-v3" in result.stderr
    from local_validation import delivery_reasons
    from task_delivery import assess as delivery
    answer = delivery(data, folder, "close")
    assert answer["state"] != "eligible" and answer["reasons"][0]["code"] == "historical-profile"
    assert delivery_reasons(data, folder) == [r["message"] for r in answer["reasons"]]


def test_public_script_evidence_replaces_check_recovery_adapters(fixture):
    folder, _, _ = fixture
    assert run(fixture, "focused").returncode == 0
    environment = {k: v for k, v in os.environ.items() if k not in ("PIVAN_TASK_PATH", "PIVAN_TASK_START_CHANNEL", "PI_SESSION_FILE")}
    base = [sys.executable, str(CLI), "--workspace", str(folder.parents[2])]
    cli = base + ["task-evidence"]
    result = subprocess.run(cli + ["run", str(folder), "--repository", "fixture", "--kind", "smoke", "--", sys.executable, "-c", "print('script child')"],
                            env=environment, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
    observation = json.loads(result.stdout)["observation"]
    assert observation["provenance"] == "helper-execution" and observation["outcome"] == "passed"
    help_result = subprocess.run(cli + ["--help"], env=environment, capture_output=True, text=True, timeout=30)
    assert help_result.returncode == 0 and "usage:" in help_result.stdout
    before = (folder / "kanban.json").read_bytes()
    for retired in ("task-check", "task-recover", "task-delivered-recover"):
        refused = subprocess.run(base + [retired, str(folder)], env=environment,
                                 capture_output=True, text=True, timeout=30)
        assert refused.returncode != 0 and "unknown command" in refused.stderr
    assert (folder / "kanban.json").read_bytes() == before
