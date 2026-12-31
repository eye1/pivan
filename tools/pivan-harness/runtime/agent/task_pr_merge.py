from dataclasses import dataclass
from pathlib import Path

import repo_ci_expectations
import required_hosted_checks
from kanban_writer import PullRequestRecordError, record_task_pull_request
from task_pr_merge_check import check_merged_result
import task_pr_merge_io as io
from task_pr_merge_rules import (
    BLOCKING_RESULTS, CONFIRMED, SHA, MergeGateRefusal, OperationalSyncWait, Refusal, fetch_receipt, merge_gates,
    merged_result_refusal, observation_failure, only_task_state, recorded_ci, selector,
)
from task_worktree_preflight import classify


@dataclass(frozen=True)
class MergeRequest:
    repo: Path
    pr: str
    head: str
    base: str
    strategy: str
    skip_main_sync: bool
    task: str | None


def hosted_gate(repo, repository, pr, setup=None):
    evidence = {}
    try:
        if setup is not None:
            setup.recheck()
        evidence = required_hosted_checks.evaluate(lambda args: io.hosted_query(repo, args), repository, pr, setup.record if setup is not None else None)
        if setup is not None:
            setup.recheck()
        return evidence
    except RuntimeError as exc:
        return observation_failure(evidence, str(exc))


def task_state_paths(primary, raw_status):
    try:
        entries = list(classify(primary, raw_status=raw_status, git_probe=io.git_bytes))
    except (Refusal, ValueError, OSError):
        return []
    return only_task_state(entries)


