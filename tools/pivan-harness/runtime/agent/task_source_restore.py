"""Select an exact surviving feature head before creating an absent allocation.

No reset, ref deletion, registration pruning or ownership adoption lives here.
"""
from pathlib import Path
import os
import re
import subprocess
import sys
from urllib.parse import urlsplit

from task_source_identity import established_branch


def run(primary, *args):
    try:
        return subprocess.run(["git", "-C", str(primary), *args], text=True,
                              capture_output=True, timeout=15, check=False,
                              env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    except subprocess.TimeoutExpired as exc:
        raise ValueError("feature restoration transport/probe timed out; outcome unavailable, retry exact allocation after diagnosis") from exc


def origin(primary):
    values = []
    for flags in (("--all",), ("--push", "--all")):
        result = run(primary, "remote", "get-url", *flags, "origin")
        rows = result.stdout.splitlines()
        if result.returncode or len(rows) != 1:
            raise ValueError("feature restoration requires one verified origin fetch/push URL")
        values.append(rows[0])
    value = values[0]
    if values[0] != values[1]:
        raise ValueError("feature restoration origin fetch/push identities disagree")
    parsed = urlsplit(value)
    local = Path(value).is_absolute() and Path(value).is_dir()
    ssh = re.fullmatch(r"[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9/._-]+", value)
    network = (parsed.scheme in ("https", "ssh") and parsed.hostname and not parsed.password
               and not parsed.query and not parsed.fragment
               and (parsed.scheme != "https" or not parsed.username))
    if not (local or ssh or network):
        raise ValueError("feature restoration origin is unsupported or credential-bearing; reconcile the exact repository")
    return value


def start_point(primary, workspace, task, repo, branch, base, no_fetch):
    primary = Path(primary)
    known = bool(task and established_branch(Path(task), Path(workspace), repo, primary, branch))
    local = run(primary, "rev-parse", "--verify", "--quiet", "refs/heads/" + branch + "^{commit}")
    if local.returncode not in (0, 1):
        raise ValueError("local feature ref is unavailable")
    local_head = local.stdout.strip() if local.returncode == 0 else None
    if no_fetch:
        if known and not local_head:
            raise ValueError("established feature ref is missing locally; remote restoration requires fetch")
        return local_head or base
    verified = origin(primary)
    ref = "refs/heads/" + branch
    remote = run(primary, "ls-remote", "--exit-code", "--heads", "origin", ref)
    if remote.returncode == 2 and not remote.stdout.strip():
        if known and not local_head:
            raise ValueError("established feature ref is absent locally and on origin; refusing main-based substitution")
        return local_head or base
    if remote.returncode:
        raise ValueError("origin feature ref unavailable (authentication/network/transport); no main-based substitution attempted")
    rows = [line.split() for line in remote.stdout.splitlines()]
    if (len(rows) != 1 or len(rows[0]) != 2 or rows[0][1] != ref
            or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", rows[0][0])):
        raise ValueError("origin feature ref evidence is ambiguous or malformed")
    remote_head = rows[0][0]
    if origin(primary) != verified:
        raise ValueError("origin changed before feature restoration")
    fetched = run(primary, "fetch", "--no-tags", "--no-write-fetch-head", "origin", remote_head)
    if fetched.returncode:
        raise ValueError("exact origin feature object fetch failed; preserve refs and retry exact allocation after diagnosis")
    if origin(primary) != verified:
        raise ValueError("origin changed during feature restoration; fetched objects may remain, allocation not created")
    commit = run(primary, "rev-parse", "--verify", remote_head + "^{commit}")
    if commit.returncode or commit.stdout.strip() != remote_head:
        raise ValueError("restored feature object is not the observed commit")
    if local_head and local_head != remote_head:
        ancestry = [run(primary, "merge-base", "--is-ancestor", left, right).returncode
                    for left, right in ((local_head, remote_head), (remote_head, local_head))]
        if any(code not in (0, 1) for code in ancestry) or 0 not in ancestry:
            raise ValueError("local and origin feature heads diverge; preserve both and reconcile the exact branch before recovery")
        print("Feature restoration preserves the local head; origin differs (normal branch integration remains separate).", file=sys.stderr)
    return local_head or remote_head


if __name__ == "__main__":
    try:
        print(start_point(*sys.argv[1:-1], no_fetch=sys.argv[-1] == "1"))
    except (OSError, ValueError) as exc:
        print("source restoration: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
