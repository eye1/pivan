from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import shlex
import sys
from threading import Event

SOURCE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(SOURCE / "tools/pivan-harness"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/runtime/agent"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/tests/agent"))


def prepare(root, completed):
    from harness_kit import build_task, build_workspace, executable, git, init_repository, write_raw

    root.mkdir(exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("termination fixture must be fresh")
    epic = build_workspace(root, "E0005-fixture")
    write_raw(root / ".gitignore", "scratch.noindex/\n.test-bin/\n")
    init_repository(root, name="Fixture", email="fixture@example.invalid")
    tasks = []
    for number in (1, 2):
        tasks.append(build_task(epic / f"T{number:04d}-example", status="🟡 In progress"))
        write_raw(root / f"scratch.noindex/E0005/T{number:04d}/sentinel", "disposable")
    git(root, "add", ".")
    git(root, "commit", "-m", "active")
    for task in tasks:
        at = (datetime.now(timezone.utc) - timedelta(days=8)).isoformat(timespec="seconds")
        build_task(task, status="✅ Done", closed_at=at, items=(("x", "Fixture work complete."),), metadata={
            "transitions": [{"fromLane": "Coding", "toLane": "Done", "reason": "fixture", "at": at}],
        })
    git(root, "add", ".")
    git(root, "commit", "-m", "closed")
    adapter = executable(root / ".test-bin/pivan-harness", "exec " + shlex.quote(sys.executable) + " "
                         + shlex.quote(str(Path(__file__).resolve())) + f' --run {completed} "$@"\n')
    adapter.chmod(0o700)


def await_termination():
    ready = Path(".test-bin/retention-timeout-ready")
    pending = ready.with_suffix(".pending")
    pending.write_text(str(os.getpid()))
    pending.replace(ready)
    Event().wait()


def run(completed):
    import app_interface
    from task_retention_progress import Progress
    original = Progress.stage
    def pause(self, name, resource=None):
        original(self, name, resource)
        if name == "scratch-planning" and f"T{completed + 1:04d}" in str(resource):
            await_termination()
    Progress.stage = pause
    if completed == 2:
        original_load = app_interface.load_domain
        def load(relative):
            module = original_load(relative)
            if relative == "agent/task_retention.py":
                remove = module.remove_scratch
                def interrupted(*args, **kwargs):
                    remove(*args, **kwargs)
                    await_termination()
                module.remove_scratch = interrupted
            return module
        app_interface.load_domain = load
    raise SystemExit(app_interface.main(["--parent-stream"], "fixture"))


if __name__ == "__main__":
    if sys.argv[1] == "--prepare":
        prepare(Path(sys.argv[2]), int(sys.argv[3]))
    else:
        run(int(sys.argv[2]))
