"""Stdlib-only shared observer workload for portable/native/public fixtures."""
import json
from collections import Counter

import test_rh_kanban_remote_ci as remote
from incremental_ci_jobs import job
from incremental_ci_coverage import SUPPORTED_INPUTS

mod = remote.mod
NOW = "2026-10-10T16:30:00Z"


def workload(root):
    """Four shared contracts, one distinct contract, idle and malformed neighbors."""
    saved = {}
    helper = remote.RemoteCiRegistrationTests()
    for index in range(1, 9):
        task = root / f"epics/E0005-fixture/T{index:04d}-fixture"
        task.mkdir(parents=True)
        path = task / "kanban.json"
        data = remote.canonical()
        if index <= 5:
            request = helper.make_base_request(task, required_checks=["Rust Build", "Frontend Tests (Vitest 1/3)"])
            if index == 5:
                request["repository"]["name"] = "distinct"
                request["workflow"] = {"name": "Other", "path": ".github/workflows/other.yaml", "id": None}
                request.update(targetBranch="other", targetRef="refs/heads/other", requiredSha="distinct-before")
                request["pullRequest"] = {"number": 1, "url": "https://github.com/example-org/distinct/pull/1"}
                request["requestId"] = mod.deterministic_request_id(request)
            data["remoteCi"] = {"activeRequests": [request], "runHistory": []}
        elif index == 7:
            data["remoteCi"] = {"activeRequests": [], "runHistory": []}
        path.write_text("{" if index == 8 else json.dumps(data, indent=2) + "\n")
        saved[path] = path.read_bytes()
    return saved


class Provider:
    def __init__(self, *, repaired=True):
        self.repaired = repaired
        self.calls = Counter()

    def __call__(self, args):
        self.calls[tuple(args)] += 1
        distinct = "distinct" in " ".join(args)
        repo = "example-org/distinct" if distinct else "example-org/repohub-gui"
        before, after = ("distinct-before", "distinct-after") if distinct else ("abc123", "def456")
        if args[:2] == ["run", "list"]:
            branch = args[args.index("--branch") + 1]
            return [dict(databaseId=rid, url=f"https://github.com/{repo}/actions/runs/{rid}",
                         headSha=sha, headBranch=branch, status="completed", conclusion=conclusion,
                         workflowName="Other" if distinct else "CI", createdAt=created)
                    for rid, sha, conclusion, created in ([(100, before, "failure", "2026-07-22T12:00:00Z")]
                        + ([(101, after, "success", "2026-07-22T12:05:00Z")] if self.repaired else []))]
        if args[:2] == ["run", "view"]:
            original = args[2] == "100"
            jobs = [job("Rust Build", "failure" if original or not self.repaired else "success")]
            if original:
                jobs.append(job("Frontend Tests (Vitest 1/3)"))
            return {"jobs": jobs}
        if args[0] == "api" and "/compare/" in args[1]:
            return {"status": "ahead"}
        if args[0] == "api" and "/git/trees/" in args[1]:
            files = {**SUPPORTED_INPUTS, "src/App.tsx": "same", "src-tauri/src/measurement_storage.rs":
                     "old" if before + "?" in args[1] else "new"}
            return {"truncated": False, "tree": [{"path": path, "sha": sha, "type": "blob"} for path, sha in files.items()]}
        raise AssertionError(f"unexpected provider query: {args}")


class VersionedProvider(Provider):
    attempt = 1
    updated = "2026-10-11T07:00:00Z"
    account = 7

    def __call__(self, args):
        if args == ["api", "user"]:
            self.calls[tuple(args)] += 1
            return {"id": self.account}
        if args[:1] == ["api"] and "/actions/runs/" in args[-1]:
            # Exact attempt protocol is now required for rerun-safe cache misses.
            # Keep both adverse attempts real and distinct; never answer green.
            self.calls[tuple(args)] += 1
            repo = "example-org/distinct" if "distinct" in args[-1] else "example-org/repohub-gui"
            rid = int(args[-1].split("/actions/runs/")[1].split("/")[0])
            number = int(args[-1].split("/attempts/")[1].split("/")[0])
            branch = "other" if "distinct" in repo else "main"
            name = "Other" if "distinct" in repo else "CI"
            sha = ("distinct-before" if rid == 100 else "distinct-after") if "distinct" in repo else ("abc123" if rid == 100 else "def456")
            if "/jobs?" in args[-1]:
                jobs = self.attempt_jobs(repo, rid, number)
                return {"total_count": len(jobs), "jobs": jobs}
            return dict(id=rid, run_attempt=number, repository={"full_name": repo}, workflow_id=9,
                        name=name, path=".github/workflows/other.yaml" if name == "Other" else ".github/workflows/ci.yaml",
                        head_sha=sha, head_branch=branch, event="push", status="completed",
                        conclusion="failure" if rid == 100 or not self.repaired else "success",
                        html_url=f"https://github.com/{repo}/actions/runs/{rid}",
                        created_at="2026-07-22T12:00:00Z" if rid == 100 else "2026-07-22T12:05:00Z",
                        updated_at=self.updated)
        result = super().__call__(args)
        if args[:2] == ["run", "list"]:
            for run in result:
                run.update(attempt=self.attempt, updatedAt=self.updated, workflowDatabaseId=9, event="push")
        if args[:2] == ["run", "view"]:
            repo = args[args.index("--repo") + 1]
            result["jobs"] = self.attempt_jobs(repo, int(args[2]), self.attempt)
        return result

    def attempt_jobs(self, repo, rid, number):
        original = rid == 100
        checks = [job("Rust Build", "failure" if original or not self.repaired else "success")]
        if original:
            checks.append(job("Frontend Tests (Vitest 1/3)"))
        distinct = "distinct" in repo
        for index, check in enumerate(checks):
            jid = rid * 1000 + number * 10 + index
            url = f"https://github.com/{repo}/actions/runs/{rid}/job/{jid}"
            check.update(id=jid, run_id=rid, run_attempt=number, url=url, html_url=url,
                         head_sha=("distinct-before" if original else "distinct-after") if distinct else ("abc123" if original else "def456"),
                         head_branch="other" if distinct else "main", workflow_name="Other" if distinct else "CI")
        return checks
