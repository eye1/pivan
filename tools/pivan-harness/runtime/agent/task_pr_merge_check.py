from contextlib import contextmanager
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time

import task_pr_merge_io as io
from task_pr_merge_rules import OUTPUT_LIMIT, SHA, Refusal, entry_status, not_run_lines

ENTRY = ".pivan/merge-checks"
LIMIT_SECONDS = 60
REMOTE_SECONDS = 30
INTERRUPTS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)


@contextmanager
def interrupts_unwind():
    def unwind(number, _frame):
        for each in INTERRUPTS:
            signal.signal(each, signal.SIG_IGN)
        raise SystemExit(128 + number)

    previous = {number: signal.getsignal(number) for number in INTERRUPTS}
    try:
        for number, handler in previous.items():
            if handler != signal.SIG_IGN:
                signal.signal(number, unwind)
        yield
    finally:
        for number, handler in previous.items():
            signal.signal(number, handler)


def tail(handle):
    handle.seek(max(handle.seek(0, os.SEEK_END) - OUTPUT_LIMIT, 0))
    return handle.read().decode(errors="replace")


def run_group(argv, cwd, environment, seconds, out, err):
    child = subprocess.Popen(argv, cwd=cwd, env=environment, stdin=subprocess.DEVNULL,
                             stdout=out, stderr=err, start_new_session=True)
    try:
        return child.wait(timeout=seconds)
    finally:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except OSError:
            pass
        child.wait()


def fetch(repo, commit):
    argv = ["git", "-C", str(repo), "fetch", "--quiet", "--refmap=", "--no-write-fetch-head", "--no-prune",
            "--no-prune-tags", "--no-tags", "--no-recurse-submodules", "origin", commit]
    with tempfile.TemporaryFile() as log:
        try:
            code = run_group(argv, repo, io.command_environment(), REMOTE_SECONDS, log, log)
        except subprocess.TimeoutExpired:
            raise Refusal(f"fetch of {commit[:12]} did not finish within {REMOTE_SECONDS} seconds") from None
        if code:
            raise Refusal(tail(log).strip()[-300:] or f"fetch of {commit[:12]} failed")


def base_tip(repo, repository, base_name):
    response = io.run(["gh", "api", f"repos/{repository}/git/ref/heads/{base_name}"], repo, timeout=REMOTE_SECONDS)
    try:
        tip = str(json.loads(response.stdout)["object"]["sha"])
    except (ValueError, KeyError, TypeError):
        tip = ""
    if not SHA.fullmatch(tip):
        raise Refusal(f"GitHub did not return the tip of {base_name}")
    return tip


def succeeds(repo, *args):
    return io.run(["git", "-C", str(repo), *args], repo, check=False).returncode == 0


def is_ancestor(repo, base, head):
    code = io.run(["git", "-C", str(repo), "merge-base", "--is-ancestor", base, head], repo, check=False).returncode
    if code not in (0, 1):
        raise Refusal("cannot compare the PR head with the fetched base")
    return code == 0


def run_entry(source, tree):
    environment = {**io.command_environment(), "PIVAN_MERGE_SOURCE": str(source)}
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        try:
            code = run_group([str(tree / ENTRY)], tree, environment, LIMIT_SECONDS, out, err)
        except OSError as exc:
            return {"status": "incomplete", "notRun": [f"{ENTRY} could not start: {exc.strerror}"]}
        except subprocess.TimeoutExpired:
            return {"status": "incomplete", "notRun": [f"{ENTRY} did not finish within {LIMIT_SECONDS} seconds"]}
        status = entry_status(code)
        if status == "failed":
            return {"status": status, "output": (tail(out) + tail(err))[-OUTPUT_LIMIT:].strip()}
        if status == "incomplete":
            return {"status": status, "notRun": not_run_lines(tail(out), ENTRY, code)}
        return {"status": status}


def check_tree(source, base_name, base, head, scratch):
    tree = scratch / "tree"
    common = io.git(source, "rev-parse", "--path-format=absolute", "--git-common-dir")
    io.run(["git", "clone", "--shared", "--no-checkout", "--quiet", common, str(tree)], scratch)
    merged = io.run(["git", "-C", str(tree), "merge-tree", "--write-tree", "--name-only", "--no-messages",
                     base, head], tree, check=False)
    lines = merged.stdout.splitlines()
    if merged.returncode == 1:
        return {"status": "conflict", "output": "\n".join(lines[1:])[:OUTPUT_LIMIT]}
    if merged.returncode or not lines:
        raise Refusal(merged.stderr.strip()[:300] or "cannot build the merged tree")
    commit = io.git(tree, "-c", "user.name=Pivan", "-c", "user.email=pivan@localhost.invalid",
                    "-c", "commit.gpgSign=false", "commit-tree", lines[0], "-p", base, "-p", head,
                    "-m", "Merged result")
    io.git(tree, "-c", "core.hooksPath=/dev/null", "checkout", "--quiet", "--detach", commit)
    io.git(tree, "update-ref", f"refs/remotes/origin/{base_name}", base)
    if not (tree / ENTRY).is_file():
        return {"status": "not-configured"}
    return run_entry(source, tree)


def is_local(repo, commit):
    return succeeds(repo, "cat-file", "-e", f"{commit}^{{commit}}")


def lists_checks(repo, repository, commit):
    if is_local(repo, commit):
        return succeeds(repo, "cat-file", "-e", f"{commit}:{ENTRY}")
    response = io.run(["gh", "api", f"repos/{repository}/contents/{ENTRY}?ref={commit}", "--silent"], repo,
                      check=False, timeout=REMOTE_SECONDS)
    if response.returncode and "HTTP 404" not in response.stderr:
        raise Refusal(response.stderr.strip()[:300] or "cannot ask GitHub for the check list")
    return not response.returncode


def compare(repo, repository, base_name, head, result):
    base = result["base"] = base_tip(repo, repository, base_name)
    missing = [commit for commit in (head, base) if not is_local(repo, commit)]
    if not missing and is_ancestor(repo, base, head):
        return {"status": "not-needed"}
    if not any(lists_checks(repo, repository, commit) for commit in (head, base)):
        return {"status": "not-configured"}
    for commit in missing:
        fetch(repo, commit)
    if missing and is_ancestor(repo, base, head):
        return {"status": "not-needed"}
    with tempfile.TemporaryDirectory(prefix="pivan-merge-check-") as directory:
        return check_tree(repo, base_name, base, head, Path(directory).resolve())


def check_merged_result(repo, repository, base_name, head):
    started = time.monotonic()
    result = {"status": "incomplete", "base": None, "notRun": [], "output": ""}
    with interrupts_unwind():
        try:
            result.update(compare(repo, repository, base_name, head, result))
        except (Refusal, OSError) as exc:
            result["notRun"] = [f"merged result could not be checked: {str(exc)[:300]}"]
    result["seconds"] = round(time.monotonic() - started, 1)
    return result
