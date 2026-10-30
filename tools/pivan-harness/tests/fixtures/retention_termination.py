"""Source-native short-deadline smoke: only owned disposable fixture roots."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import shlex
import subprocess
import sys
import time

SOURCE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(SOURCE / "tools/pivan-harness"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/runtime/agent"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/tests/agent"))


def prepare(root, completed):
    from test_rh_kanban_remote_ci import canonical
    root.mkdir(exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("termination fixture must be fresh")
    (root / "epics/E0005-fixture").mkdir(parents=True)
    (root / "AGENTS.md").write_text("Disposable timeout fixture\n")
    (root / "README.md").write_text("Disposable timeout fixture\n")
    (root / ".gitignore").write_text("tmp/\n.test-bin/\n")
    def git(*args):
        subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True)
    git("init", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    tasks = []
    for number in (1, 2):
        task = root / f"epics/E0005-fixture/T{number:04d}-example"
        task.mkdir()
        metadata = canonical()
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        tasks.append((task, metadata))
        scratch = root / f"tmp/E0005/T{number:04d}"
        scratch.mkdir(parents=True)
        (scratch / "sentinel").write_text("disposable")
    git("add", ".")
    git("commit", "-m", "active")
    for task, metadata in tasks:
        metadata["currentLane"] = "Done"
        metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "reason": "fixture", "at":
                                    (datetime.now(timezone.utc) - timedelta(days=8)).isoformat()}]
        (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + metadata["transitions"][0]["at"] + "\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
    git("add", ".")
    git("commit", "-m", "closed")
    (root / ".test-bin").mkdir()
    adapter = root / ".test-bin/pivan-harness"
    adapter.write_text("#!/bin/sh\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(Path(__file__).resolve()))
                       + " --run " + str(completed) + " \"$@\"\n")
    adapter.chmod(0o700)


def run(completed):
    import app_interface
    from task_retention_progress import Progress
    original = Progress.stage
    def pause(self, name, resource=None):
        original(self, name, resource)
        if name == "scratch-planning" and f"T{completed + 1:04d}" in str(resource):
            # Test-only blocking stage after the real durable checkpoint. Native
            # deadline SIGKILL must preserve it without helper finally handlers.
            while True:
                time.sleep(1)
    Progress.stage = pause
    if completed == 2:
        original_load = app_interface.load_domain
        def load(relative):
            module = original_load(relative)
            if relative == "agent/task_retention.py":
                remove = module.remove_scratch
                def interrupted(*args, **kwargs):
                    remove(*args, **kwargs)
                    # Irreversible effect occurred, but no confirmed return.
                    while True:
                        time.sleep(1)
                module.remove_scratch = interrupted
            return module
        app_interface.load_domain = load
    raise SystemExit(app_interface.main(["--parent-stream"], "fixture"))


if __name__ == "__main__":
    if sys.argv[1] == "--prepare":
        prepare(Path(sys.argv[2]), int(sys.argv[3]))
    else:
        run(int(sys.argv[2]))
