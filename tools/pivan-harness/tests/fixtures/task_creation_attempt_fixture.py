"""Real helper/Git interference fixture, only in the marked disposable app workspace."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def recover_attempt(command, workspace, root, env):
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    real_git = shutil.which("git")
    assert real_git and Path(real_git).is_absolute()
    shim = root / "attempt-git"
    shim.mkdir()
    wrapper = shim / "git"
    # Steal exactly the helper's stage->commit boundary. Real Git performs every
    # mutation; the hook/index guards and publisher are not mocked or disabled.
    wrapper.write_text("#!" + sys.executable + "\n" +
        "import os,subprocess,sys\nfrom pathlib import Path\n" +
        f"real={real_git!r}\nmarker=Path({str(root / 'attempt-interference')!r})\n" +
        "args=sys.argv[1:]\n" +
        "if args[:2]==['add','--'] and not marker.exists():\n" +
        "    marker.touch()\n" +
        "    subprocess.run([real,*args],check=True)\n" +
        "    subprocess.run([real,'commit','-m','Fixture external operational commit'],check=True)\n" +
        "    raise SystemExit(0)\n" +
        "os.execv(real,[real,*args])\n")
    wrapper.chmod(0o755)
    result = subprocess.run([*command, "--allow-pending"], cwd=workspace,
                            env={**env, "PATH": str(shim) + os.pathsep + env["PATH"]},
                            capture_output=True, text=True, timeout=30)
    (root / "attempt-creation.log").write_text(result.stdout + result.stderr)
    assert result.returncode == 3, result.stderr
    retained = json.loads(result.stdout)
    channel = Path(env["PIVAN_TASK_CREATED_CHANNEL"])
    assert not list(channel.glob("receipt-*.json"))
    request = retained["publication"]["requestPath"]
    task = Path(retained["task_dir"])
    original = (task / "checklist.md").read_text()
    with (task / "plan.md").open("a") as output:
        output.write("\nOriginal-attempt safe preparation survives.\n")
    reconcile = [*command[:2], "--reconcile", request, "--json"]
    pending = subprocess.run(reconcile, cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
    (root / "attempt-pending.log").write_text(pending.stdout + pending.stderr)
    assert pending.returncode == 2, pending.stderr
    known = json.loads(pending.stdout)
    assert known["task_id"] == retained["task_id"]
    assert not list(channel.glob("receipt-*.json"))
    # Simulate independently completed operational sync while automatic sync is
    # Off. Reconciliation itself must never enable it or push unknown ancestry.
    subprocess.run([real_git, "push", "origin", known["commit"] + ":main"],
                   cwd=workspace, check=True, capture_output=True)
    published = subprocess.run(reconcile, cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
    (root / "attempt-recovered.log").write_text(published.stdout + published.stderr)
    assert published.returncode == 0, published.stderr
    recovered = json.loads(published.stdout)
    assert recovered["task_id"] == retained["task_id"]
    assert recovered["commit"] == known["commit"]
    assert (task / "checklist.md").read_text() == original
    assert "Original-attempt safe preparation survives." in (task / "plan.md").read_text()
    replay = subprocess.run(reconcile, cwd=workspace, env=env, capture_output=True, text=True, timeout=30)
    assert replay.returncode == 0, replay.stderr
    assert len(list(channel.glob("receipt-*.json"))) == 1
    (root / "attempt-proof.json").write_text(json.dumps({
        "attemptId": retained["publication"]["attemptId"], "taskId": retained["task_id"],
        "requestPath": request, "commit": recovered["commit"], "originalFailure": recovered["publication"]["failure"],
        "preparationPreserved": True, "receiptCountAfterReplay": 1, "workerBeforeHandoff": 0,
        "nativeSync": "Off; independent fixture publication, not implicit enablement"}, indent=2))
    return published
