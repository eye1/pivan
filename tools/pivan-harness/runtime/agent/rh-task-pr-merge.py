#!/usr/bin/env python3
from __future__ import annotations

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from urllib.parse import urlparse

import required_hosted_checks
import repo_ci_expectations
from kanban_transition import PR_RECORD_FAILURE, PullRequestRecordError, record_task_pull_request
from task_worktree_preflight import classify

FIELDS = "number,url,state,headRefOid,headRefName,baseRefName,isDraft,mergeStateStatus,reviewDecision,statusCheckRollup,mergeCommit,mergedAt"
SHA = re.compile(r"[0-9a-f]{40}")
MERGE_STATES = ("BEHIND", "BLOCKED", "CLEAN", "DIRTY", "DRAFT", "HAS_HOOKS", "UNKNOWN", "UNSTABLE")
CONFIRMED = {"merged", "already-merged"}
SYNCED = {"updated", "already-current", "skipped-by-option"}


class Refusal(RuntimeError):
    pass


class OperationalSyncWait(Refusal):
    def __init__(self, paths):
        super().__init__("primary has only task-state changes; waiting for a clean checkout")
        self.paths = paths


class MergeGateRefusal(Refusal):
    def __init__(self, reason, pr, check, observed_at):
        super().__init__(reason)
        state = pr.get("mergeStateStatus")
        self.observation = {
            "mergeStateStatus": state if state in MERGE_STATES else None,
            "check": check,
            "pr": pr["number"],
            "base": pr["baseRefName"],
            "head": pr["headRefOid"],
            "observedAt": observed_at,
        }


def command_environment():
    env = {k: v for k, v in os.environ.items()
           if not k.startswith("GIT_") and k not in {"GH_REPO", "GH_HOST"}}
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


