from __future__ import annotations

import os
from pathlib import Path
import signal
import subprocess
import sys
import uuid

import managed_tools
from workspace_publish_rules import Refusal, require_safe_environment


def require_live_git_environment():
    require_safe_environment(os.environ)


class WorkspacePublishGit:
    def __init__(self, root):
        self.root = root
        self.operations = []
        self.uncertain = False
        self.env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1")


def publication_id():
    return uuid.uuid4().hex


def run(session, *args, index=None, check=True, input=None):
    operation = uuid.uuid4().hex
    session.operations.append(operation)
    env = session.env.copy()
    if index is not None:
        env["GIT_INDEX_FILE"] = str(index)
    env = managed_tools.helper_git_environment(env, private_index=index is not None)
    argv = [sys.executable, str(Path(managed_tools.__file__)), "helper-run", "git", operation,
            "-C", str(session.root), "-c", "diff.autoRefreshIndex=false",
            "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", *args]
    child = subprocess.Popen(argv, env=env, stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    try:
        stdout, stderr = child.communicate(input, timeout=120)
    except subprocess.TimeoutExpired as error:
        session.uncertain = args[0] in {"commit", "push"}
        os.killpg(child.pid, signal.SIGTERM)
        try:
            child.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.communicate()
        raise Refusal(f"Git {args[0]} timed out; effect unknown. Observe the original operation before recovery.") from error
    result = subprocess.CompletedProcess(argv, child.returncode, stdout, stderr)
    if check and result.returncode:
        detail = (result.stderr or result.stdout).decode("utf-8", "replace")[:1200]
        raise Refusal(f"Git {args[0]} refused ({result.returncode}): {detail}")
    return result.stdout if check else result


def text(session, *args, index=None):
    return os.fsdecode(run(session, *args, index=index)).strip()


def nul_fields(data):
    return [os.fsdecode(field) for field in data.split(b"\x00")]


def encode_paths(paths):
    return b"".join(os.fsencode(p) + b"\x00" for p in paths)
