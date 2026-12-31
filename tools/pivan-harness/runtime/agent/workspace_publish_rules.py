from __future__ import annotations

from pathlib import PurePosixPath
import re

MARKER = "Pivan-Workspace-Publish: "
SHA = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?\Z")
REDIRECTING_GIT_KEYS = {
    "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE",
    "GIT_SHALLOW_FILE", "GIT_REPLACE_REF_BASE", "GIT_NO_REPLACE_OBJECTS",
    "GIT_GRAFT_FILE", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
}


class Refusal(ValueError):
    pass


def require_safe_environment(environment):
    for key, value in environment.items():
        if value and (key.startswith("GIT_CONFIG") or key in REDIRECTING_GIT_KEYS):
            raise Refusal(f"Unset {key}; use the exact selected workspace repository.")


def require_main(ref):
    if ref != "refs/heads/main":
        raise Refusal("Explicit workspace publication requires main, not a wrong/detached branch.")


def require_origin(urls, push_urls, previous):
    if push_urls != urls:
        raise Refusal("Fetch/push URL rewrite mismatch; reconcile origin explicitly.")
    if len(urls) != 1 or not urls[0] or urls[0].startswith("-"):
        raise Refusal("Require one explicit origin URL.")
    if previous is not None and previous != urls[0]:
        raise Refusal("Origin URL changed.")
    return urls[0]


def parse_remote_head(rows):
    if len(rows) != 1 or rows[0].split()[1:] != ["refs/heads/main"]:
        raise Refusal("Remote main is missing or ambiguous.")
    return rows[0].split()[0]


def literal_parts(value):
    pure = PurePosixPath(value)
    if (not value or pure.is_absolute() or str(pure) != value
            or any(p in {".", "..", ".git"} for p in pure.parts)
            or "\x00" in value or "\n" in value or "\r" in value):
        raise Refusal(f"Require concrete literal workspace-relative file paths: {value!r}")
    return pure.parts


def unique_selection(paths):
    selected = list(dict.fromkeys(paths))
    if not selected:
        raise Refusal("An explicit nonempty file selection is required.")
    return selected


def require_visible_entry(tracked, value):
    if tracked and (tracked[:1] != b"H" or b"\x00" in tracked[:-1]):
        raise Refusal(f"Selected hidden-index flags/ambiguous entry: {value!r}")


def require_regular_entry(entries, value):
    if entries and entries.split(b" ", 1)[0] not in {b"100644", b"100755"}:
        raise Refusal(f"Selected symlink/gitlink index entry: {value!r}")


def partial_selection(endpoints, selected):
    return endpoints.intersection(selected) and not endpoints.issubset(selected)


def rename_probe_candidates(status, selected):
    i = 0
    deleted, untracked = set(), set()
    while i < len(status) and status[i]:
        row = status[i]
        name = row[3:]
        endpoints = {name}
        if "D" in row[:2]:
            deleted.add(name)
        if row[:2] == "??":
            untracked.add(name)
        if "R" in row[:2] or "C" in row[:2]:
            i += 1
            endpoints.add(status[i])
        if partial_selection(endpoints, selected):
            raise Refusal("Rename/copy requires both exact endpoints in the approved selection.")
        i += 1
    if (deleted - set(selected) and untracked.intersection(selected)
            or deleted.intersection(selected) and untracked - set(selected)):
        return untracked
    return None


def require_rename_endpoints(changes, selected):
    position = 0
    while position < len(changes) and changes[position]:
        kind = changes[position]
        count = 2 if kind.startswith(("R", "C")) else 1
        endpoints = set(changes[position + 1:position + count + 1])
        if count == 2 and partial_selection(endpoints, selected):
            raise Refusal("Unstaged rename requires both exact endpoints in the approved selection.")
        position += count + 1


def require_recovery_sha(commit):
    if not SHA.fullmatch(commit):
        raise Refusal("Recovery requires the full original commit SHA.")


def recovery_parent(parents):
    if len(parents) != 2:
        raise Refusal("Recovery requires one original commit with exactly one parent.")
    return parents[1]


def require_publication_marker(message):
    if not re.search(r"(?m)^Pivan-Workspace-Publish: [0-9a-f]{32}$", message):
        raise Refusal("Not an original workspace-publish commit; reconcile via the normal workflow.")


def require_original_selection(paths, selected):
    changed = {path for path in paths if path}
    if selected is not None and changed != set(selected):
        raise Refusal("Recovery selection must equal the original commit's exact changed paths.")


def require_resume_head(head, commit):
    if head != commit:
        raise Refusal("HEAD differs from the original commit; no recovery push admitted.")


def require_resume_parent(remote, parent):
    if remote != parent:
        raise Refusal("Remote advanced/diverged; reconcile the original commit, do not republish ancestry.")


def require_published_ancestry(head, remote):
    if head != remote:
        raise Refusal(f"Unpublished/behind ancestry refused before commit: local={head}, remote={remote}. Reconcile normally.")


def noop_provenance_item(path, history):
    item = {"path": path, "commit": None, "subject": None, "remoteConfirmed": None}
    if history:
        sha, subject = history.split(b"\x00", 1)
        commit = sha.decode("ascii")
        if SHA.fullmatch(commit):
            item.update(commit=commit, subject=subject.decode("utf-8", "replace"), remoteConfirmed=True)
    return item


def noop_detail(provenance):
    details = "; ".join(
        f"{item['path']!r}: {item['commit']} — {item['subject']} (confirmed on origin/main)"
        if item['commit'] else f"{item['path']!r}: history unavailable"
        for item in provenance
    )
    return f"Selected working files equal HEAD; no commit or push created. {details}"


def exception_state(push_attempted, uncertain, commit):
    return "unknown" if push_attempted or uncertain else "local" if commit else "refused"


def exception_detail(failure, error):
    return ((failure + "\n" if failure else "") + str(error))[:2400]


def publish_result(state, next_action, *, workspace, commit, created, push_attempted,
                   index_reconciled, operations, failure):
    operation_ids = list(operations)
    operation_detail = ({"operationCount": len(operation_ids)} if state in {"published", "no-op"}
                        else {"operationIds": operation_ids})
    return {"state": state, "workspace": workspace, "commit": commit,
            "localCreated": created, "pushAttempted": push_attempted,
            "indexReconciled": index_reconciled, "remote": "origin", "ref": "refs/heads/main",
            **operation_detail, "failure": failure, "nextAction": next_action}
