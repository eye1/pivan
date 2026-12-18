from __future__ import annotations

import os
import signal
import subprocess

from git_probe import run_git_probe
from workspace_publish_rules import require_safe_environment
from task_base_recovery_rules import patch_edits


class GitFailure(ValueError):
    pass


def require_environment():
    require_safe_environment(os.environ)


def run(root, *args, allowed=(0,), write=False):
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0", GIT_NO_REPLACE_OBJECTS="1")
    options = ("-c", "core.fsmonitor=false", "-c", "submodule.recurse=false", "-c", "rerere.enabled=false", *args)
    try:
        if write:
            result = mutation(root, options, env)
        else:
            result = run_git_probe(root, *options, env=env, timeout=30)
    except subprocess.TimeoutExpired as exc:
        tail = "; effects may remain, inspect before retrying" if write else ""
        raise GitFailure(f"Git {args[0]} timed out{tail}") from exc
    if result.returncode not in allowed:
        detail = os.fsdecode(result.stderr or result.stdout).strip()[:800]
        raise GitFailure(f"Git {args[0]} failed ({result.returncode}): {detail}")
    return result


def mutation(root, options, env):
    argv = ["git", "-C", str(root), *options]
    with subprocess.Popen(argv, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, start_new_session=True) as child:
        try:
            stdout, stderr = child.communicate(timeout=120)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGTERM)
            try:
                child.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.communicate()
            raise
    return subprocess.CompletedProcess(argv, child.returncode, stdout, stderr)


def text(root, *args, **kwargs):
    return os.fsdecode(run(root, *args, **kwargs).stdout).rstrip("\n")


def names(root, *args):
    return sorted({os.fsdecode(name) for name in run(root, *args).stdout.split(b"\0") if name})


def diff_paths(root, before, after):
    return names(root, "diff", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", before, after, "--")


def diff_check(root, base, head):
    result = run(root, "diff", "--check", "--no-ext-diff", f"{base}...{head}", "--", allowed=(0, 2))
    return os.fsdecode(result.stdout).splitlines()


def is_ancestor(root, before, after):
    return run(root, "merge-base", "--is-ancestor", before, after, allowed=(0, 1)).returncode == 0


def fetch(root, base_ref, tracking):
    run(root, "fetch", "--no-tags", "--no-prune", "--no-prune-tags", "--no-recurse-submodules",
        "--no-write-fetch-head", "--no-auto-maintenance", "--refmap=", "origin", f"+{base_ref}:{tracking}", write=True)
    return text(root, "rev-parse", "--verify", f"{tracking}^{{commit}}")


def merge(root, head):
    return run(root, "merge", "--ff", "--no-edit", "--no-autostash", "--no-overwrite-ignore",
               head, allowed=(0, 1), write=True)


def patch(root, before, after):
    return patch_edits(run(root, "diff", "--binary", "--full-index", "--no-color", "--no-ext-diff",
                           "--no-textconv", "--no-renames", "--no-relative", "--ignore-submodules=none",
                           "--src-prefix=a/", "--dst-prefix=b/", "--no-indent-heuristic", "--unified=0",
                           "--inter-hunk-context=0", before, after, "--").stdout)


def stage_pick(root, commit):
    return run(root, "cherry-pick", "--no-commit", "--no-rerere-autoupdate", commit, allowed=(0, 1), write=True)


def commit_pick(root, commit):
    run(root, "commit", "--reuse-message", commit, write=True)
    return text(root, "rev-parse", "--verify", "HEAD^{commit}")
