"""Deterministic Git transport seam for isolated task publisher tests (no network)."""

import os
from pathlib import Path
import shutil
import subprocess
import sys


def main():
    root = Path(os.environ["RACE_ROOT"])
    mode = os.environ["RACE_MODE"]
    args = sys.argv[1:]
    real_git = os.environ["REAL_GIT"]

    def git(*arguments, cwd=None):
        return subprocess.run([real_git, *arguments], cwd=cwd, check=True,
                              text=True, capture_output=True).stdout.strip()

    attempted = root / "attempted"
    if args[0] == "push" and not attempted.exists():
        attempted.write_text(git("rev-parse", "HEAD"))
        if mode not in ("rejected", "unlanded", "reset-failed", "same-path", "retry-staged"):
            git(*args)
        if mode in ("descendant", "evolved", "deleted", "replaced", "readded", "symlink", "missing-row",
                    "unlanded", "reset-failed", "same-path", "retry-staged"):
            other = root / "other"
            git("clone", "--branch", "main", git("remote", "get-url", "origin"), str(other))
            # This publisher is disposable too; housekeeping cannot outlive cleanup.
            git("config", "gc.autoDetach", "false", cwd=other)
            git("config", "maintenance.autoDetach", "false", cwd=other)
            git("config", "user.name", "Other User", cwd=other)
            git("config", "user.email", "other@example.com", cwd=other)
            task = other / "epics/E9999-test-epic/T0001-new-task"
            if mode == "evolved":
                checklist = task / "checklist.md"
                checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress"))
                trace = task / "trace.md"
                trace.write_text(trace.read_text() + "\nremote progress\n")
                git("add", ".", cwd=other)
                subprocess.run([sys.executable, "scripts/agent/rh-sync-progress.py", "E9999-test-epic", "T0001"],
                               cwd=other, env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(other)},
                               check=True, capture_output=True)
            elif mode == "deleted":
                shutil.rmtree(task)
            elif mode == "replaced":
                checklist = task / "checklist.md"
                checklist.write_text(checklist.read_text().replace("**Created by:** Test User", "**Created by:** Other User"))
            elif mode == "readded":
                trace = task / "trace.md"
                saved = trace.read_text()
                trace.unlink()
                git("add", ".", cwd=other)
                git("commit", "-m", "remove original task artifact", cwd=other)
                trace.write_text(saved)
            elif mode == "symlink":
                trace = task / "trace.md"
                trace.unlink()
                trace.symlink_to("../INDEX.md")
            elif mode == "same-path":
                task.mkdir()
                (task / "checklist.md").write_text("Foreign task, same ID and slug\n")
            elif mode == "missing-row":
                index = task.parent / "INDEX.md"
                index.write_text("\n".join(line for line in index.read_text().splitlines() if "T0001" not in line) + "\n")
            (other / "remote-note.txt").write_text("remote descendant\n")
            git("add", ".", cwd=other)
            git("commit", "-m", "remote advancement", cwd=other)
            git("push", "origin", "main", cwd=other)
        if mode in ("local-edit", "local-untracked", "local-staged"):
            task = Path("epics/E9999-test-epic/T0001-new-task")
            path = task / ("new-local.txt" if mode == "local-untracked" else "trace.md")
            path.write_text("concurrent task work\n")
            if mode == "local-staged":
                git("add", str(path))
        if mode == "local-head":
            task = Path("epics/E9999-test-epic/T0001-new-task/trace.md")
            task.write_text(task.read_text() + "\nconcurrent operational progress\n")
            git("add", str(task))
            git("commit", "-m", "concurrent operational progress")
        if mode == "local-summary":
            Path("epics/E9999-test-epic/INDEX.md").write_text("concurrent summary work\n")
        if mode == "local-ignored":
            with Path(".git/info/exclude").open("a") as exclude:
                exclude.write("\n*.private\n")
            Path("epics/E9999-test-epic/T0001-new-task/note.private").write_text("concurrent ignored work\n")
        if mode in ("unrelated", "retry-staged"):
            Path("unrelated-staged.txt").write_text("concurrent staged work\n")
            git("add", "unrelated-staged.txt")
            Path("unrelated-untracked.txt").write_text("untracked work\n")
            tracked = Path("scripts/agent/task_ids.py")
            tracked.write_text(tracked.read_text() + "\n# local work\n")
        print("fixture: push result failed", file=sys.stderr)
        return 1
    if attempted.exists():
        failure = ((mode == "fetch-failed" and args[0] == "fetch") or
                   (mode == "ancestry-failed" and args[0] == "merge-base") or
                   (mode == "reset-failed" and args[:2] == ["reset", "--keep"]) or
                   (mode == "merge-failed" and args[:2] == ["merge", "--ff-only"]))
        if failure:
            print("fixture: verification/reconciliation refused", file=sys.stderr)
            return 128
    return subprocess.run([real_git, *args]).returncode


if __name__ == "__main__":
    sys.exit(main())
