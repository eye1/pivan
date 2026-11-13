"""Explicit exact-target recovery; passive managed Git observation never calls this."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import stat
import subprocess
import sys
import time

import managed_tools as tools

CONFIRM_SECONDS = 60
LIMITATIONS = (
    "Current process/descriptor observations are not historical creator proof. "
    "Managed mutation admission does not exclude unmanaged writers: there is no atomic "
    "compare-and-unlink primitive, and an unmanaged replacement after the final check can race unlink. "
    "Recovery removes only the selected lock; it never retries Git or synchronizes."
)


DESCRIPTION = """Safely remove a stale Git index lock (.git/index.lock) in an exact checkout.

  1. pivan-harness git-index-lock inspect --checkout <exact physical checkout root>
     Read target/evidence. When eligible (no current holder or Git process) it
     returns a confirmation valid for 60 seconds.
  2. pivan-harness git-index-lock recover --checkout <same root> \\
       --expect '<confirmation>' --confirm-remove-lock
     Rechecks everything and removes only that lock.

Exit 0: present, already-absent or removed; exit 1: refused or partial.
JSON is indented on a terminal, one line when piped.

Limits: """ + LIMITATIONS


class Refused(RuntimeError):
    pass


def physical(value):
    return {"device": value.st_dev, "inode": value.st_ino, "mode": value.st_mode,
            "owner": value.st_uid, "links": value.st_nlink,
            "changedNs": value.st_ctime_ns, "modifiedNs": value.st_mtime_ns,
            "size": value.st_size}


def safe(value, *, directory=False):
    if (not (stat.S_ISDIR(value.st_mode) if directory else stat.S_ISREG(value.st_mode))
            or value.st_uid != os.geteuid() or value.st_mode & 0o022
            or (not directory and value.st_nlink != 1)):
        raise Refused("unsafe-type-ownership-or-links")
    return physical(value)


def named(parent, name):
    try:
        return safe(os.stat(name, dir_fd=parent, follow_symlinks=False))
    except FileNotFoundError:
        return None


@contextmanager
def target(executable, checkout, env):
    """Hold the physical index parent; retain routing and all effect identities."""
    root = Path(checkout)
    if not root.is_absolute() or root != root.resolve(strict=True):
        raise Refused("checkout-must-be-exact-physical-root")
    root_identity = safe(root.lstat(), directory=True)
    repository = tools.repository_identity(executable, ["-C", str(root)], True, env)
    if repository.get("reason") or repository.get("checkout") != str(root):
        raise Refused("checkout-routing-unresolved")
    index = Path(repository["index"]["path"])
    # Refuse exotic external index routing rather than broadening recovery roots.
    gitdir, common = (Path(repository[key]["path"]) for key in ("gitDir", "commonDir"))
    if not any(index.is_relative_to(boundary) for boundary in (root, gitdir, common)):
        raise Refused("external-index-routing-unsupported")
    descriptor = tools._directory(index.parent)
    try:
        snapshot = {"checkout": str(root), "root": root_identity,
                    "gitDir": {"path": str(gitdir), "physical": safe(gitdir.lstat(), directory=True)},
                    "commonDir": {"path": str(common), "physical": safe(common.lstat(), directory=True)},
                    "indexPath": str(index), "lockPath": str(index) + ".lock",
                    "parent": safe(os.fstat(descriptor), directory=True),
                    "index": named(descriptor, index.name),
                    "lock": named(descriptor, index.name + ".lock")}
        if physical(index.parent.stat()) != snapshot["parent"]:
            raise Refused("parent-replaced")
        yield snapshot, descriptor, index.name + ".lock"
    finally:
        os.close(descriptor)


def fingerprint(snapshot):
    # Directory mtimes change when the managed admission file is first created.
    # Bind their physical identities/modes/owners, not unrelated entry churn.
    result = dict(snapshot)
    for key in ("root", "parent"):
        result[key] = {k: snapshot[key][k] for k in ("device", "inode", "mode", "owner")}
    for key in ("gitDir", "commonDir"):
        result[key] = dict(snapshot[key], physical={k: snapshot[key]["physical"][k]
                                                  for k in ("device", "inode", "mode", "owner")})
    return result


def token(snapshot, issued):
    raw = json.dumps([issued, fingerprint(snapshot)], sort_keys=True, separators=(",", ":")).encode()
    return f"{issued}:{hashlib.sha256(raw).hexdigest()}"


def bounded(argv):
    """Bound both streams and time; refusal on warnings/partial acquisition."""
    child = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, start_new_session=True,
                             env={"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LC_ALL": "C"})
    output = {child.stdout: bytearray(), child.stderr: bytearray()}
    deadline = time.monotonic() + 3
    try:
        with selectors.DefaultSelector() as selector:
            for pipe in output:
                selector.register(pipe, selectors.EVENT_READ)
            while selector.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise Refused("process-holder-inspection-timeout")
                for key, _ in selector.select(remaining):
                    chunk = os.read(key.fileobj.fileno(), 4096)
                    if not chunk:
                        selector.unregister(key.fileobj)
                    else:
                        output[key.fileobj].extend(chunk)
                        if sum(map(len, output.values())) > 256 * 1024:
                            raise Refused("process-holder-inspection-limit")
        status = child.wait(timeout=max(0.001, deadline - time.monotonic()))
        return status, bytes(output[child.stdout]), bytes(output[child.stderr])
    except subprocess.TimeoutExpired as error:
        raise Refused("process-holder-inspection-timeout") from error
    finally:
        if child.poll() is None:
            os.killpg(child.pid, 9)
        child.wait()
        for pipe in output:
            pipe.close()


def current_evidence(snapshot):
    if sys.platform != "darwin":
        raise Refused("platform-holder-inspection-unsupported")
    # lsof's successful empty selection is exit 1, no diagnostics or records.
    status, raw, error = bounded(["/usr/sbin/lsof", "-n", "-P", "-F", "p", "--", snapshot["lockPath"]])
    if error or status not in (0, 1) or (status == 0 and not raw) or (status == 1 and raw):
        raise Refused("holder-inspection-incomplete")
    holders = []
    for line in raw.splitlines():
        if re.fullmatch(rb"p[1-9][0-9]*", line):
            holders.append(int(line[1:]))
        elif not holders or not re.fullmatch(rb"f[0-9]+", line):
            # lsof always emits file-set identifiers even when only p is
            # requested. Other/unknown records are not a complete inspection.
            raise Refused("holder-inspection-incomplete")
    status, raw, error = bounded(["/bin/ps", "-axo", "pid=,comm="])
    if status or error or not raw:
        raise Refused("process-inspection-incomplete")
    git_pids = []
    for line in raw.splitlines():
        columns = line.strip().split(None, 1)
        if len(columns) != 2 or not columns[0].isdigit():
            raise Refused("process-inspection-incomplete")
        name = os.path.basename(os.fsdecode(columns[1]))
        if name == "git" or name.startswith("git-"):
            git_pids.append(int(columns[0]))
    # Conservatively refuse any current Git, not only recorded/attributed Git.
    pids = sorted(set(holders + git_pids))
    processes = [tools.process_identity(pid) for pid in pids]
    return {"observedAt": time.time(), "holderPids": holders, "gitPids": git_pids,
            "processes": processes, "availability": "available",
            "scope": "macOS lsof exact path plus system process command names; not creator proof"}


@contextmanager
def mutation_admission(snapshot):
    """Join the existing native/task-creation common-directory fence, no wait."""
    common = Path(snapshot["commonDir"]["path"])
    parent = tools._directory(common)
    fd = -1
    name = "pivan-creation-mutation.lock"
    try:
        try:
            fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
        except FileExistsError:
            fd = os.open(name, os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        held = safe(os.fstat(fd))
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise Refused("managed-mutation-busy") from error
        if named(parent, name) != held or physical(common.stat()) != physical(os.fstat(parent)):
            raise Refused("managed-admission-replaced")
        yield
    finally:
        if fd >= 0:
            os.close(fd)
        os.close(parent)


def inspect(executable, checkout, env):
    result = {"disposition": "refused", "mutation": "none", "limitations": LIMITATIONS,
              "expectedEffect": "Remove only this exact index lock, after fresh explicit confirmation; no Git retry or sync."}
    try:
        with target(executable, checkout, env) as (snapshot, _, _):
            result["target"] = snapshot
            evidence = (current_evidence(snapshot) if snapshot["lock"] is not None else
                        {"availability": "not-required", "reason": "no-lock-no-recovery", "holderPids": [], "gitPids": []})
            result["evidence"] = evidence
            # Re-resolve after probes; inspection grants no mutation permission.
            with target(executable, checkout, env) as (after, _, _):
                if fingerprint(snapshot) != fingerprint(after):
                    raise Refused("target-changed-during-inspection")
            result["disposition"] = "present" if snapshot["lock"] else "already-absent"
            result["eligible"] = bool(snapshot["lock"] and not evidence["holderPids"] and not evidence["gitPids"])
            if result["eligible"]:
                result["confirmation"] = token(snapshot, int(time.time()))
                result["expiresAfterSeconds"] = CONFIRM_SECONDS
    except (Refused, OSError, ValueError, KeyError) as error:
        result["reason"] = str(error) if isinstance(error, Refused) else "target-or-evidence-unavailable"
    return result


def recover(executable, checkout, expected, confirmed, env):
    result = {"disposition": "refused", "mutation": "none", "limitations": LIMITATIONS}
    try:
        if not confirmed or not expected or not re.fullmatch(r"[0-9]{10}:[0-9a-f]{64}", expected):
            raise Refused("fresh-exact-target-confirmation-required")
        issued = int(expected.split(":")[0])
        if not 0 <= time.time() - issued <= CONFIRM_SECONDS:
            raise Refused("confirmation-expired")
        with target(executable, checkout, env) as (before, _, _):
            result["target"] = before
            if before["lock"] is None:
                result.update(disposition="already-absent", reason="no-lock-no-mutation")
                return result
            if token(before, issued) != expected:
                raise Refused("confirmation-target-changed")
            with mutation_admission(before):
                with target(executable, checkout, env) as (snapshot, parent, name):
                    if token(snapshot, issued) != expected:
                        raise Refused("target-changed-after-admission")
                    evidence = current_evidence(snapshot)
                    result["evidence"] = evidence
                    if evidence["holderPids"] or evidence["gitPids"]:
                        raise Refused("possible-active-owner")
                    # Routing, index and lock are checked again after slow probes.
                    with target(executable, checkout, env) as (last, _, _):
                        if token(last, issued) != expected:
                            raise Refused("target-changed-before-unlink")
                    if not 0 <= time.time() - issued <= CONFIRM_SECONDS:
                        raise Refused("confirmation-expired")
                    if named(parent, name) != snapshot["lock"]:
                        raise Refused("lock-replaced-before-unlink")
                    try:
                        os.unlink(name, dir_fd=parent)
                    except OSError:
                        # An interrupted effect may have happened. Observe, never
                        # replay it or invent rollback/success from the exception.
                        result.update(disposition="partial", mutation="unlink-outcome-unknown")
                        if named(parent, name) == snapshot["lock"]:
                            result.update(disposition="refused", mutation="none")
                        raise
                    result.update(disposition="removed", mutation="lock-unlinked")
                    # Never retry unlink or delete an arriving replacement.
                    if named(parent, name) is not None:
                        result.update(disposition="partial", reason="lock-present-after-unlink")
                    with target(executable, checkout, env) as (after, _, _):
                        if after["index"] != before["index"]:
                            result.update(disposition="partial", reason="index-changed-after-unlink")
    except (Refused, OSError, ValueError, KeyError) as error:
        result.update(disposition="partial" if result["mutation"] != "none" else "refused",
                      reason=str(error) if isinstance(error, Refused) else "target-or-effect-unavailable")
    result["recordingHealth"] = tools.recording_health(env)
    return result


def main(args, env):
    parser = argparse.ArgumentParser(prog="pivan-harness git-index-lock", description=DESCRIPTION,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=("inspect", "recover"))
    parser.add_argument("--checkout", required=True, help="Exact absolute physical checkout root")
    parser.add_argument("--expect", help="Fresh token from inspect for this unchanged target")
    parser.add_argument("--confirm-remove-lock", action="store_true", help="Explicitly confirm the described single-lock removal and race limits")
    options = parser.parse_args(args)
    executable = tools.select("git")["path"]
    result = (inspect(executable, options.checkout, env) if options.action == "inspect" else
              recover(executable, options.checkout, options.expect, options.confirm_remove_lock, env))
    print(json.dumps(result, sort_keys=True, indent=2 if sys.stdout.isatty() else None))
    return 0 if result["disposition"] in ("present", "already-absent", "removed") else 1
