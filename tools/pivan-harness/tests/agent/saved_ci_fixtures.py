import json

from harness_kit import build_task, build_workspace, git, init_repository, repo_catalog_data as router, saved_ci_record as record


def catalog(value):
    return json.dumps(router(ci_expectations=[value]), indent=2) + "\n"


def workspace(root, value=None):
    epic = build_workspace(root, "E0005-fixture", catalog=router(ci_expectations=[value if value is not None else record()]))
    task = build_task(epic / "T1618-fixture", status="🟡 In progress")
    (task / "kanban.json").unlink()
    init_repository(root, name="Fixture", email="fixture@example.invalid")
    git(root, "add", ".")
    git(root, "commit", "-m", "reviewed fixture setup")
    return task
