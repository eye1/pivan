"""Stdlib source-helper oracle for native/disposable monitoring, never live data.

Incident metadata is sanitized persisted input; all provider envelopes below are
reconstructed synthetic contracts. The source app adapter, store, provider and
reducer execute unchanged. No provider effects or Pi workers exist in this oracle.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.parse import parse_qs, unquote, urlsplit

HERE = Path(__file__).resolve().parent
HARNESS = HERE.parents[1]
sys.path[:0] = [str(HARNESS), str(HARNESS / "runtime/agent")]
import app_interface
import branch_health
from branch_health_provider import Provider

REPOSITORY = "codexa-bh/ai-garmin-trainer"
REVISION = "9f8bdb3241f813f4037cb37d5d170b2ae6d13444"
NOW = "2026-11-05T20:00:00Z"


def setup(root, task_scoped=False, correction=False, current_report=False, incremental_monitor=False, *, semantic_monitor=False):
    if type(semantic_monitor) is not bool or (semantic_monitor and any((task_scoped, correction, current_report, incremental_monitor))):
        raise ValueError("semantic_monitor must be a boolean exclusive fixture mode")
    current_report = current_report or incremental_monitor or semantic_monitor
    if not (root / ".git").exists():
        subprocess.run(["git", "init", "-q", str(root)], check=True)
    for name in ("AGENTS.md", "README.md"):
        if not (root / name).exists():
            (root / name).write_text("# Disposable protected-branch fixture\n")
    assert (root / "AGENTS.md").read_text() == "# Disposable protected-branch fixture\n", "Never adopt a live workspace"
    os.environ["PIVAN_WORKSPACE_ROOT"] = str(root)
    (root / ".agents/skills").mkdir(parents=True, exist_ok=True)
    task = root / "epics/E0007-fixture/T0280-incident"
    task.mkdir(parents=True, exist_ok=True)
    path = task / "kanban.json"
    if not path.exists():
        incident = json.loads((HERE / "protected-branch-incident.json").read_text())
        publisher = app_interface.load_domain("agent/rh-create-task-stub.py")
        publisher.write_stub_files(task.parent, {"task_id": "T0280", "task_dir": str(task), "version_dir": str(task)},
                                   "Protected branch incident fixture", "incident", "Fixture", NOW)
        config = json.loads(path.read_text())
        config.update(currentLane="Done", substate="Complete")
        config["stopConditions"] = ["no-start-fixture"]
        config["remoteCi"] = incident["remoteCi"]
        request = config["remoteCi"]["activeRequests"][0]
        request.update(epicId="E0007", epicPath=str(task.parent), taskId="T0280", taskPath=str(task),
            workflow={"name": "CI", "path": ".github/workflows/ci.yml", "id": None},
            requiredChecks=["Validate"], targetBranch="main", targetRef="e0007-t0280-catalog-model-memory-and-chat-titles",
            pullRequest={"number": 149, "url": f"https://github.com/{REPOSITORY}/pull/149"},
            registeredAt="2026-11-05T18:20:21Z")
        receipt = config["remoteCi"]["runHistory"][0]
        receipt.update(epicId="E0007", taskId="T0280", requestIds=["E0007-T0280-codexa-bh-ai-garmin-trainer-base-4dee6972502f44d0"],
            checks=[{"name": "Validate", "status": "completed", "conclusion": "success", "detailsUrl": receipt["runUrl"] + "/job/127447347779"}])
        for item in (request, receipt):
            item["repository"]["label"] = "incident-fixture"
        config["repositories"] = [{"name": "incident-fixture", "baseBranch": "main", "featureBranch": None,
            "deployTarget": None, "pullRequests": [{"number": 149, "url": f"https://github.com/{REPOSITORY}/pull/149",
            "state": "MERGED", "ci": None, "taskLink": str(task / "checklist.md")}]}]
        path.write_text(json.dumps(config, indent=2))
        (task / "checklist.md").write_text("# Task T0280 — Protected branch incident fixture\n← [epic](../INDEX.md)\n\n## Status: ✅ Done\n**Closed at:** 2026-11-05T20:00:00Z\n**Epic:** E0007-fixture\n**Task creation state:** finalized\n**Technical specification:** not applicable — synthetic fixture\n\n## Goal\nRetain receipt-less historical input without a branch alarm.\n\n## Phases\n### Phase 1 — Fixture\n- [x] Retain source-shaped evidence.\n\n## Notes\nLane/state: Done / Complete. Next action: no worker launch.\n")
        (task.parent / "epic.md").write_text("# E0007 — Protected branch monitoring fixture\n\n## Status: 🟡 In progress\n")
        (task.parent / "INDEX.md").write_text("# E0007 — Fixture\n\n| ID | Name | Status | Progress |\n| --- | --- | --- | --- |\n| [T0280](T0280-incident/checklist.md) | Protected branch incident fixture | ✅ Done | 100% |\n")
    if task_scoped or correction or current_report:
        (root / "task-scoped-fixture").write_text("synthetic task-scoped monitoring\n")
        setup_task_scoped(root, task)
    if correction or current_report:
        setup_correction(root, task, semantic_monitor=semantic_monitor)
    if current_report:
        setup_current_report(root, task)
    if incremental_monitor or semantic_monitor:
        setup_incremental_monitor(root, task, semantic_monitor=semantic_monitor)
    return task


def setup_task_scoped(root, task):
    """Fresh synthetic packets only; never rewrite originals during observation."""
    for number, repository, status, closed in [
        (281, "example/archival", "✅ Done", "2026-11-01T00:00:00Z"),
        (282, "example/unavailable", "🟡 In progress", None),
        (283, "example/not-configured", "🟡 In progress", None),
        (284, "example/unknown", "🟡 In progress", None),
    ]:
        target = task.parent / f"T{number:04d}-monitoring"
        target.mkdir(exist_ok=True)
        text = (task / "checklist.md").read_text().replace("T0280", f"T{number:04d}")
        text = text.replace("## Status: ✅ Done", f"## Status: {status}").replace("**Closed at:** 2026-11-05T20:00:00Z\n", "")
        if closed:
            text = text.replace(f"## Status: {status}", f"## Status: {status}\n**Closed at:** {closed}")
        (target / "checklist.md").write_text(text)
        config = json.loads((task / "kanban.json").read_text())
        config.pop("remoteCi", None)
        config["currentLane"] = "Done" if closed else "Coding"
        config["substate"] = "Complete" if closed else "Ready"
        config["repositories"] = [{"name": repository, "baseBranch": "main", "featureBranch": None, "deployTarget": None, "pullRequests": []}]
        (target / "kanban.json").write_text(json.dumps(config))
    record = {"repository": "example/not-configured", "base": "main", "hostedCi": False, "checks": [],
        "origin": "operator-declared", "acquiredAt": NOW, "source": "Synthetic operator explicitly configured no CI for main",
        "limitations": "Disposable test fixture, not actual repository setup"}
    (task.parent / "repos.md").write_text("```pivan-ci-expectations\n" + json.dumps({"schemaVersion": 1, "repositories": [record]}) + "\n```\n")
    # Trusted N/A intentionally exercises committed primary/main catalog admission.
    for args in (("symbolic-ref", "HEAD", "refs/heads/main"), ("add", "."),
                 ("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Synthetic monitoring fixture")):
        subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True)


def setup_correction(root, task, *, semantic_monitor=False):
    """Combined T1644 incident, only during explicit fresh fixture setup."""
    from branch_health_store import Store
    (root / "correction-fixture").write_text("synthetic protected-only correction\n")
    for number in (282, 284):
        path = task.parent / f"T{number:04d}-monitoring/checklist.md"
        path.write_text(path.read_text().replace("## Status: 🟡 In progress", "## Status: ✅ Done"))
    # Semantic native cases need both historical/ambiguous inputs, not bulk rotation.
    for number in range(1000, 1002 if semantic_monitor else 1270):
        target = task.parent / f"T{number:04d}-undated"
        target.mkdir()
        (target / "checklist.md").write_text((task / "checklist.md").read_text().replace("T0280", f"T{number:04d}").replace("**Closed at:** 2026-11-05T20:00:00Z\n", ""))
        (target / "kanban.json").write_text(json.dumps({"repositories": [{"name": "example/archival", "baseBranch": "main", "pullRequests": []}]}))
    catalog = task.parent / "repos.md"
    catalog.write_text(catalog.read_text().replace("Synthetic operator explicitly configured no CI for main", "PRIVATE_CHAT_PROVENANCE T0001 operator approval: do not display"))
    def legacy(value):
        branch_health.enroll(value, REPOSITORY)
        branch_health.enroll(value, "example/archival")
        value["repositories"]["example/archival"]["error"] = "Historical archival HTTP 404"
        for number in range(7):
            context = {"workflowId": 2, "event": "push", "ref": f"feature/legacy-{number}", "pr": None}
            key = json.dumps([2, "push", context["ref"], None], separators=(",", ":"))
            failed = {"scope": "workflow:2", "state": "failed", "revision": "c" * 40,
                "runId": 700 + number, "attempt": 1, "createdAt": "2026-11-01T00:00:00Z",
                "url": f"https://github.com/{REPOSITORY}/actions/runs/{700 + number}"}
            value["repositories"][REPOSITORY]["contexts"][key] = {"repository": REPOSITORY,
                "branch": f"push · {context['ref']}", "context": context, "current": True,
                "state": "unavailable", "revision": "c" * 40, "failures": {"workflow:2": failed},
                "outcomes": {"workflow:2": failed}, "history": []}
    Store(root).update(legacy)
    for args in (("add", "."), ("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Synthetic combined corrective fixture")):
        subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True)
    (root / "provider-state").write_text("healthy")


def setup_current_report(root, task):
    """T1652 actual rotating producer incident plus complete multi-repository report."""
    from branch_health_store import Store
    (root / "current-report-fixture").write_text("synthetic current report\n")
    mixed = task.parent / "T1000-undated/checklist.md"
    mixed.write_text(mixed.read_text().replace("## Status: ✅ Done", "## Status: ❌ Cancelled") +
                     "\n### Original proposal metadata\n**Status:** 🔵 Proposed — historical\n")
    invalid = task.parent / "T1001-undated/checklist.md"
    invalid.write_text(invalid.read_text() + "\n## Status: 🟡 In progress\n")
    for number, name in enumerate(("zulu", "alpha", "echo", "bravo"), 300):
        target = task.parent / f"T{number:04d}-report"
        target.mkdir()
        (target / "checklist.md").write_text((task / "checklist.md").read_text().replace("T0280", f"T{number:04d}").replace("## Status: ✅ Done", "## Status: 🟡 In progress").replace("**Closed at:** 2026-11-05T20:00:00Z\n", ""))
        (target / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": [{"name": f"example/report-{name}", "baseBranch": "main", "featureBranch": None, "deployTarget": None, "pullRequests": []}]}))
    def large_history(value):
        contexts = value["repositories"][REPOSITORY]["contexts"]
        for number in range(7, 196):
            context = {"workflowId": 2, "event": "push", "ref": f"feature/legacy-{number}", "pr": None}
            key = json.dumps([2, "push", context["ref"], None], separators=(",", ":"))
            contexts[key] = {"repository": REPOSITORY, "branch": context["ref"], "context": context,
                "current": True, "state": "unavailable", "revision": "c" * 40, "failures": {}, "outcomes": {}, "history": []}
    Store(root).update(large_history)
    for args in (("add", "."), ("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Synthetic complete current report")):
        subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True)


def setup_incremental_monitor(root, task, *, semantic_monitor=False):
    """Independent semantic roots or the unchanged full2340-task rotation oracle."""
    from branch_health_store import Store
    (root / 'incremental-monitor-fixture').write_text('synthetic incremental monitoring\n')
    existing = len(list(task.parent.glob('T*')))
    for number in range(0 if semantic_monitor else 2340 - existing):
        target = task.parent / f'T{3000 + number:04d}-undated'
        target.mkdir()
        (target / 'checklist.md').write_text('## Status: ✅ Done\n')
        (target / 'kanban.json').write_text('{"repositories": [{"name": "example/archival", "baseBranch": "main"}]}')
    def finite(value):
        for name in ('T0280-incident', 'T0300-report', 'T0301-report', 'T0302-report', 'T0303-report', 'T0283-monitoring'):
            branch_health.enroll(value, REPOSITORY, {'taskPath': str(task.parent / name), 'base': 'main',
                                'revision': REVISION, 'kind': 'requested-revision'})
    Store(root).update(finite)
    for args in (('add', '.'), ('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                               'commit', '-qm', 'Synthetic semantic monitor' if semantic_monitor else 'Synthetic2340-reference monitor workload')):
        subprocess.run(['git', '-C', str(root), *args], check=True, capture_output=True)


class Github:
    def __init__(self, scenario, task_scoped=False, correction=False, current_report=False):
        self.current_report = current_report
        self.reads = []
        self.correction = correction
        self.scenario = "recovered" if correction and scenario in {"healthy", "coverage"} else scenario
        self.coverage = correction and scenario == "coverage"
        self.task_scoped = task_scoped
        self.main_state = "default"
        if current_report:
            path = Path(os.environ["PIVAN_WORKSPACE_ROOT"]) / "provider-main-state"
            if path.exists():
                self.main_state = path.read_text().strip()
            assert self.main_state in {"default", "rerun", "new-run", "mixed-verdicts", "historical", "historical-rerun"}, "Unknown synthetic main scenario"

    def events(self):
        rows = [self.run("main"), self.run("release/foo")]
        if self.task_scoped:
            for index, event in enumerate(("schedule", "workflow_dispatch", "pull_request", "pull_request_target")):
                item = self.run("main")
                recovered_events = self.scenario == "recovered" or self.correction
                number = 200 + index if recovered_events else 100 + index
                item.update(id=number, event=event, name=f"CI · {event}", run_attempt=1,
                    updated_at="2026-11-05T19:35:00Z",
                    html_url=f"https://github.com/{REPOSITORY}/actions/runs/{number}",
                    conclusion="success" if recovered_events else "failure",
                    created_at="2026-11-05T19:20:00Z" if recovered_events else "2026-11-05T19:00:00Z")
                if event.startswith("pull_request"):
                    item["pull_requests"] = [{"number": 7, "url": f"https://api.github.com/repos/{REPOSITORY}/pulls/7"}]
                    if event == "pull_request":
                        item["head_branch"] = "feature/example"
                rows.append(item)
        if self.correction:
            for item in rows:
                if item["event"].startswith("pull_request"):
                    item["pull_requests"] = []
                elif item["event"] != "push":
                    item["conclusion"] = "success"
            for number in range(7):
                item = self.run("main")
                item.update(id=700 + number, head_branch=f"feature/legacy-{number}", conclusion="failure",
                    html_url=f"https://github.com/{REPOSITORY}/actions/runs/{700 + number}")
                rows.append(item)
            for number in range(40):
                item = self.run("main")
                item.update(id=900 + number, event="pull_request" if number % 2 else "pull_request_target",
                    head_branch=f"feature/pr-{number}" if number % 2 else "main",
                    pull_requests=[] if number % 2 else [{}, {}], conclusion="failure",
                    html_url=f"https://github.com/{REPOSITORY}/actions/runs/{900 + number}")
                rows.append(item)
        if self.current_report:
            for workflow in range(3, 6):
                item = self.run("main")
                item.update(id=210 + workflow, workflow_id=workflow, event="schedule", conclusion="success", run_attempt=1,
                    created_at="2026-11-05T19:00:00Z", updated_at="2026-11-05T19:35:00Z",
                    html_url=f"https://github.com/{REPOSITORY}/actions/runs/{210 + workflow}",
                    path=f".github/workflows/report-{workflow}.yml", name=f"Report {workflow}")
                rows.append(item)
        if self.current_report and self.main_state in {"historical", "historical-rerun"}:
            # Earlier-revision recovered CI plus a distinct unresolved producer.
            for number, workflow in ((80, 2), (81, 6)):
                item = self.run("main")
                item.update(id=number, workflow_id=workflow, head_sha="f" * 40,
                    run_attempt=2 if self.main_state == "historical-rerun" else 1,
                    conclusion="failure", created_at="2026-11-05T18:00:00Z",
                    updated_at="2026-11-05T18:05:00Z" if self.main_state == "historical" else "2026-11-05T18:06:00Z",
                    html_url=f"https://github.com/{REPOSITORY}/actions/runs/{number}",
                    path=".github/workflows/ci.yml" if workflow == 2 else ".github/workflows/report-6.yml")
                rows.append(item)
        if self.current_report and self.main_state == "mixed-verdicts":
            # T1662: independently failed nightly beside passed push CI at the same tip.
            # Other modes retain the original multi-link/parent-job/recovery scenarios.
            rows = [item for item in rows if item["head_branch"] != "main" or item["event"] == "push"]
            nightly = self.run("main")
            nightly.update(id=213, workflow_id=3, event="schedule", conclusion="failure", run_attempt=1,
                           html_url=f"https://github.com/{REPOSITORY}/actions/runs/213",
                           path=".github/workflows/report-3.yml", name="Nightly macOS Validation")
            rows.append(nightly)
        return rows

    def run(self, branch):
        sentinel = branch == "release/foo"
        revision = ("b" * 40 if self.scenario != "failure" else "a" * 40) if sentinel else REVISION
        conclusion = (None if self.scenario == "pending" else "success" if self.scenario == "recovered" else "failure") if sentinel else "success"
        if sentinel and self.correction and self.scenario == "failure":
            return {**Github("failure").run(branch), "id": 30, "head_sha": "d" * 40,
                "html_url": f"https://github.com/{REPOSITORY}/actions/runs/30", "created_at": "2026-11-05T19:30:00Z"}
        item = {"id": 20 if sentinel and self.scenario != "failure" else 10 if sentinel else 42084929393,
                "workflow_id": 2, "run_attempt": 1, "head_sha": revision, "head_branch": branch,
                "event": "push", "repository": {"full_name": REPOSITORY, "id": 1},
                "html_url": f"https://github.com/{REPOSITORY}/actions/runs/{20 if sentinel and self.scenario != 'failure' else 10 if sentinel else 42084929393}",
                "path": ".github/workflows/ci.yml", "name": "Custom Pipeline Factory CI" if self.current_report else "CI",
                "updated_at": "2026-11-05T19:35:00Z", "created_at":
                "2026-11-05T19:10:00Z" if sentinel and self.scenario != "failure" else "2026-11-05T19:00:00Z",
                "status": "in_progress" if conclusion is None else "completed", "conclusion": conclusion}
        if self.current_report and sentinel and self.scenario in {"recovery-pending", "recovery-passed"}:
            item.update(id=40, head_sha="e" * 40, created_at="2026-11-05T19:40:00Z",
                        updated_at="2026-11-05T19:42:00Z", status="in_progress" if self.scenario == "recovery-pending" else "completed",
                        conclusion=None if self.scenario == "recovery-pending" else "success",
                        html_url=f"https://github.com/{REPOSITORY}/actions/runs/40")
        if self.current_report and not sentinel and self.main_state == "mixed-verdicts":
            item["name"] = "CI"
        if self.current_report and not sentinel and self.main_state in {"rerun", "new-run"}:
            if self.main_state == "rerun":
                item.update(run_attempt=2, updated_at="2026-11-05T19:45:00Z")
            else:
                item.update(id=42084929394, created_at="2026-11-05T19:46:00Z", updated_at="2026-11-05T19:47:00Z",
                            html_url=f"https://github.com/{REPOSITORY}/actions/runs/42084929394")
        return item

    def job_names(self):
        return ["CPF Dead Code", "CPF Frontend Coverage", "CPF Node/Frontend", "CPF Rust/Guardrails",
                "CPF Rust Coverage", "CPF Rust Dependencies"] if self.current_report else ["Validate"]

    def jobs(self, item):
        return [{"id": item["id"] * 10 + index, "run_id": item["id"], "head_sha": item["head_sha"],
                 "run_attempt": item["run_attempt"], "head_branch": item['head_branch'],
                 "workflow_name": item['name'], "name": name, "status": item["status"],
                 "conclusion": item["conclusion"], "html_url": item["html_url"] + f"/job/{item['id'] * 10 + index}"}
                for index, name in enumerate(self.job_names())]

    def __call__(self, endpoint):
        self.reads.append(endpoint)
        if self.correction:
            root = Path(os.environ["PIVAN_WORKSPACE_ROOT"])
            with (root / "provider-reads.jsonl").open("a") as stream:
                stream.write(json.dumps(endpoint) + "\n")
        return self.query(endpoint)

    def batch(self, endpoints):
        """Exercise production grouping/partial mapping, never live transport."""
        root = Path(os.environ["PIVAN_WORKSPACE_ROOT"])
        assert (root / "AGENTS.md").read_text() == "# Disposable protected-branch fixture\n"
        with (root / "provider-batches.jsonl").open("a") as stream:
            stream.write(json.dumps(endpoints) + "\n")
        refusal = root / "provider-batch-refusal"
        refused = refusal.read_text().strip() if refusal.exists() else None
        result = {}
        for endpoint in endpoints:
            try:
                if refused and refused.startswith("manifest:"):
                    target = refused.partition(":")[2]
                    if endpoint.startswith(f"repos/{target}/actions/workflows/") and '/runs?' in endpoint:
                        raise ValueError("synthetic partial current manifest refusal")
                elif refused and endpoint.startswith(f"repos/{refused}/rules/branches/main?"):
                    raise ValueError("synthetic partial overview permission refusal")
                result[endpoint] = self(endpoint)
            except ValueError as error:
                result[endpoint] = error
        return result

    def query(self, endpoint):
        if self.scenario == "unavailable":
            raise ValueError("synthetic provider HTTP 403; retained failure is not cleared")
        if self.correction and endpoint.startswith("repos/example/report-"):
            name = "/".join(endpoint.split("/")[1:3])
            result = Github("healthy", correction=True, current_report=self.current_report).query(endpoint.replace(f"repos/{name}", f"repos/{REPOSITORY}", 1))
            result = json.loads(json.dumps(result).replace(REPOSITORY, name))
            provider_id = 10 + ("alpha", "bravo", "echo", "zulu").index(name.split("report-")[1])
            if endpoint == f"repos/{name}":
                result["id"] = provider_id
            pending = [result]
            while pending:
                item = pending.pop()
                if isinstance(item, list):
                    pending.extend(item)
                elif isinstance(item, dict):
                    if isinstance(item.get('repository'), dict):
                        item['repository']['id'] = provider_id
                    if isinstance(item.get('head_repository'), dict):
                        item['head_repository']['id'] = provider_id
                    pending.extend(item.values())
            return result
        if self.task_scoped and endpoint.startswith("repos/example/"):
            repository = endpoint.split("/")[1:3]
            name = "/".join(repository)
            if name in {"example/archival", "example/unavailable"}:
                raise ValueError("synthetic HTTP 404; not deletion or no-CI proof")
            if endpoint == f"repos/{name}":
                return {"id": 3 if name.endswith("not-configured") else 4, "full_name": name}
            if "/branches?" in endpoint:
                return [{"name": "main", "protected": True}]
            if "/rules/branches/" in endpoint:
                return []
            if "/branches/main" in endpoint:
                return {"name": "main", "protected": True, "commit": {"sha": REVISION},
                        "protection": {"required_status_checks": {"contexts": [], "checks": []}}}
            if '/actions/workflows?' in endpoint:
                return {'total_count': 0, 'workflows': []}
            if '/contents/.github/workflows?' in endpoint:
                return []
            if "/actions/runs?" in endpoint:
                return {"total_count": 0, "workflow_runs": []}
            if "/check-runs?" in endpoint:
                return {"total_count": 0, "check_runs": []}
            if "/statuses?" in endpoint:
                return []
            raise AssertionError(endpoint)
        prefix = f"repos/{REPOSITORY}"
        if endpoint == prefix:
            return {"id": 1, "full_name": REPOSITORY}
        if endpoint == prefix + "/pulls/149":
            return {"number": 149, "html_url": f"https://github.com/{REPOSITORY}/pull/149", "merged": True,
                    "merge_commit_sha": REVISION, "base": {"ref": "main", "repo": {"full_name": REPOSITORY}}}
        if "/branches?" in endpoint:
            return [{"name": branch, "protected": True} for branch in ("main", "release/foo")]
        if "/branches/" in endpoint and "/rules/" not in endpoint:
            branch = unquote(endpoint.split("/branches/")[1])
            checks = ([{"context": name, "app_id": 15368} for name in self.job_names()]
                      if self.current_report else [])
            return {"name": branch, "protected": True, "commit": {"sha": self.run(branch)["head_sha"]},
                    "protection": {"required_status_checks": {"contexts": [], "checks": checks}}}
        if "/rules/branches/" in endpoint:
            return []
        if '/actions/workflows?' in endpoint or '/contents/.github/workflows?' in endpoint:
            definitions = {}
            for item in self.events():
                workflow = item['workflow_id']
                definitions[workflow] = {'id': workflow,
                    'name': self.run('main')['name'] if workflow == 2 else 'Nightly macOS Validation' if workflow == 3 and self.main_state == 'mixed-verdicts' else f'Report {workflow}',
                    'path': '.github/workflows/ci.yml' if workflow == 2 else f'.github/workflows/report-{workflow}.yml', 'state': 'active'}
            if '/contents/' in endpoint:
                return [{'path': row['path'], 'type': 'file'} for row in definitions.values()]
            return {'total_count': len(definitions), 'workflows': list(definitions.values())}
        if "/actions/workflows/" in endpoint and "/runs?" not in endpoint:
            workflow = int(endpoint.split("/actions/workflows/")[1])
            return {"id": workflow, "name": self.run('main')['name'] if workflow == 2 else 'Nightly macOS Validation' if workflow == 3 and self.main_state == 'mixed-verdicts' else f'Report {workflow}',
                    "path": ".github/workflows/ci.yml" if workflow == 2 else f".github/workflows/report-{workflow}.yml", "state": "active"}
        if "/actions/runs?" in endpoint or "/runs?" in endpoint:
            query = parse_qs(urlsplit(endpoint).query)
            rows = [item for item in self.events() if
                    ("branch" not in query or item["head_branch"] == query["branch"][0]) and
                    ("head_sha" not in query or item["head_sha"] == query["head_sha"][0]) and
                    ("event" not in query or item["event"] == query["event"][0])]
            if "/actions/workflows/" in endpoint:
                workflow = int(endpoint.split("/actions/workflows/")[1].split("/")[0])
                rows = [item for item in rows if item["workflow_id"] == workflow]
            from branch_health_provider import instant
            for item in rows:
                item['head_repository'] = copy.deepcopy(item['repository'])
                item['run_number'] = int(instant(item['created_at'])) * 10000 + item['id'] % 10000
            rows.sort(key=lambda item: (item['created_at'], item['run_number']), reverse=True)
            if self.coverage and query.get('branch') == ['release/foo'] and '/actions/workflows/' in endpoint:
                raise ValueError('Synthetic latest protected manifest refused')
            page = int(query.get("page", [1])[0]); size = int(query.get('per_page', [100])[0])
            return {"total_count": len(rows), "workflow_runs": rows[(page - 1) * size:page * size]}
        if "/actions/runs/" in endpoint:
            number = int(endpoint.split("/actions/runs/")[1].split("/")[0])
            item = next(item for item in self.events() if item["id"] == number)
            if "/jobs?" in endpoint:
                if self.coverage and item["head_branch"] == "release/foo":
                    raise ValueError("Synthetic protected detail verification refused")
                jobs = self.jobs(item)
                return {"total_count": len(jobs), "jobs": jobs}
            return copy.deepcopy(item)
        if "/check-runs?" in endpoint:
            sha = endpoint.split("/commits/")[1].split("/")[0]
            checks = [{**job, "app": {"id": 15368, "slug": "github-actions"}}
                      for item in self.events() if item["event"] == "push" and item["head_sha"] == sha
                      and item["head_branch"] in {"main", "release/foo"}
                      for job in self.jobs(item)]
            return {"total_count": len(checks), "check_runs": checks}
        if "/statuses?" in endpoint:
            return []
        if "/compare/" in endpoint:
            older = endpoint.split("/compare/")[1].split("...")[0]
            return {"status": "ahead", "merge_base_commit": {"sha": older}}
        raise AssertionError(endpoint)


def main():
    if sys.argv[1:2] == ["--gh"]:
        root = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
        assert (root / "AGENTS.md").read_text() == "# Disposable protected-branch fixture\n"
        args = sys.argv[2:]
        assert len(args) == 2 and args[0] == "api", "Synthetic GitHub accepts read-only exact API calls; no live fallback"
        scenario = (root / "provider-state").read_text().strip() if (root / "provider-state").exists() else "failure"
        print(json.dumps(Github(scenario, (root / "task-scoped-fixture").exists(), (root / "correction-fixture").exists(), (root / "current-report-fixture").exists())(args[1])))
        return
    if len(sys.argv) > 1 and sys.argv[1] == "setup":
        modes = {"--task-scoped", "--correction", "--current-report", "--incremental-monitor", "--semantic-monitor"}
        if len(sys.argv) not in {3, 4} or any(flag not in modes for flag in sys.argv[3:]):
            raise ValueError("setup requires one disposable root and at most one known fixture mode")
        setup(Path(sys.argv[2]).resolve(), "--task-scoped" in sys.argv[3:], "--correction" in sys.argv[3:], "--current-report" in sys.argv[3:], "--incremental-monitor" in sys.argv[3:], semantic_monitor="--semantic-monitor" in sys.argv[3:])
        return
    assert sys.argv[1:] == ["app"]
    request = json.load(sys.stdin)
    if request["operation"] == "capabilities":
        print(json.dumps(app_interface.respond(request, "source-fixture")))
        return
    root = Path(request["workspace"]).resolve()
    assert (root / "AGENTS.md").read_text() == "# Disposable protected-branch fixture\n"
    from task_ids import validate_workspace_ids
    validate_workspace_ids(root)
    setup(root)
    scenario = (root / "provider-state").read_text().strip() if (root / "provider-state").exists() else "failure"
    providers = []
    def provider():
        github = Github(scenario, (root / "task-scoped-fixture").exists(), (root / "correction-fixture").exists(), (root / "current-report-fixture").exists())
        providers.append(github)
        return Provider(github, batch_query=github.batch)
    branch_health.Provider = provider
    assert request['operation'] not in {'remote-ci.repair-create', 'remote-ci.repair-start'}, 'This fixture permits inspection/Cancel only, never repair publication/Start'
    actual_load = app_interface.load_domain
    def load(relative):
        module = actual_load(relative)
        if relative == 'agent/remote_ci_repair_tasks.py':
            github = Github(scenario, (root / 'task-scoped-fixture').exists(),
                            (root / 'correction-fixture').exists(), (root / 'current-report-fixture').exists())
            def inspect_query(args):
                assert len(args) == 2 and args[0] == 'api', 'Inspection fixture accepts read-only API only'
                return github(args[1])
            module.query_provider = lambda: inspect_query
        return module
    app_interface.load_domain = load
    branch_health.now_iso = lambda: (root / "provider-time").read_text().strip() if (root / "provider-time").exists() else NOW
    with (root / "native-calls.jsonl").open("a") as stream:
        stream.write(json.dumps(request["operation"]) + "\n")
    # Observe actual helper-process boundaries and existing owners, not a hand-built snapshot.
    phases = {}
    for name in ('reconcile', 'no_ci', 'observe_latest_repository'):
        original = getattr(branch_health, name)
        def timed(*args, _fn=original, _name=name, **kwargs):
            started = time.monotonic()
            try:
                return _fn(*args, **kwargs)
            finally:
                phases[_name] = phases.get(_name, 0) + time.monotonic() - started
        setattr(branch_health, name, timed)
    started = time.monotonic()
    response = app_interface.respond(request, 'source-fixture')
    endpoints = [endpoint for github in providers for endpoint in github.reads]
    modules = ('branch_health.py', 'branch_health_provider.py', 'branch_health_monitor.py', 'branch_health_events.py', 'branch_health_latest.py', 'branch_health_references.py')
    record = {'pid': os.getpid(), 'requestId': request['id'], 'operation': request['operation'], 'payload': request['payload'],
              'source': str(Path(branch_health.__file__).resolve()), 'seconds': time.monotonic() - started,
              'hashes': {name: hashlib.sha256((HARNESS / 'runtime/agent' / name).read_bytes()).hexdigest() for name in modules},
              'phases': phases, 'logicalReads': len(endpoints), 'endpoints': endpoints, 'actualHttpRequests': 0,
              'ok': response['ok']}
    if request['operation'] == 'remote-ci.observe':
        with (root / 'provider-observations.jsonl').open('a') as stream:
            stream.write(json.dumps(record) + '\n')
    print(json.dumps(response))


if __name__ == "__main__":
    main()