def safe_state(primary, common, repository, base, *, before_update=False):
    if io.origin(primary) != repository:
        raise Refusal("primary origin identity changed")
    if io.git(primary, "symbolic-ref", "--quiet", "HEAD") != f"refs/heads/{base}":
        raise Refusal(f"primary is detached/off-base; keep it on {base}")
    for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "rebase-merge",
                 "rebase-apply", "sequencer", "BISECT_LOG", "index.lock", "HEAD.lock", "packed-refs.lock",
                 "config.lock", "shallow.lock", f"refs/heads/{base}.lock"):
        if (common / name).exists():
            raise Refusal(f"primary Git operation/lock present: {name}; resolve it without destructive repair")
    raw_status = io.git_bytes(primary, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none")
    if raw_status:
        if before_update and (paths := task_state_paths(primary, raw_status)):
            raise OperationalSyncWait(paths)
        raise Refusal("primary has staged/unstaged/untracked work; preserve and resolve it explicitly")
    return io.git(primary, "rev-parse", "HEAD")


def sync(repo, repository, base, merge_commit, result):
    try:
        primary, common = io.primary_for(repo)
        result["primary"] = str(primary)
        with io.sync_lock(common):
            before = safe_state(primary, common, repository, base, before_update=True)
            result["before"] = before
            result["status"] = "failed"
            fetched_output = io.run(["git", "-C", str(primary), "fetch", "--porcelain", "--refmap=",
                                  "--no-prune", "--no-prune-tags", "--no-tags", "--no-recurse-submodules",
                                  "origin", f"refs/heads/{base}"], primary, timeout=120).stdout.splitlines()
            fetched = fetch_receipt(fetched_output)
            result["fetched"] = fetched
            if safe_state(primary, common, repository, base, before_update=True) != before:
                raise Refusal("primary changed during fetch; inspect before updating")
            if io.run(["git", "merge-base", "--is-ancestor", merge_commit, fetched], primary, check=False).returncode:
                raise Refusal("fetched base does not contain the provider merge commit; reconcile remote/fetch evidence")
            if before == fetched:
                result.update(status="already-current", after=before, reason="primary equals fetched base")
                return
            if io.run(["git", "merge-base", "--is-ancestor", before, fetched], primary, check=False).returncode:
                raise Refusal("primary is ahead or divergent; preserve local commits and reconcile explicitly")
            if safe_state(primary, common, repository, base, before_update=True) != before:
                raise Refusal("primary changed before fast-forward")
            io.git(primary, "merge", "--ff-only", "--no-edit", fetched)
            after = safe_state(primary, common, repository, base)
            result["after"] = after
            if after != fetched:
                raise Refusal("primary differs from pinned fetched commit after update; inspect concurrent changes")
            result.update(status="updated", reason="fast-forwarded to pinned fetched base")
    except OperationalSyncWait as exc:
        result.update(status="awaiting-operational-sync", reason=str(exc), paths=exc.paths,
                      recovery="Remote merge remains confirmed. Let automatic workspace Git sync persist these changes if it can; "
                               "otherwise persist or resolve them through the normal workflow. "
                               "Once clean, reinvoke for the same already-merged PR.")
    except (Refusal, OSError, ValueError) as exc:
        result["reason"] = str(exc)
        result["recovery"] = "Remote merge remains confirmed. Resolve the primary issue, then reinvoke for the same already-merged PR; no blind merge retry."


def record_change_size(args, repo, repository, number, commit, *, error_output):
    try:
        import pr_change_size_record as record
        task = io.selected_task(args.task)
        outcome = record.record_merge(task, repository=repository, number=number, merge_commit=commit,
                                      checkout=repo, strategy=args.strategy)
        record.warn(outcome)
        return outcome
    except Exception as exc:
        error_output(f"WARNING: change-size measurement failed: {str(exc)[:200]}")
        return {"record": "failed", "comment": "skipped", "warnings": [str(exc)[:200]]}


def require_mergeable_result(repo, repository, base, head, merge, *, error_output):
    check = check_merged_result(repo, repository, base, head)
    merge["resultCheck"] = check
    if check["status"] in BLOCKING_RESULTS:
        raise Refusal(merged_result_refusal(check, base))
    if check["status"] == "incomplete":
        error_output(f"WARNING: merged result not fully checked; not run: {'; '.join(check['notRun'])}")


def merge_pr(args: MergeRequest, *, error_output):
    result = {"repository": None, "pr": None, "url": None,
              "merge": {"status": "not-merged", "state": None, "commit": None},
              "sync": {"status": "not-attempted", "reason": "merge not confirmed", "primary": None,
                       "base": args.base, "before": None, "after": None, "fetched": None}}
    try:
        if not args.repo.exists():
            raise Refusal(f"--repo must be a local checkout path such as $PIVAN_SOURCE_WORKTREE, not {args.repo}")
        repo = args.repo.resolve(strict=True)
        if Path(io.git(repo, "rev-parse", "--show-toplevel")).resolve() != repo:
            raise Refusal("--repo must identify an exact source checkout root")
        if not SHA.fullmatch(args.head):
            raise Refusal("--head must be a full lowercase SHA")
        io.git(repo, "check-ref-format", f"refs/heads/{args.base}")
        repository = io.origin(repo)
        number = selector(args.pr, repository)
        result.update(repository=repository, pr=number, url=f"https://github.com/{repository}/pull/{number}")
        pr, observed_at = io.view(repo, repository, number, args.head, args.base)
        already = pr["state"] == "MERGED"
        if not already:
            merge_gates(pr, check="initial", observed_at=observed_at)
            pr, observed_at = io.view(repo, repository, number, args.head, args.base)
            if pr["state"] == "MERGED":
                already = True
            else:
                merge_gates(pr, check="recheck", observed_at=observed_at)
                setup = repo_ci_expectations.load(args.task, repository, args.base)
                evidence = hosted_gate(repo, repository, pr, setup)
                result["merge"]["hostedChecks"] = evidence
                if evidence["state"] != "success":
                    raise Refusal(evidence["reason"])
                require_mergeable_result(repo, repository, args.base, args.head, result["merge"],
                                         error_output=error_output)
                latest, observed_at = io.view(repo, repository, number, args.head, args.base)
                merge_gates(latest, check="final", observed_at=observed_at)
                if not setup.record["hostedCi"] and latest["statusCheckRollup"]:
                    raise Refusal("live hosted rollup contradicts saved CI=no; reconcile setup/guardrails")
                setup.recheck()
                result["merge"]["status"] = "unknown"
                try:
                    request = io.run(["gh", "pr", "merge", str(number), "--repo", repository,
                                   f"--{args.strategy}", "--match-head-commit", args.head], repo, check=False)
                    if request.returncode:
                        result["merge"]["requestError"] = (request.stderr or request.stdout).strip()[:1500]
                except Refusal as exc:
                    result["merge"]["requestError"] = str(exc)
                pr, _ = io.view(repo, repository, number, args.head, args.base)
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
        return result, False
    task = io.selected_task(args.task)
    record_failed = False
    if task:
        try:
            record_task_pull_request(task, pr, ci=recorded_ci(result["merge"].get("hostedChecks")))
        except PullRequestRecordError as error:
            record_failed = True
            error_output(f"ERROR: {error}")
    result["changeSize"] = record_change_size(args, repo, repository, number, commit, error_output=error_output)
    try:
        import pr_ci_time_record
        timing = pr_ci_time_record.record_merge(task, repository=repository, number=number, merge_commit=commit)
    except (Exception, SystemExit) as exc:
        timing = {"record": "failed", "warnings": [f"PR #{number} CI time not recorded: {str(exc)[:240]}"]}
    for warning in timing["warnings"]:
        error_output(f"WARNING: {warning}")
    result["ciTime"] = timing
    return result, record_failed
