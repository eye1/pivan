import copy
import itertools
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import unittest

from scripts import required_ci as ci
from scripts.ci_path_classifier import classify_paths

ROOT = Path(__file__).resolve().parents[2]
HEAD = "a" * 40


def fixture(paths):
    outputs = classify_paths(paths).as_github_outputs()
    needs = {"classify-changes": {"result": "success", "outputs": outputs}}
    jobs = [{"name": "Change scope", "status": "completed", "conclusion": "success"}]
    for dependency, (flag, names) in ci.DEPENDENCIES.items():
        result = "success" if outputs[flag] == "true" else "skipped"
        needs[dependency] = {"result": result, "outputs": {}}
        jobs.extend({"name": name, "status": "completed", "conclusion": result} for name in names)
    for dependency, name in (("repository-checks", "Repository checks"),
                             ("scoped-repository-checks", "Scoped repository checks")):
        needs[dependency] = {"result": "success", "outputs": {}}
        jobs.append({"name": name, "status": "completed", "conclusion": "success"})
    for identity, job in enumerate(jobs, 1):
        job.update(id=identity, run_id=42, run_attempt=2, head_sha=HEAD)
    return needs, jobs


def evaluate(needs, jobs):
    return ci.verdict(needs, jobs, run_id=42, attempt=2, head=HEAD)


