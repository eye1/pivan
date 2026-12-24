import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

from scripts import ci_feature_reuse as reuse
from scripts import required_ci
from scripts.tests.test_ci_path_classifier import (
    GitFixture, PROVIDER_RUNNER, ROOT, green_run, jobs, jobs_path, runs_path,
)
from scripts.tests.test_required_ci import fixture


VERDICT_RUNNER = '''import io, json, os, runpy, time
from urllib import request
time.sleep = lambda seconds: None
def response(req, timeout):
    assert req.full_url == "https://api.github.com/repos/eye1/pivan/actions/runs/42/attempts/1/jobs?per_page=100&page=1"
    assert req.get_method() == "GET" and timeout == 20
    return io.BytesIO(os.environ["FIXTURE_JOBS"].encode())
request.urlopen = response
runpy.run_path(os.environ["SCRIPT"], run_name="__main__")
'''


class TestFeatureCiReuse(GitFixture, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.head, = cls.branch("candidate", {"src/App.tsx": "new frontend", "src-tauri/src/lib.rs": "new rust"})
        cls.tree = cls.git("rev-parse", "HEAD^{tree}")
        cls.squash = cls.squash_tree(cls.tree)
        cls.git("update-index", "--chmod=+x", "src/App.tsx")
        cls.mode_squash = cls.squash_tree(cls.git("write-tree"))
        cls.git("reset", "--hard", "-q")
        cls.merge_commit = cls.git("commit-tree", cls.tree, "-p", cls.green, "-p", cls.head, "-m", "merge")
        cancelled, = cls.branch("cancelled", {"tools/pivan-harness/cli.py": "unvalidated main change"})
        cls.cancelled = cancelled
        cls.multi = cls.git("commit-tree", cls.tree, "-p", cancelled, "-m", "multi")
        cls.branch("rule", {".github/workflows/ci.yaml": "changed workflow"})
        cls.rule_squash = cls.squash_tree(cls.git("rev-parse", "HEAD^{tree}"))
        cls.git("checkout", "-q", "main")
        cls.runs, cls.checks = cls.head_paths(cls.head)
        cls.jobs = "actions/runs/204/attempts/2/jobs?per_page=20"

    @classmethod
    def squash_tree(cls, tree):
        return cls.git("commit-tree", tree, "-p", cls.green, "-m", "squash")

    @staticmethod
    def head_paths(head):
        return (f"actions/workflows/ci.yaml/runs?event=push&head_sha={head}&per_page=20",
                f"commits/{head}/check-runs?check_name=Required%20CI&filter=latest&per_page=20")

    def candidate(self, name, files):
        self.head, = self.branch(name, files)
        self.tree = self.git("rev-parse", "HEAD^{tree}")
        self.runs, self.checks = self.head_paths(self.head)
        self.git("checkout", "-q", "main")
        return self.squash_tree(self.tree)

    def evidence(self, after):
        run, attempt = 204, 2
        scope, verdict, repository, scoped = "Change scope", "Required CI", "Repository checks", "Scoped repository checks"
        names = (scope, verdict, *(name for _, members in required_ci.DEPENDENCIES.values() for name in members),
                 repository, scoped)
        completed, merged = "2026-12-18T12:53:55Z", "2026-12-18T12:55:08Z"
        rows = [dict(id=index, name=name, run_id=run, run_attempt=attempt, head_sha=self.head,
                     status="completed", conclusion="success", completed_at=completed, steps=[])
                for index, name in enumerate(names, 1)]

        def steps(*names):
            return [dict(name=name, status="completed", conclusion="success") for name in names]

        rows[0]["steps"] = steps(f"{reuse.RECEIPT_PREFIX}{self.green} {self.tree}")
        rows[2]["steps"] = steps("Fetch frontend ratchet base")
        rows[-1]["steps"] = steps("Python production dead code", "Python correctness lint")
        run_row = dict(green_run(run, self.head, head_branch="candidate", run_attempt=attempt), workflow_id=99,
                       check_suite_id=888, repository={"id": 123}, head_repository={"id": 123})
        return {runs_path(1): {"total_count": 1, "workflow_runs": [green_run(101, self.green)]},
                jobs_path(101): jobs(101, self.green), f"commits/{after}/pulls?per_page=2": [{"number": 65}],
                "pulls/65": {"number": 65, "merged": True, "merged_at": merged, "merge_commit_sha": after,
                             "base": {"sha": self.green, "ref": "main", "repo": {"id": 123}},
                             "head": {"sha": self.head, "ref": "candidate", "repo": {"id": 123}}},
                f"git/commits/{self.head}": {"sha": self.head, "tree": {"sha": self.tree}},
                "graphql": {"data": {"repository": {"object": {"oid": after, "signature": {
                    "state": "VALID", "isValid": True, "wasSignedByGitHub": True}}}}},
                self.runs: {"total_count": 1, "workflow_runs": [run_row]},
                self.jobs: {"total_count": len(rows), "jobs": rows},
                self.checks: {"total_count": 1, "check_runs": [{"name": verdict, "id": 2,
                    "check_suite": {"id": 888}, "app": {"id": 15368}, "head_sha": self.head, "status": "completed",
                    "conclusion": "success", "completed_at": completed,
                    "details_url": f"https://github.com/{reuse.REPOSITORY}/actions/runs/{run}/job/2"}]}}

    def dispatch(self, after, provider, *, ref=reuse.MAIN_REF, push=None, **overrides):
        event = {"repository": {"id": 123, "full_name": reuse.REPOSITORY}, "ref": ref, "after": after,
                 "before": self.green, "created": False, "forced": False, "deleted": False, **(push or {})}
        with tempfile.TemporaryDirectory() as tmp:
            event_path, output, summary, requests = (Path(tmp) / name for name in ("event", "output", "summary", "requests"))
            event_path.write_text(json.dumps(event))
            env = {key: value for key, value in os.environ.items() if not key.startswith("GITHUB_")}
            env.update(SCRIPT=str(ROOT / "scripts/ci_path_classifier.py"), FIXTURE_PROVIDER=json.dumps(provider),
                       FIXTURE_LOG=str(requests), FIXTURE_PREFIX=f"https://api.github.com/repos/{reuse.REPOSITORY}/",
                       AFTER=after, REF=ref, GITHUB_REPOSITORY=reuse.REPOSITORY, GITHUB_REPOSITORY_ID="123",
                       GITHUB_EVENT_NAME="push", GITHUB_REF=ref, GITHUB_SHA=after, GITHUB_RUN_ATTEMPT="1",
                       GITHUB_WORKFLOW_REF=f"{reuse.REPOSITORY}/{reuse.WORKFLOW}@{ref}",
                       GITHUB_EVENT_PATH=str(event_path), GH_TOKEN="fixture-only")
            env.update(overrides)
            self.git("checkout", "-q", "--detach", after)
            try:
                result = subprocess.run([sys.executable, "-c", PROVIDER_RUNNER, "--push", "--github-output", str(output),
                                         "--summary", str(summary)], cwd=self.root, env=env, capture_output=True,
                                        text=True, timeout=60)
            finally:
                self.git("checkout", "-q", "main")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn("fixture-only", result.stdout + result.stderr + summary.read_text())
            outputs = dict(line.split("=", 1) for line in output.read_text().splitlines())
            reason = re.search(r"^- Reason: (.*)$", summary.read_text(), re.MULTILINE)[1]
            self.assertIn(f"CI classification: {reason}\n", result.stdout)
            return outputs, summary.read_text(), requests.read_text().splitlines()

    def run_verdict(self, main_outputs, *, failed=False):
        selected = any(main_outputs[key] == "true" for key in ("node_ci", "rust_ci", "harness_ci"))
        needs, jobs = fixture([".github/workflows/ci.yaml"] if selected else ["README.md"])
        needs["classify-changes"]["outputs"] = {key: value for key, value in main_outputs.items() if value}
        for job in jobs:
            job.update(head_sha=self.squash, run_attempt=1)
        if failed:
            needs["rust-checks"]["result"] = "failure"
            next(job for job in jobs if job["name"] == "Rust Tests (2/2)")["conclusion"] = "failure"
        env = {key: value for key, value in os.environ.items() if not key.startswith("GITHUB_")}
        with tempfile.TemporaryDirectory() as tmp:
            summary = Path(tmp) / "summary"
            env.update(SCRIPT=str(ROOT / "scripts/required_ci.py"), GITHUB_REPOSITORY=reuse.REPOSITORY,
                       GH_TOKEN="fixture-only", GITHUB_EVENT_NAME="push", GITHUB_REF=reuse.MAIN_REF,
                       GITHUB_WORKFLOW_REF=f"{reuse.REPOSITORY}/{reuse.WORKFLOW}@{reuse.MAIN_REF}",
                       GITHUB_SHA=self.squash, GITHUB_RUN_ID="42", GITHUB_RUN_ATTEMPT="1",
                       GITHUB_STEP_SUMMARY=str(summary), CI_NEEDS=json.dumps(needs),
                       FIXTURE_JOBS=json.dumps({"total_count": len(jobs), "jobs": jobs}))
            result = subprocess.run([sys.executable, "-c", VERDICT_RUNNER], env=env, capture_output=True,
                                    text=True, timeout=30)
            return result, summary.read_text() if summary.exists() else ""

    def assert_domains(self, outputs, value):
        self.assertEqual([outputs[key] for key in ("full_ci", "node_ci", "rust_ci", "harness_ci")], [value] * 4)

    def test_match_reuses_all_applied_domains_and_feature_push_still_selects_them(self):
        outputs, summary, requests = self.dispatch(self.squash, self.evidence(self.squash))
        self.assert_domains(outputs, "false")
        self.assertEqual(outputs["feature_reuse"], f"{self.squash}:65:{self.head}:204:2:{self.tree}")
        _, pr, head, run, attempt, tree = outputs["feature_reuse"].split(":")
        reported = re.findall(r"PR #(\d+), head (\w+), run (\d+) attempt (\d+), tree (\w+)", summary)
        self.assertEqual(reported, [(pr, head, run, attempt, tree)])
        self.assertEqual(requests.count(self.runs), 2)
        outputs, _, requests = self.dispatch(self.head, {}, ref="refs/heads/candidate")
        self.assert_domains(outputs, "true")
        self.assertEqual(outputs["branch_merge_base"], self.green)
        self.assertEqual(outputs["checkout_tree"], self.tree)
        self.assertEqual(outputs["feature_reuse"], "none")
        self.assertEqual(requests, [])

    def test_only_ci_rules_and_dependencies_refuse_an_identical_tree(self):
        squash = self.candidate("records", {"scripts/production-file-sizes.json": "{}",
                                            "scripts/smoke_simple_kanban.py": "smoke"})
        outputs, _, _ = self.dispatch(squash, self.evidence(squash))
        self.assert_domains(outputs, "false")
        for name, path in (("selector", "scripts/harness_test_batches.py"), ("lockfile", "package-lock.json")):
            with self.subTest(case=name):
                squash = self.candidate(name, {path: "changed"})
                outputs, summary, requests = self.dispatch(squash, self.evidence(squash))
                self.assert_domains(outputs, "true")
                self.assertIn(f"validation inputs changed: {path}", summary)
                self.assertNotIn(self.runs, requests)

    def test_workflow_smoke_main_reports_reuse_or_current_required_results(self):
        outputs, _, _ = self.dispatch(self.squash, self.evidence(self.squash))
        result, summary = self.run_verdict(outputs)
        self.assertEqual(result.returncode, 0, result.stderr)
        verdict = json.loads(result.stdout)
        self.assertEqual(verdict["state"], "reused")
        self.assertEqual(verdict["reusedFeature"], {"pr": 65, "head": self.head, "run": 204, "attempt": 2, "tree": self.tree})
        self.assertCountEqual(verdict["notRun"], [name for _, names in required_ci.DEPENDENCIES.values() for name in names])
        reused = verdict["reusedFeature"]
        self.assertIn(f"https://github.com/{reuse.REPOSITORY}/actions/runs/{reused['run']}", summary)
        self.assertIn(f"`{reused['head']}`", summary)
        evidence = self.evidence(self.squash)
        evidence[self.checks]["check_runs"][0]["app"]["id"] = 20
        outputs, _, _ = self.dispatch(self.squash, evidence)
        self.assert_domains(outputs, "true")
        result, _ = self.run_verdict(outputs)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["state"], "success")
        result, summary = self.run_verdict(outputs, failed=True)
        self.assertEqual((result.returncode, result.stdout, summary), (1, "", ""))
        self.assertIn("rust-checks", result.stderr)

    def test_feature_coverage_accepts_skipped_matrix_placeholders_only_for_unselected_domains(self):
        evidence = self.evidence(self.squash)
        selection = {"node_ci": True, "rust_ci": False, "harness_ci": False}
        envelope = evidence[self.jobs]
        concrete = {*required_ci.ALWAYS_REQUIRED.values(), "Required CI", *required_ci.DEPENDENCIES["node-checks"][1]}
        active = [job for job in envelope["jobs"] if job["name"] in concrete]
        skipped = {**active[0], "name": "matrix.name", "id": 99, "conclusion": "skipped", "steps": []}
        envelope.update(total_count=len(active) + 1, jobs=[*active, skipped])
        run = evidence[self.runs]["workflow_runs"][0]
        merged = reuse.timestamp(evidence["pulls/65"]["merged_at"])
        self.assertEqual(reuse.feature_coverage(evidence.__getitem__, run, self.head, self.green, self.tree, merged, selection), 2)
        skipped["name"] = "Unexpected skipped check"
        with self.assertRaises(reuse.ReuseUnavailable):
            reuse.feature_coverage(evidence.__getitem__, run, self.head, self.green, self.tree, merged, selection)

    def test_pre_split_feature_attempt_falls_back_to_main_ci(self):
        evidence = self.evidence(self.squash)
        listing = evidence[self.jobs]
        legacy = listing["jobs"][:-2]
        legacy[0]["name"] = "Change scope / Repository checks"
        legacy[0]["steps"].extend(listing["jobs"][-1]["steps"])
        listing.update(jobs=legacy, total_count=len(legacy))
        outputs, summary, _ = self.dispatch(self.squash, evidence)
        self.assert_domains(outputs, "true")
        self.assertEqual(outputs["feature_reuse"], "none")
        self.assertIn("feature jobs did not cover the main selection", summary)

    def test_repository_checks_must_cover_the_feature_attempt(self):
        for name in ("Repository checks", "Scoped repository checks"):
            for fault in ("missing", "skipped", "failure", "cancelled"):
                with self.subTest(job=name, fault=fault):
                    evidence = self.evidence(self.squash)
                    listing = evidence[self.jobs]
                    jobs = listing["jobs"]
                    job = next(item for item in jobs if item["name"] == name)
                    if fault == "missing":
                        jobs.remove(job)
                        listing["total_count"] -= 1
                    else:
                        job["conclusion"] = fault
                    run = evidence[self.runs]["workflow_runs"][0]
                    merged = reuse.timestamp(evidence["pulls/65"]["merged_at"])
                    selection = {"node_ci": True, "rust_ci": True, "harness_ci": True}
                    with self.assertRaises(reuse.ReuseUnavailable):
                        reuse.feature_coverage(evidence.__getitem__, run, self.head, self.green, self.tree, merged, selection)

    def test_older_feature_attempt_with_extra_coordinator_falls_back_to_main_ci(self):
        evidence = self.evidence(self.squash)
        listing = evidence[self.jobs]
        listing["jobs"].append({**listing["jobs"][0], "id": 999, "name": "Harness tooling (Linux)", "steps": []})
        listing["total_count"] += 1
        outputs, summary, _ = self.dispatch(self.squash, evidence)
        self.assert_domains(outputs, "true")
        self.assertEqual(outputs["feature_reuse"], "none")
        self.assertIn("feature jobs did not cover the main selection", summary)

    def test_unproved_push_keeps_existing_main_selection(self):
        for case, after, push, env, reason in (
                ("forced", self.squash, {"forced": True}, {}, "not an ordinary"),
                ("multi", self.multi, {}, {}, "not the single new commit"),
                ("catch-up", self.multi, {"before": self.cancelled}, {}, "not the last-green main base"),
                ("merge commit", self.merge_commit, {}, {}, "not the single new commit"),
                ("mode", self.mode_squash, {}, {}, "source head tree differs"),
                ("contract", self.rule_squash, {}, {}, "validation inputs changed"),
                ("main rerun", self.squash, {}, {"GITHUB_RUN_ATTEMPT": "2"}, "not the first attempt")):
            with self.subTest(case=case):
                outputs, summary, _ = self.dispatch(after, self.evidence(after), push=push, **env)
                self.assert_domains(outputs, "true")
                self.assertEqual(outputs["feature_reuse"], "none")
                self.assertIn(reason, summary)

    def test_provider_evidence_refusals_do_not_erase_main_jobs(self):
        for case in ("direct", "ambiguous PR", "rebase signature", "wrong repo", "wrong workflow", "wrong head",
                     "ambiguous run", "pending run", "wrong attempt", "incomplete jobs", "missing job", "skipped job",
                     "missing receipt", "wrong base", "wrong tree", "missing ratchet", "missing Python analysis",
                     "wrong app", "late check",
                     "wrong check link", "provider refused"):
            with self.subTest(case=case):
                evidence = self.evidence(self.squash)
                associated = evidence[f"commits/{self.squash}/pulls?per_page=2"]
                runs = evidence[self.runs]
                run = runs["workflow_runs"][0]
                listing = evidence[self.jobs]
                check = evidence[self.checks]["check_runs"][0]
                receipt = listing["jobs"][0]["steps"][0]
                if case == "direct": associated.clear()
                elif case == "ambiguous PR": associated.append({"number": 33})
                elif case == "rebase signature": evidence["graphql"]["data"]["repository"]["object"]["signature"] = None
                elif case == "wrong repo": run["head_repository"] = {"id": 4}
                elif case == "wrong workflow": run["path"] = ".github/workflows/other.yaml"
                elif case == "wrong head": run["head_sha"] = "d" * 40
                elif case == "ambiguous run": runs.update(total_count=2, workflow_runs=[run, {**run, "id": 333}])
                elif case == "pending run": run.update(status="in_progress", conclusion=None)
                elif case == "wrong attempt": listing["jobs"][1]["run_attempt"] = 1
                elif case == "incomplete jobs": listing["total_count"] += 1
                elif case == "missing job": listing["jobs"].pop(); listing["total_count"] -= 1
                elif case == "skipped job": listing["jobs"][-1]["conclusion"] = "skipped"
                elif case == "missing receipt": receipt["conclusion"] = "skipped"
                elif case == "wrong base": receipt["name"] = f"{reuse.RECEIPT_PREFIX}{self.head} {self.tree}"
                elif case == "wrong tree": receipt["name"] = f"{reuse.RECEIPT_PREFIX}{self.green} {self.head}"
                elif case == "missing ratchet": listing["jobs"][2]["steps"].clear()
                elif case == "missing Python analysis": listing["jobs"][-1]["steps"].pop()
                elif case == "wrong app": check["app"]["id"] = 20
                elif case == "late check": check["completed_at"] = "2026-12-18T12:55:09Z"
                elif case == "wrong check link": check["details_url"] += "7"
                elif case == "provider refused": evidence[self.checks] = "provider-error"
                outputs, summary, _ = self.dispatch(self.squash, evidence)
                self.assertIn("Feature CI not reused (", summary)
                self.assertEqual(outputs["feature_reuse"], "none")
                self.assert_domains(outputs, "true")