def run(argv, cwd, *, check=True, timeout=60, text=True):
    env = command_environment()
    try:
        result = subprocess.run(argv, cwd=cwd, env=env, capture_output=True,
                                text=text, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise Refusal(f"{argv[0]} unavailable or timed out; inspect before retrying") from exc
    if check and result.returncode:
        raise Refusal(os.fsdecode(result.stderr or result.stdout).strip()[:1500] or f"{argv[0]} failed")
    return result


def git(repo, *args):
    return run(["git", "-C", str(repo), *args], repo).stdout.strip()


def git_bytes(repo, *args):
    return run(["git", "--no-optional-locks", "-C", str(repo), *args], repo, text=False).stdout


def github_identity(remote):
    if remote.startswith("git@github.com:"):
        path = remote[len("git@github.com:"):]
    else:
        parsed = urlparse(remote)
        if parsed.hostname != "github.com" or parsed.scheme not in {"https", "ssh"}:
            raise Refusal("origin must identify a github.com repository")
        if parsed.scheme == "https" and (parsed.username or parsed.password):
            raise Refusal("credential-bearing origin URL is unsupported")
        path = parsed.path.lstrip("/")
    path = path.removesuffix(".git").rstrip("/")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", path):
        raise Refusal("invalid GitHub origin identity")
    return path.lower()


def origin(repo):
    urls = git(repo, "remote", "get-url", "--all", "origin").splitlines()
    if len(urls) != 1:
        raise Refusal("origin must have exactly one fetch URL")
    return github_identity(urls[0])


def selector(value, repository):
    if re.fullmatch(r"[1-9][0-9]*", value):
        return int(value)
    match = re.fullmatch(r"https://github.com/([^/]+/[^/]+)/pull/([1-9][0-9]*)", value)
    if not match or match[1].lower() != repository:
        raise Refusal("PR selector must be an exact number or same-repository GitHub PR URL")
    return int(match[2])


def view(repo, repository, number, head, base):
    try:
        response = run(["gh", "pr", "view", str(number), "--repo", repository,
                        "--json", FIELDS], repo)
        observed_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        pr = json.loads(response.stdout)
    except (ValueError, TypeError) as exc:
        raise Refusal("invalid provider metadata; inspect the exact PR") from exc
    return check_provider_pr(pr, repository, number, head, base), observed_at


def check_provider_pr(pr, repository, number, head, base):
    if not isinstance(pr, dict) or pr.get("number") != number or selector(str(pr.get("url")), repository) != number:
        raise Refusal("provider PR identity mismatch")
    if pr.get("headRefOid") != head or pr.get("baseRefName") != base:
        raise Refusal("PR head/base changed; revalidate the exact target")
    if pr.get("state") not in {"OPEN", "MERGED", "CLOSED"}:
        raise Refusal("unknown provider PR state")
    if pr["state"] == "MERGED":
        merge_commit = pr.get("mergeCommit")
        commit = merge_commit.get("oid") if isinstance(merge_commit, dict) else None
        if not isinstance(commit, str) or not SHA.fullmatch(commit) or not pr.get("mergedAt"):
            raise Refusal("merged provider metadata lacks commit/time evidence")
    return pr


def merge_gates(pr, *, check, observed_at):
    allowed = ("CLEAN", "UNSTABLE", "HAS_HOOKS")
    if check in ("initial", "recheck"):
        allowed += ("BLOCKED",)
    checks = pr.get("statusCheckRollup")
    if pr["state"] != "OPEN" or pr.get("isDraft") is not False:
        reason = "PR is closed or draft"
    elif pr.get("reviewDecision") not in {"", "APPROVED"}:
        reason = "PR review is required, adverse or unknown"
    elif pr.get("mergeStateStatus") not in allowed:
        reason = "PR conflict/protection/unknown mergeability gate"
    elif not isinstance(checks, list):
        reason = "provider checks unavailable"
    elif any(not isinstance(item, dict) for item in checks):
        reason = "provider check metadata invalid"
    else:
        return
    raise MergeGateRefusal(reason, pr, check, observed_at)


def hosted_gate(repo, repository, pr, setup=None):
    def query(args):
        try:
            return json.loads(run(["gh", *args], repo).stdout)
        except (ValueError, Refusal) as exc:
            raise RuntimeError(str(exc)) from exc
    evidence = {}
    try:
        if setup is not None:
            setup.recheck()
        evidence = required_hosted_checks.evaluate(query, repository, pr, setup.record if setup is not None else None)
        if setup is not None:
            setup.recheck()
        return evidence
    except RuntimeError as exc:
        return observation_failure(evidence, str(exc))


def observation_failure(evidence, error):
    return {**evidence, "state": "failed" if evidence.get("state") == "failed" else "unknown",
            "reason": (evidence.get("reason", "") + "; " + error).lstrip("; "), "observationError": error}


def primary_for(repo):
    common = Path(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")).resolve()
    primary = common.parent
    if common.name != ".git" or not common.is_dir() or not primary.is_dir():
        raise Refusal("missing identifiable primary checkout; reconcile repository topology")
    if Path(git(primary, "rev-parse", "--show-toplevel")).resolve() != primary:
        raise Refusal("primary is not the original checkout root")
    return primary, common


def task_state_paths(primary, raw_status):
    try:
        entries = list(classify(primary, raw_status=raw_status, git_probe=git_bytes))
    except (Refusal, ValueError, OSError):
        return []
    return only_task_state(entries)


def only_task_state(entries):
    if all(category == "task-state" for category, _, _ in entries):
        return sorted({path for _, _, paths in entries for path in paths})
    return []


def safe_state(primary, common, repository, base, *, before_update=False):
    if origin(primary) != repository:
        raise Refusal("primary origin identity changed")
    if git(primary, "symbolic-ref", "--quiet", "HEAD") != f"refs/heads/{base}":
        raise Refusal(f"primary is detached/off-base; keep it on {base}")
    for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "rebase-merge",
                 "rebase-apply", "sequencer", "BISECT_LOG", "index.lock", "HEAD.lock", "packed-refs.lock",
                 "config.lock", "shallow.lock", f"refs/heads/{base}.lock"):
        if (common / name).exists():
            raise Refusal(f"primary Git operation/lock present: {name}; resolve it without destructive repair")
    raw_status = git_bytes(primary, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none")
    if raw_status:
        if before_update and (paths := task_state_paths(primary, raw_status)):
            raise OperationalSyncWait(paths)
        raise Refusal("primary has staged/unstaged/untracked work; preserve and resolve it explicitly")
    return git(primary, "rev-parse", "HEAD")


@contextmanager
def sync_lock(common):
    path = common / "pivan-primary-sync.lock"
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        metadata = os.fstat(fd)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1:
            raise Refusal("unsafe primary sync lock file")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise Refusal("another primary sync is active") from exc
        yield
    finally:
        os.close(fd)


def sync(repo, repository, base, merge_commit, result):
    try:
        primary, common = primary_for(repo)
        result["primary"] = str(primary)
        with sync_lock(common):
            before = safe_state(primary, common, repository, base, before_update=True)
            result["before"] = before
            result["status"] = "failed"
            fetched_output = run(["git", "-C", str(primary), "fetch", "--porcelain", "--refmap=",
                                  "--no-prune", "--no-prune-tags", "--no-tags", "--no-recurse-submodules",
                                  "origin", f"refs/heads/{base}"], primary, timeout=120).stdout.splitlines()
            fetched = fetch_receipt(fetched_output)
            result["fetched"] = fetched
            if safe_state(primary, common, repository, base, before_update=True) != before:
                raise Refusal("primary changed during fetch; inspect before updating")
            if run(["git", "merge-base", "--is-ancestor", merge_commit, fetched], primary, check=False).returncode:
                raise Refusal("fetched base does not contain the provider merge commit; reconcile remote/fetch evidence")
            if before == fetched:
                result.update(status="already-current", after=before, reason="primary equals fetched base")
                return
            if run(["git", "merge-base", "--is-ancestor", before, fetched], primary, check=False).returncode:
                raise Refusal("primary is ahead or divergent; preserve local commits and reconcile explicitly")
            if safe_state(primary, common, repository, base, before_update=True) != before:
                raise Refusal("primary changed before fast-forward")
            git(primary, "merge", "--ff-only", "--no-edit", fetched)
            after = safe_state(primary, common, repository, base)
            result["after"] = after
            if after != fetched:
                raise Refusal("primary differs from pinned fetched commit after update; inspect concurrent changes")
            result.update(status="updated", reason="fast-forwarded to pinned fetched base")
    except OperationalSyncWait as exc:
        result.update(status="awaiting-operational-sync", reason=str(exc), paths=exc.paths,
                      recovery="Remote merge remains confirmed. If Automatic workspace Git sync is enabled and can persist "
                               "these changes, let it do so; otherwise persist or resolve them through the normal workflow. "
                               "Once clean, reinvoke for the same already-merged PR.")
    except (Refusal, OSError, ValueError) as exc:
        result["reason"] = str(exc)
        result["recovery"] = "Remote merge remains confirmed. Resolve the primary issue, then reinvoke for the same already-merged PR; no blind merge retry."


def fetch_receipt(lines):
    receipt = lines[0].split() if len(lines) == 1 else []
    if len(receipt) != 4 or receipt[3] != "FETCH_HEAD" or not SHA.fullmatch(receipt[2]):
        raise Refusal("fetch receipt is ambiguous; inspect before updating primary")
    return receipt[2]


def recorded_ci(evidence):
    if evidence is None:
        return None
    return "not expected (hostedCi false)" if evidence.get("hostedNotApplicable") else "success"


def exit_code(result, record_failed=False):
    if result["merge"]["status"] not in CONFIRMED:
        return 1
    if record_failed:
        return PR_RECORD_FAILURE
    return 0 if result["sync"]["status"] in SYNCED else 2


def record_change_size(args, repo, repository, number, commit):
    try:
        import pr_change_size_record as record
        task = args.task or os.environ.get("PIVAN_TASK_PATH")
        outcome = record.record_merge(task, repository=repository, number=number, merge_commit=commit,
                                      checkout=repo, strategy=args.strategy)
        record.warn(outcome)
        return outcome
    except Exception as exc:  # noqa: BLE001 - measurement must never fail a confirmed merge
        print(f"WARNING: change-size measurement failed: {str(exc)[:200]}", file=sys.stderr)
        return {"record": "failed", "comment": "skipped", "warnings": [str(exc)[:200]]}


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-pr-merge", allow_abbrev=False,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Merge one PR after checking its exact head and required hosted CI, confirm the merge\n"
                    "with GitHub, then fast-forward the primary checkout's base branch.\n\n"
                    "  pivan-harness task-pr-merge --repo \"$PIVAN_SOURCE_WORKTREE\" --pr 123 \\\n"
                    "      --head <full-sha> --squash\n\n"
                    "Prints JSON. Exit 0 merged and synced (or sync skipped); 1 not merged (inspect the\n"
                    "reason, never blindly retry); 2 merged but primary sync not done.\n"
                    "Exit 3 means merge confirmed but Kanban PR recording failed; check the independent\n"
                    "merge and sync results and the manual recovery command on stderr.\n"
                    "If sync.status is awaiting-operational-sync, only the task-state paths listed in\n"
                    "sync.paths are dirty. Let Automatic workspace Git sync persist them if enabled and\n"
                    "able, or persist or resolve them normally. Once clean, rerun for the same PR.")
    parser.add_argument("--repo", required=True, type=Path,
                        help="local source worktree path (not owner/name), e.g. $PIVAN_SOURCE_WORKTREE")
    parser.add_argument("--pr", required=True, help="PR number or URL in that repository")
    parser.add_argument("--head", required=True, help="Exact expected PR head SHA (full)")
    parser.add_argument("--base", default="main", help="PR base branch (default: main)")
    strategy = parser.add_mutually_exclusive_group(required=True)
    for name in ("squash", "merge", "rebase"):
        strategy.add_argument(f"--{name}", dest="strategy", action="store_const", const=name,
                              help=f"merge method: {name}")
    parser.add_argument("--skip-main-sync", action="store_true",
                        help="do not fast-forward the primary checkout after the merge")
    parser.add_argument("--task", help="Absolute task in the admitted primary workspace for saved CI setup and "
                                      "automatic merged PR recording (otherwise PIVAN_TASK_PATH)")
    args = parser.parse_args(argv)
    result = {"repository": None, "pr": None, "url": None,
              "merge": {"status": "not-merged", "state": None, "commit": None},
              "sync": {"status": "not-attempted", "reason": "merge not confirmed", "primary": None,
                       "base": args.base, "before": None, "after": None, "fetched": None}}
    try:
        if not args.repo.exists():
            raise Refusal(f"--repo must be a local checkout path such as $PIVAN_SOURCE_WORKTREE, not {args.repo}")
        repo = args.repo.resolve(strict=True)
        if Path(git(repo, "rev-parse", "--show-toplevel")).resolve() != repo:
            raise Refusal("--repo must identify an exact source checkout root")
        if not SHA.fullmatch(args.head):
            raise Refusal("--head must be a full lowercase SHA")
        git(repo, "check-ref-format", f"refs/heads/{args.base}")
        repository = origin(repo)
        number = selector(args.pr, repository)
        result.update(repository=repository, pr=number, url=f"https://github.com/{repository}/pull/{number}")
        pr, observed_at = view(repo, repository, number, args.head, args.base)
        already = pr["state"] == "MERGED"
        if not already:
            merge_gates(pr, check="initial", observed_at=observed_at)
            pr, observed_at = view(repo, repository, number, args.head, args.base)
            if pr["state"] == "MERGED":
                already = True
            else:
                merge_gates(pr, check="recheck", observed_at=observed_at)
                setup = repo_ci_expectations.load(args.task, repository, args.base)
                evidence = hosted_gate(repo, repository, pr, setup)
                result["merge"]["hostedChecks"] = evidence
                if evidence["state"] != "success":
                    raise Refusal(evidence["reason"])
                latest, observed_at = view(repo, repository, number, args.head, args.base)
                merge_gates(latest, check="final", observed_at=observed_at)
                if not setup.record["hostedCi"] and latest["statusCheckRollup"]:
                    raise Refusal("live hosted rollup contradicts saved CI=no; reconcile setup/guardrails")
                setup.recheck()
                result["merge"]["status"] = "unknown"
                try:
                    request = run(["gh", "pr", "merge", str(number), "--repo", repository,
                                   f"--{args.strategy}", "--match-head-commit", args.head], repo, check=False)
                    if request.returncode:
                        result["merge"]["requestError"] = (request.stderr or request.stdout).strip()[:1500]
                except Refusal as exc:
                    result["merge"]["requestError"] = str(exc)
                pr, _ = view(repo, repository, number, args.head, args.base)
        result["merge"]["state"] = pr["state"]
        if pr["state"] != "MERGED":
            result["merge"]["status"] = "not-merged"
            raise Refusal("provider has not confirmed merge; inspect the PR/protection outcome, do not blindly retry")
        commit = pr["mergeCommit"]["oid"]
        result["merge"].update(status="already-merged" if already else "merged", commit=commit)
        if args.skip_main_sync:
            result["sync"].update(status="skipped-by-option", reason="intentional --skip-main-sync; no sync fetch/update")
        else:
            result["sync"]["status"] = "blocked"
            sync(repo, repository, args.base, commit, result["sync"])
    except (RuntimeError, OSError) as exc:
        result["merge"]["reason"] = str(exc)
        if isinstance(exc, MergeGateRefusal):
            result["merge"]["mergeGate"] = exc.observation
    if result["merge"]["status"] not in CONFIRMED:
        print(json.dumps(result, sort_keys=True))
        return exit_code(result)
    task = args.task or os.environ.get("PIVAN_TASK_PATH")
    record_failed = False
    if task:
        try:
            record_task_pull_request(task, pr, ci=recorded_ci(result["merge"].get("hostedChecks")))
        except PullRequestRecordError as error:
            record_failed = True
            print(f"ERROR: {error}", file=sys.stderr)
    result["changeSize"] = record_change_size(args, repo, repository, result["pr"], result["merge"]["commit"])
    print(json.dumps(result, sort_keys=True))
    return exit_code(result, record_failed)


if __name__ == "__main__":
    sys.exit(main())
