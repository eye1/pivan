from contextlib import contextmanager
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time

import task_pr_merge_io as io
from task_pr_merge_rules import OUTPUT_LIMIT, Refusal, entry_status, fetch_receipt, not_run_lines

ENTRY = ".pivan/merge-checks"
LIMIT_SECONDS = 60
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


def fetch(repo, ref):
    return io.run(["git", "-C", str(repo), "fetch", "--porcelain", "--refmap=", "--no-prune", "--no-prune-tags",
                   "--no-tags", "--no-recurse-submodules", "origin", ref], repo, timeout=120)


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
            child = subprocess.Popen([str(tree / ENTRY)], cwd=tree, env=environment, stdin=subprocess.DEVNULL,
                                     stdout=out, stderr=err, start_new_session=True)
        except OSError as exc:
            return {"status": "incomplete", "notRun": [f"{ENTRY} could not start: {exc.strerror}"]}
        try:
            code = child.wait(timeout=LIMIT_SECONDS)
        except subprocess.TimeoutExpired:
            return {"status": "incomplete", "notRun": [f"{ENTRY} did not finish within {LIMIT_SECONDS} seconds"]}
        finally:
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except OSError:
                pass
            child.wait()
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


def compare(repo, base_name, head, result):
    base = fetch_receipt(fetch(repo, f"refs/heads/{base_name}").stdout.splitlines())
    result["base"] = base
    if not succeeds(repo, "cat-file", "-e", f"{head}^{{commit}}"):
        fetch(repo, head)
    if is_ancestor(repo, base, head):
        return {"status": "not-needed"}
    if not any(succeeds(repo, "cat-file", "-e", f"{revision}:{ENTRY}") for revision in (base, head)):
        return {"status": "not-configured"}
    with tempfile.TemporaryDirectory(prefix="pivan-merge-check-") as directory:
        return check_tree(repo, base_name, base, head, Path(directory).resolve())


def check_merged_result(repo, base_name, head):
    started = time.monotonic()
    result = {"status": "incomplete", "base": None, "notRun": [], "output": ""}
    with interrupts_unwind():
        try:
            result.update(compare(repo, base_name, head, result))
        except (Refusal, OSError) as exc:
            result["notRun"] = [f"merged result could not be checked: {str(exc)[:300]}"]
    result["seconds"] = round(time.monotonic() - started, 1)
    return result
