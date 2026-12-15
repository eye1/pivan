from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import stat
import subprocess

from git_mutation_lock import hold
from task_pr_merge_rules import Refusal, check_provider_pr, github_identity

FIELDS = "number,url,state,headRefOid,headRefName,baseRefName,isDraft,mergeStateStatus,reviewDecision,statusCheckRollup,mergeCommit,mergedAt"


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


def origin(repo):
    urls = git(repo, "remote", "get-url", "--all", "origin").splitlines()
    if len(urls) != 1:
        raise Refusal("origin must have exactly one fetch URL")
    return github_identity(urls[0])


def view(repo, repository, number, head, base):
    try:
        response = run(["gh", "pr", "view", str(number), "--repo", repository,
                        "--json", FIELDS], repo)
        observed_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        pr = json.loads(response.stdout)
    except (ValueError, TypeError) as exc:
        raise Refusal("invalid provider metadata; inspect the exact PR") from exc
    return check_provider_pr(pr, repository, number, head, base), observed_at


def primary_for(repo):
    common = Path(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")).resolve()
    primary = common.parent
    if common.name != ".git" or not common.is_dir() or not primary.is_dir():
        raise Refusal("missing identifiable primary checkout; reconcile repository topology")
    if Path(git(primary, "rev-parse", "--show-toplevel")).resolve() != primary:
        raise Refusal("primary is not the original checkout root")
    return primary, common


@contextmanager
def sync_lock(common):
    path = common / "pivan-primary-sync.lock"
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        metadata = os.fstat(fd)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1:
            raise Refusal("unsafe primary sync lock file")
        hold(fd, busy=lambda: Refusal("another primary sync is active"))
        current = path.lstat()
        if (current.st_dev, current.st_ino) != (metadata.st_dev, metadata.st_ino):
            raise Refusal("primary sync lock file replaced; preserve and inspect")
        yield
    finally:
        os.close(fd)


def hosted_query(repo, args):
    try:
        return json.loads(run(["gh", *args], repo).stdout)
    except (ValueError, Refusal) as exc:
        raise RuntimeError(str(exc)) from exc


def selected_task(task):
    return task or os.environ.get("PIVAN_TASK_PATH")