class RequiredCiTests(unittest.TestCase):
    def test_all_domain_and_conditional_combinations(self):
        paths = ("src/App.tsx", "src-tauri/src/lib.rs", "tools/pivan-harness/cli.py",
                 "src-tauri/workspace-scaffold/AGENTS.md", "release-notes/unreleased/T1605.md")
        for choices in itertools.product((False, True), repeat=len(paths)):
            with self.subTest(choices=choices):
                needs, jobs = fixture([path for path, chosen in zip(paths, choices) if chosen] or ["README.md"])
                result = evaluate(needs, jobs)
                self.assertEqual(result["state"], "success")
                inactive = {job["name"] for job in jobs if job["conclusion"] == "skipped"}
                self.assertEqual(set(result["notApplicable"]), inactive)
        needs, jobs = fixture(["README.md"])
        needs["classify-changes"]["outputs"].update(docs_only="false", release_metadata_only="true")
        self.assertEqual(evaluate(needs, jobs)["state"], "success")

    def test_every_applicable_job_must_be_present_unambiguous_and_successful(self):
        original_needs, original_jobs = fixture([".github/workflows/ci.yaml", "release-notes/unreleased/T1605.md",
                                                 "src-tauri/workspace-scaffold/AGENTS.md"])
        for target in original_jobs:
            for fault in ("missing", "duplicate", "failure", "cancelled", "skipped", "neutral", "timed_out", "pending"):
                with self.subTest(job=target["name"], fault=fault):
                    jobs = copy.deepcopy(original_jobs)
                    job = next(item for item in jobs if item["name"] == target["name"])
                    if fault == "missing":
                        jobs.remove(job)
                    elif fault == "duplicate":
                        jobs.append({**job, "id": 1000})
                    elif fault == "pending":
                        job.update(status="in_progress", conclusion=None)
                    else:
                        job["conclusion"] = fault
                    with self.assertRaises(ci.InvalidVerdict):
                        evaluate(original_needs, jobs)

    def test_repository_checks_are_required_for_every_profile(self):
        for profile in ("source", "docs", "metadata", "reuse"):
            needs, jobs = fixture([".github/workflows/ci.yaml"] if profile == "source" else ["README.md"])
            outputs = needs["classify-changes"]["outputs"]
            if profile == "metadata":
                outputs.update(docs_only="false", release_metadata_only="true")
            if profile == "reuse":
                outputs.update(docs_only="false", feature_reuse=f"{HEAD}:22:{'b' * 40}:204:2:{'c' * 40}")
            for job in jobs:
                job["run_attempt"] = 1
            context = dict(run_id=42, attempt=1, head=HEAD, reuse_allowed=True)
            self.assertEqual(ci.verdict(needs, jobs, **context)["state"], "reused" if profile == "reuse" else "success")
            for dependency, name in (("repository-checks", "Repository checks"),
                                     ("scoped-repository-checks", "Scoped repository checks")):
                for fault in ("missing", "skipped", "failure", "cancelled"):
                    with self.subTest(profile=profile, dependency=dependency, fault=fault):
                        bad_needs, bad_jobs = copy.deepcopy(needs), copy.deepcopy(jobs)
                        job = next(item for item in bad_jobs if item["name"] == name)
                        if fault == "missing":
                            del bad_needs[dependency]
                            bad_jobs.remove(job)
                        else:
                            bad_needs[dependency]["result"] = job["conclusion"] = fault
                        with self.assertRaises(ci.InvalidVerdict):
                            ci.verdict(bad_needs, jobs, **context)
                        with self.assertRaises(ci.InvalidVerdict):
                            ci.verdict(needs, bad_jobs, **context)

    def test_both_harness_batches_are_required_only_when_selected(self):
        names = [f"Harness tests (Linux {batch}/2)" for batch in (1, 2)]
        needs, jobs = fixture(["tools/pivan-harness/cli.py"])
        self.assertEqual(evaluate(needs, jobs)["state"], "success")
        for name in names:
            for fault in ("missing", "skipped", "failure", "cancelled"):
                with self.subTest(name=name, fault=fault):
                    altered = copy.deepcopy(jobs)
                    batch = next(job for job in altered if job["name"] == name)
                    if fault == "missing":
                        altered.remove(batch)
                    else:
                        batch["conclusion"] = fault
                    with self.assertRaises(ci.InvalidVerdict):
                        evaluate(needs, altered)
        for path in ("README.md", "release-notes/unreleased/T1605.md", "src/App.tsx", "src-tauri/Cargo.toml"):
            with self.subTest(path=path):
                inactive_needs, inactive_jobs = fixture([path])
                self.assertEqual([job["conclusion"] for job in inactive_jobs if job["name"] in names],
                                 ["skipped", "skipped"])
                self.assertEqual(evaluate(inactive_needs, inactive_jobs)["state"], "success")

    def test_consolidated_contract_has_exact_concrete_members(self):
        self.assertEqual(ci.DEPENDENCIES['node-checks'][1], (
            'Node checks / Build / Knip', 'Frontend Tests (Vitest 1/2)',
            'Frontend Tests (Vitest 2/2)'))
        self.assertEqual(ci.DEPENDENCIES['rust-checks'][1], (
            'Rust checks', 'Rust Tests (1/2)', 'Rust Tests (2/2)'))
        needs, jobs = fixture(['.github/workflows/ci.yaml'])
        self.assertEqual(evaluate(needs, jobs)['state'], 'success')
        jobs = [job for job in jobs if job['name'] not in {'Rust checks', 'Node checks / Build / Knip'}]
        for index, name in enumerate(('Rust Format / Backend Guardrails', 'Rust Clippy', 'Rust Build',
                                      'Lint / Format / TS Build', 'Dead Code Check (knip)'), 100):
            jobs.append(dict(name=name, status='completed', conclusion='success', id=index,
                             run_id=42, run_attempt=2, head_sha=HEAD))
        with self.assertRaises(ci.InvalidVerdict):
            evaluate(needs, jobs)

    def test_old_three_shard_success_cannot_replace_current_frontend_members(self):
        needs, jobs = fixture(["src/App.tsx"])
        self.assertEqual(evaluate(needs, jobs)["state"], "success")
        jobs = [job for job in jobs if not job["name"].startswith("Frontend Tests (Vitest")]
        for index in (1, 2, 3):
            jobs.append(dict(name=f"Frontend Tests (Vitest {index}/3)", status="completed",
                             conclusion="success", id=100 + index, run_id=42, run_attempt=2, head_sha=HEAD))
        with self.assertRaises(ci.InvalidVerdict):
            evaluate(needs, jobs)

    def test_every_group_result_and_inactive_group_is_checked(self):
        for paths in (["README.md"], [".github/workflows/ci.yaml", "release-notes/a.md",
                                         "src-tauri/workspace-scaffold/AGENTS.md"]):
            original, jobs = fixture(paths)
            for dependency in original:
                for result in (None, "", "failure", "cancelled", "skipped", "success"):
                    if result == original[dependency]["result"]:
                        continue
                    needs = copy.deepcopy(original)
                    needs[dependency]["result"] = result
                    with self.subTest(paths=paths, dependency=dependency, result=result):
                        with self.assertRaises(ci.InvalidVerdict):
                            evaluate(needs, jobs)
        needs, jobs = fixture(["README.md"])
        inactive = next(job for job in jobs if job["conclusion"] == "skipped")
        self.assertIn(inactive["name"], evaluate(needs, jobs)["notApplicable"])
        inactive["conclusion"] = "success"
        with self.assertRaises(ci.InvalidVerdict):
            evaluate(needs, jobs)

    def test_outputs_and_dependency_contract_fail_closed(self):
        for fault in ("missing-group", "extra-group", "missing-output", "extra-output", "empty", "boolean",
                      "uppercase", "inconsistent-domain", "ambiguous-category", "no-category", "malformed"):
            needs, jobs = fixture(["README.md"])
            outputs = needs["classify-changes"]["outputs"]
            if fault == "missing-group": needs.pop("node-checks")
            elif fault == "extra-group": needs["unreviewed-job"] = {"result": "success"}
            elif fault == "missing-output": outputs.pop("node_ci")
            elif fault == "extra-output": outputs["new_policy"] = "false"
            elif fault == "empty": outputs["node_ci"] = ""
            elif fault == "boolean": outputs["node_ci"] = False
            elif fault == "uppercase": outputs["node_ci"] = "False"
            elif fault == "inconsistent-domain": outputs["node_ci"] = "true"
            elif fault == "ambiguous-category": outputs["release_metadata_only"] = "true"
            elif fault == "no-category": outputs["docs_only"] = "false"
            else: needs["classify-changes"] = None
            with self.subTest(fault=fault), self.assertRaises(ci.InvalidVerdict):
                evaluate(needs, jobs)

    def test_only_a_positive_main_receipt_can_explain_reused_jobs(self):
        needs, jobs = fixture(["README.md"])
        outputs = needs["classify-changes"]["outputs"]
        head, tree = "b" * 40, "c" * 40
        receipt = f"{HEAD}:22:{head}:204:2:{tree}"
        outputs.update(docs_only="false", feature_reuse=receipt)
        for job in jobs:
            job["run_attempt"] = 1
        result = ci.verdict(needs, jobs, run_id=42, attempt=1, head=HEAD, reuse_allowed=True)
        self.assertEqual(result["state"], "reused")
        self.assertEqual(result["reusedFeature"], {"pr": 22, "head": head, "run": 204, "attempt": 2, "tree": tree})
        self.assertNotIn("notApplicable", result)
        for fault in ("absent", "ordinary-with-no-domain", "malformed", "different-head", "docs", "metadata", "feature",
                      "branch-output", "rerun", "heavy-success", "scope-failure", "unexpected-skip"):
            with self.subTest(fault=fault):
                case, attempt_jobs = copy.deepcopy(needs), copy.deepcopy(jobs)
                data = case["classify-changes"]["outputs"]
                if fault == "absent": data.pop("feature_reuse")
                elif fault == "ordinary-with-no-domain": data["feature_reuse"] = "none"
                elif fault == "malformed": data["feature_reuse"] = "true"
                elif fault == "different-head": data["feature_reuse"] = f"{tree}:22:{head}:204:2:{tree}"
                elif fault == "docs": data["docs_only"] = "true"
                elif fault == "metadata": data["release_metadata_only"] = "true"
                elif fault == "branch-output": data["branch_merge_base"] = "d" * 40
                elif fault == "heavy-success": attempt_jobs[1]["conclusion"] = "success"
                elif fault == "scope-failure": case["classify-changes"]["result"] = "failure"
                elif fault == "unexpected-skip": attempt_jobs.append(dict(attempt_jobs[1], name="unknown", id=100))
                with self.assertRaises(ci.InvalidVerdict):
                    ci.verdict(case, attempt_jobs, run_id=42, attempt=2 if fault == "rerun" else 1, head=HEAD,
                               reuse_allowed=fault != "feature")

    def test_job_source_and_current_attempt_are_bound(self):
        for field, value in (("run_id", 43), ("run_attempt", 1), ("head_sha", "b" * 40),
                             ("id", None), ("name", None)):
            needs, jobs = fixture(["README.md"])
            jobs[0][field] = value
            with self.subTest(field=field), self.assertRaises(ci.InvalidVerdict):
                evaluate(needs, jobs)
        needs, jobs = fixture(["README.md"])
        jobs[1]["id"] = jobs[0]["id"]
        with self.assertRaises(ci.InvalidVerdict): evaluate(needs, jobs)
        for raw in (None, [], {}, [None]):
            with self.subTest(raw=raw), self.assertRaises(ci.InvalidVerdict): evaluate(needs, raw)

    def test_complete_pagination_and_unknown_scope(self):
        rows = [{"id": i} for i in range(1, 102)]
        calls = []
        def query(page):
            calls.append(page)
            return {"total_count": 101, "jobs": rows[(page - 1) * 100:page * 100]}
        self.assertEqual(ci.current_jobs(query), rows)
        self.assertEqual(calls, [1, 2])
        for raw in ({}, [], {"total_count": 0, "jobs": []}, {"total_count": 101, "jobs": rows[:99]},
                    {"total_count": True, "jobs": []}, {"total_count": 1, "jobs": rows[:2]},
                    {"total_count": 1001, "jobs": rows[:100]}):
            with self.subTest(raw=str(raw)[:100]), self.assertRaises(ci.InvalidVerdict):
                ci.current_jobs(lambda page: raw)
        with self.assertRaises(ci.InvalidVerdict):
            ci.current_jobs(lambda page: {"total_count": 101 if page == 1 else 102,
                                          "jobs": rows[:100] if page == 1 else rows[100:]})
        with self.assertRaises(OSError): ci.current_jobs(lambda page: (_ for _ in ()).throw(OSError("provider 403")))

    def run_settled(self, needs, reads, **options):
        queue, naps, served = list(reads), [], []

        def query(page):
            if page == 1:
                served.append(queue.pop(0) if len(queue) > 1 else queue[0])
            read = served[-1]
            if isinstance(read, Exception):
                raise read
            return read[page - 1]

        try:
            result = ci.settled_verdict(needs, query, run_id=42, attempt=2, head=HEAD,
                                        sleep=naps.append, clock=lambda: sum(naps), **options)
        except ci.InvalidVerdict as exc:
            return exc, naps, len(served)
        return result, naps, len(served)

    def test_transient_inconsistent_listing_then_consistent_passes(self):
        needs, jobs = fixture([".github/workflows/ci.yaml"])
        total = len(jobs)
        missing = [job for job in jobs if job["name"] != "Frontend Tests (Vitest 1/2)"]
        transients = (
            [{"total_count": total, "jobs": missing}],
            [{"total_count": total, "jobs": jobs[:5]}],
            [{"total_count": total - 1, "jobs": jobs}],
            [{"total_count": total - 1, "jobs": jobs[:-1]}],
            OSError("fixture provider unavailable"),
            ValueError("fixture bad json"),
        )
        for transient in transients:
            with self.subTest(transient=str(transient)[:60]):
                result, naps, reads = self.run_settled(needs, [transient, transient, [{"total_count": total, "jobs": jobs}]])
                self.assertEqual(result["state"], "success")
                self.assertEqual((reads, naps), (3, [2, 4]))

    def test_persistent_listing_defects_refuse_after_bounded_retries_with_summary(self):
        needs, jobs = fixture([".github/workflows/ci.yaml"])
        total = len(jobs)
        by_name = {job["name"]: job for job in jobs}
        persistent = {
            "missing": [job for job in jobs if job["name"] != "Rust Tests (2/2)"],
            "duplicate": jobs + [{**by_name["Rust checks"], "id": 1000}],
            "stale-attempt": [{**job, "run_attempt": 1} if job["name"] == "Rust checks" else job for job in jobs],
            "stale-head": [{**job, "head_sha": "b" * 40} if job["name"] == "Rust checks" else job for job in jobs],
            "failed": [{**job, "conclusion": "failure"} if job["name"] == "Rust checks" else job for job in jobs],
            "cancelled": [{**job, "conclusion": "cancelled"} if job["name"] == "Rust checks" else job for job in jobs],
            "skipped": [{**job, "conclusion": "skipped"} if job["name"] == "Rust checks" else job for job in jobs],
            "neutral": [{**job, "conclusion": "neutral"} if job["name"] == "Rust checks" else job for job in jobs],
            "pending": [{**job, "status": "in_progress", "conclusion": None} if job["name"] == "Rust checks" else job for job in jobs],
        }
        for fault, listing in persistent.items():
            with self.subTest(fault=fault):
                error, naps, reads = self.run_settled(
                    needs, [[{"total_count": len(listing), "jobs": listing}]])
                self.assertIsInstance(error, ci.ListingRefused)
                self.assertEqual((reads, naps), (len(ci.LISTING_RETRY_DELAYS) + 1, list(ci.LISTING_RETRY_DELAYS)))
                self.assertLessEqual(len(error.summary), ci.SUMMARY_LIMIT)
                self.assertEqual(json.loads(error.summary)['entries_per_page'], [len(listing)])
        for error_read in (OSError("provider 403"), [{"total_count": total, "jobs": jobs[:3]}]):
            error, naps, reads = self.run_settled(needs, [error_read])
            self.assertIsInstance(error, ci.ListingRefused)
            self.assertEqual(reads, len(ci.LISTING_RETRY_DELAYS) + 1)

    def test_retry_window_is_bounded_by_the_deadline(self):
        needs, jobs = fixture([".github/workflows/ci.yaml"])
        listing = [{"total_count": len(jobs), "jobs": jobs[:-1]}]
        error, naps, reads = self.run_settled(needs, [listing], delays=(40, 40, 40, 40), deadline=100)
        self.assertIsInstance(error, ci.ListingRefused)
        self.assertEqual((reads, naps), (3, [40, 40]))

    def test_dependency_fact_refusals_do_not_retry_or_read_the_listing(self):
        original, jobs = fixture([".github/workflows/ci.yaml"])
        listing = [{"total_count": len(jobs), "jobs": jobs}]
        for dependency in original:
            for result in (None, "failure", "cancelled", "skipped"):
                needs = copy.deepcopy(original)
                needs[dependency]["result"] = result
                with self.subTest(dependency=dependency, result=result):
                    error, naps, reads = self.run_settled(needs, [listing])
                    self.assertNotIsInstance(error, ci.ListingRefused)
                    self.assertIsInstance(error, ci.InvalidVerdict)
                    self.assertEqual((reads, naps), (0, []))
        needs = copy.deepcopy(original)
        needs["classify-changes"]["outputs"]["node_ci"] = ""
        error, naps, reads = self.run_settled(needs, [listing])
        self.assertEqual((type(error), reads, naps), (ci.InvalidVerdict, 0, []))

    def test_listing_that_disagrees_with_dependencies_is_never_success(self):
        needs, jobs = fixture(["README.md"])
        jobs[1]["conclusion"] = "success"
        error, _naps, _reads = self.run_settled(needs, [[{"total_count": len(jobs), "jobs": jobs}]])
        self.assertIsInstance(error, ci.ListingRefused)
        self.assertIn("contradicts classification", str(error))

    def test_final_refusal_prints_bounded_summary_without_token(self):
        needs, jobs = fixture([".github/workflows/ci.yaml"])
        payload = {"total_count": len(jobs) + 1, "jobs": jobs}
        runner = '''import io, json, os, runpy
from urllib import request
import time
time.sleep = lambda seconds: None
request.urlopen = lambda req, timeout: io.BytesIO(os.environ["FIXTURE_JOBS"].encode())
runpy.run_path(os.environ["SCRIPT"], run_name="__main__")
'''
        env = {**os.environ, "SCRIPT": str(ROOT / "scripts/required_ci.py"), "GITHUB_REPOSITORY": "example/repo",
               "GITHUB_SHA": HEAD, "GITHUB_RUN_ID": "42", "GITHUB_RUN_ATTEMPT": "2", "GH_TOKEN": "fixture-only",
               "CI_NEEDS": json.dumps(needs), "FIXTURE_JOBS": json.dumps(payload)}
        result = subprocess.run([sys.executable, "-c", runner], env=env, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 1)
        self.assertNotIn("fixture-only", result.stdout + result.stderr)
        self.assertIn("Required CI refused: truncated job pagination (after 7 reads)", result.stderr)
        summary = result.stderr.split("Required CI last job read: ", 1)[1].strip()
        self.assertLessEqual(len(summary), ci.SUMMARY_LIMIT)
        self.assertEqual(json.loads(summary)["reads"], 7)

    def test_actual_script_boundary_success_and_negative_provider_cases(self):
        runner = '''import io, json, os, runpy, time
from urllib import request
time.sleep = lambda seconds: None
payload = json.loads(os.environ["FIXTURE_JOBS"])
def response(req, timeout):
    assert req.full_url == "https://api.github.com/repos/example/repo/actions/runs/42/attempts/2/jobs?per_page=100&page=1"
    assert timeout == 20 and req.get_method() == "GET" and req.data is None
    if payload == "provider-error": raise OSError("fixture provider unavailable")
    return io.BytesIO(json.dumps(payload).encode())
request.urlopen = response
runpy.run_path(os.environ["SCRIPT"], run_name="__main__")
'''
        for scenario in ("success", "failed-member", "missing-member", "missing-rust-member",
                         "cancelled-rust-member", "failed-repository", "cancelled-repository",
                         "old-attempt", "bad-output", "extra-output", "truncated", "provider-error"):
            needs, jobs = fixture([".github/workflows/ci.yaml"])
            outputs = needs["classify-changes"]["outputs"]
            outputs["branch_merge_base"] = "b" * 40
            payload = {"total_count": len(jobs), "jobs": jobs}
            shard = next(job for job in jobs if job["name"] == "Frontend Tests (Vitest 2/2)")
            if scenario == "failed-member": shard["conclusion"] = "failure"
            elif scenario == "missing-member":
                jobs.remove(shard)
                payload["total_count"] = len(jobs)
            elif scenario == "missing-rust-member":
                jobs.remove(next(job for job in jobs if job["name"] == "Rust Tests (1/2)"))
                payload["total_count"] = len(jobs)
            elif scenario == "cancelled-rust-member":
                next(job for job in jobs if job["name"] == "Rust Tests (2/2)")["conclusion"] = "cancelled"
            elif scenario == "failed-repository": jobs[-2]["conclusion"] = "failure"
            elif scenario == "cancelled-repository": jobs[-1]["conclusion"] = "cancelled"
            elif scenario == "old-attempt": shard["run_attempt"] = 1
            elif scenario == "bad-output": outputs["node_ci"] = ""
            elif scenario == "extra-output": outputs["new_policy"] = "false"
            elif scenario == "truncated": payload["total_count"] += 1
            elif scenario == "provider-error": payload = "provider-error"
            env = {**os.environ, "SCRIPT": str(ROOT / "scripts/required_ci.py"), "GITHUB_REPOSITORY": "example/repo",
                   "GITHUB_SHA": HEAD, "GITHUB_RUN_ID": "42", "GITHUB_RUN_ATTEMPT": "2", "GH_TOKEN": "fixture-only",
                   "CI_NEEDS": json.dumps(needs), "FIXTURE_JOBS": json.dumps(payload)}
            result = subprocess.run([sys.executable, "-c", runner], env=env, capture_output=True, text=True, timeout=10)
            with self.subTest(scenario=scenario):
                self.assertEqual(result.returncode, 0 if scenario == "success" else 1, result.stdout + result.stderr)
                self.assertNotIn("fixture-only", result.stdout + result.stderr)
                if scenario == "success": self.assertEqual(json.loads(result.stdout)["state"], "success")
                else: self.assertIn("Required CI refused:", result.stderr)

    def test_moved_repository_checks_dispatch_and_fail_fatally(self):
        text = (ROOT / ".github/workflows/ci.yaml").read_text()
        repository_checks = text.split("  scoped-repository-checks:\n", 1)[1].split("  node-checks:\n", 1)[0]
        steps = (
            ("Validate embedded scaffold enrollment", "scaffold_changed"),
            ("Validate release-note fragments", "release_notes_changed"),
        )
        commands = []
        for name, flag in steps:
            block = repository_checks.split(f"      - name: {name}\n", 1)[1].split("      - ", 1)[0]
            self.assertIn(f"needs.classify-changes.outputs.{flag} == 'true'", block)
            commands.append(re.search(r"^        run: (.+)$", block, re.M).group(1))
        for selected in itertools.product((False, True), repeat=2):
            for fail in (None, 0, 1):
                script = 'set -e\npython3() { echo "$*"; [ "$1" != "$FAIL" ]; }\n'
                script += '\n'.join(command for command, enabled in zip(commands, selected) if enabled)
                failure = commands[fail].split()[1] if fail is not None else ''
                result = subprocess.run(['/bin/bash', '-c', script], capture_output=True, text=True,
                                        env={**os.environ, 'FAIL': failure})
                self.assertEqual(result.returncode == 0, fail is None or not selected[fail], result.stdout)
                for index, command in enumerate(commands):
                    expected = selected[index] and not (fail == 0 and selected[0] and index == 1)
                    self.assertEqual(command.removeprefix('python3 ') in result.stdout, expected)

    def test_workflow_wires_all_dependencies_and_always_runs(self):
        text = (ROOT / ".github/workflows/ci.yaml").read_text()
        jobs = set(re.findall(r"^  ([a-z][\w-]*):$", text.split("jobs:\n", 1)[1], re.M))
        self.assertEqual(jobs, {"required-ci", *ci.ALWAYS_REQUIRED, *ci.DEPENDENCIES})
        final = text.split("  required-ci:\n", 1)[1]
        self.assertIn("name: Required CI\n", final)
        self.assertIn("if: ${{ always() }}", final)
        self.assertIn("CI_NEEDS: ${{ toJSON(needs) }}", final)
        self.assertIn("run: python3 scripts/required_ci.py", final)
        self.assertIn("actions: read", final)
        self.assertNotIn("write", final)
        dependency_line = re.search(r"^    needs:\s*\[([^\]]+)\]", final, re.M)
        self.assertIsNotNone(dependency_line)
        dependencies = {name.strip() for name in dependency_line[1].split(",") if name.strip()}
        self.assertEqual(dependencies, jobs - {"required-ci"})
        self.assertNotIn("continue-on-error", text)
        self.assertIn("scripts.tests.test_required_ci", text)
        for group in ("node-checks", "rust-checks"):
            body = text.split("  " + group + ":\n", 1)[1].split("    steps:", 1)[0]
            names = re.findall(r"^            name: (.+)$", body, re.M)
            self.assertCountEqual(names, ci.DEPENDENCIES[group][1])


if __name__ == "__main__":
    unittest.main()
