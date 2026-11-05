"""Reviewed disposable workspace setup; never touch a real catalog/provider."""
import json
import subprocess


def record(repository="example/fixture", base="main", checks=None, hosted=True, origin="operator-declared"):
    return dict(repository=repository, base=base, hostedCi=hosted,
                checks=([dict(context="Required CI", appId=1)] if checks is None else checks),
                origin=origin, acquiredAt="2026-11-05T00:00:00Z", source="Explicit fixture decision",
                limitations="Controlled provider-boundary proof, not live GitHub or installed proof")


def catalog(value):
    return "# Repository catalog\n\n```pivan-ci-expectations\n" + json.dumps(dict(schemaVersion=1, repositories=[value]), indent=2) + "\n```\n"


def workspace(root, value=None):
    root.mkdir(exist_ok=True)
    task = root / "epics/E0005-fixture/T1618-fixture"
    task.mkdir(parents=True, exist_ok=True)
    (task / "checklist.md").write_text("# Fixture\n")
    (root / "AGENTS.md").write_text("# Fixture\n")
    (root / "README.md").write_text("# Fixture\n")
    (task.parent / "repos.md").write_text(catalog(value or record()))
    def git(*args):
        return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, text=True).stdout.strip()
    git("init", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    git("add", ".")
    git("commit", "-m", "reviewed fixture setup")
    return task
