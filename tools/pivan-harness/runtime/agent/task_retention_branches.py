"""Disposable closed-task origin refs; current associations, exact-SHA effects.

One sweep-local current catalog and repository/default observation replaces
history/delivery permission. Effects pin the observed origin and physical clone,
compare-delete one SHA, and reconcile uncertain attempts without same-sweep replay.
No local ref/config/history mutation or server-protection bypass is permitted.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from repository_paths import canonical_root, repository_path
from worktree_paths import normalize_segment
from task_completion import read_regular
from task_resource_fence import verify_admission, verify_maintenance
from task_retention_policy import current_closure, iso
from task_scratch import no_symlink_components, path_identity

AGE_SECONDS = 604800
CANDIDATE_LIMIT = 64
REPOSITORY_DIAGNOSTICS = 64
SHA = re.compile(r"[a-f0-9]{40}(?:[a-f0-9]{24})?")
ERRORS = (OSError, ValueError, RuntimeError, TypeError, KeyError, AttributeError, IndexError,
          OverflowError, subprocess.SubprocessError)
SHARED = {"main", "master", "trunk", "dev", "develop", "development", "staging", "stage",
          "production", "prod", "release", "releases", "shared", "integration", "stable", "qa", "uat"}


class Budget:
    def __init__(self, retention, app_pid=None, parent_stream=None):
        self.retention, self.app_pid, self.parent_stream = retention, app_pid, parent_stream
        self.deadline = None
        self.candidate_deadline = None
        self.contexts = {}
        self.plans = {}
        self.groups = {}
        self.unresolved_claims = {}

    def start(self):
        if self.deadline is None:
            self.deadline = time.monotonic() + 240
            self.candidate_deadline = self.deadline

    def begin(self):
        self.start()
        self.candidate_deadline = min(self.deadline, time.monotonic() + 60)

    def timeout(self):
        self.start()
        if self.retention.cancelled(self.app_pid, self.parent_stream):
            raise ValueError("workspace sweep cancelled before branch operation")
        remaining = min(self.deadline, self.candidate_deadline) - time.monotonic()
        if remaining <= 0:
            raise ValueError("origin branch probe budget exhausted; retry next hour")
        return min(15, remaining)


def run(budget, primary, *args, allowed=(0,)):
    result = subprocess.run(list(args), cwd=primary, capture_output=True, text=True,
                            timeout=budget.timeout(), check=False,
                            env={**os.environ, "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0",
                                 "GCM_INTERACTIVE": "never", "GH_PROMPT_DISABLED": "1"})
    if max(len(result.stdout), len(result.stderr)) > 2 * 1024 * 1024:
        raise ValueError("origin branch probe output exceeds safety bound")
    if result.returncode not in allowed:
        raise ValueError(f"origin branch {args[0]} probe refused (exit {result.returncode})")
    return result


def git(budget, primary, *args, allowed=(0,)):
    return run(budget, primary, "git", "-C", str(primary), *args, allowed=allowed).stdout.strip()


def api(budget, primary, endpoint):
    """Only essential repository/default identity is requested, once per binding."""
    result = run(budget, primary, "gh", "api", "--hostname", "github.com", "--include", endpoint,
                 allowed=(0, 1, 2, 4))
    header, separator, body = result.stdout.replace("\r\n", "\n").partition("\n\n")
    first = header.splitlines()[0] if header else ""
    if not separator or not re.fullmatch(r"HTTP/\S+ 200(?: [^\n]*)?", first) or result.returncode:
        raise ValueError("origin provider repository/default identity unavailable; preserve")
    try:
        return json.loads(body)
    except (ValueError, TypeError):
        raise ValueError("origin provider malformed repository JSON; preserve") from None


def provider_repository(url):
    if url.startswith("git@github.com:"):
        path = url[len("git@github.com:"):]
    else:
        try:
            parsed = urlparse(url)
            port = parsed.port
        except ValueError:
            raise ValueError("origin provider identity unavailable or unsupported") from None
        if (parsed.scheme not in ("https", "ssh") or parsed.hostname != "github.com"
                or parsed.password or port or parsed.query or parsed.fragment
                or (parsed.scheme == "https" and parsed.username)
                or (parsed.scheme == "ssh" and parsed.username != "git")):
            raise ValueError("origin provider identity unavailable or unsupported")
        path = parsed.path.lstrip("/")
    path = path.removesuffix(".git")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", path):
        raise ValueError("invalid origin repository identity")
    return path


def valid_ref(budget, primary, branch):
    if not isinstance(branch, str) or not branch or branch.startswith("-"):
        raise ValueError("invalid task branch name")
    budget.timeout()
    validated = getattr(budget, "validated_refs", None)
    if validated is None:
        validated = budget.validated_refs = set()
    if branch not in validated:
        git(budget, primary, "check-ref-format", "refs/heads/" + branch)
        if len(validated) >= 512:
            validated.clear()
        validated.add(branch)
    return "refs/heads/" + branch


def repository(budget, name, root):
    """Bind the selected workspace explicitly; never rescue it via another clone."""
    if not isinstance(name, str) or not name:
        raise ValueError("repository resolution: missing canonical repository name")
    no_symlink_components(root, root)
    if Path(git(budget, root, "rev-parse", "--show-toplevel")) != root:
        raise ValueError("repository resolution: selected workspace top-level mismatch")
    urls = git(budget, root, "config", "--get-all", "remote.origin.url", allowed=(0, 1)).splitlines()
    selected = False
    for url in urls:
        try:
            label = provider_repository(url).split("/")[1]
        except ValueError:
            continue
        selected |= normalize_segment(label) == normalize_segment(name.removesuffix(".git"))
    if selected and len(urls) != 1:
        raise ValueError("repository resolution: ambiguous selected workspace origin")
    if not selected and normalize_segment(root.name) == normalize_segment(name.removesuffix(".git")):
        raise ValueError("repository resolution: selected workspace origin/label mismatch")
    primary = root if selected else repository_path(name)
    no_symlink_components(primary, root if selected else canonical_root())
    if Path(git(budget, primary, "rev-parse", "--show-toplevel")) != primary:
        raise ValueError("primary repository identity unavailable")
    origin = git(budget, primary, "remote", "get-url", "--all", "origin").splitlines()
    push = git(budget, primary, "remote", "get-url", "--push", "--all", "origin").splitlines()
    if len(origin) != 1 or push != origin:
        raise ValueError("ambiguous or different origin push identity")
    provider = provider_repository(origin[0])
    common = Path(git(budget, primary, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    no_symlink_components(common, primary)
    if common != primary / ".git":
        raise ValueError("repository resolution: primary/common-Git topology mismatch")
    return primary, origin[0], provider, [path_identity(primary), str(common), path_identity(common)]


def catalog(root, retention, cache=None):
    from task_retention_worktrees import PlanningClaims
    claims = getattr(retention, "claims", None)
    if claims is None:
        claims = retention.claims = PlanningClaims(root, retention.canonical_tasks(root))
    return claims.records


def base_branch(value):
    return value.removeprefix("origin/") if isinstance(value, str) else value


def task_tokens(branch):
    return {"T" + value for value in re.findall(r"(?:^|[^A-Za-z0-9])[tT]([0-9]{4})(?=$|[^A-Za-z0-9])", branch)}


def qualified_task_pairs(branch):
    """Adjacent epic/task tokens only; never combine independent name hints."""
    return {(epic.upper(), task.upper()) for epic, task in re.findall(
        r"(?:^|[^A-Za-z0-9])([eE][0-9]{4})[^A-Za-z0-9]+([tT][0-9]{4})(?=$|[^A-Za-z0-9])", branch)}


def remote_head(budget, primary, ref, origin="origin"):
    output = git(budget, primary, "ls-remote", "--refs", origin, ref)
    if not output:
        return None
    parts = output.splitlines()
    values = parts[0].split()
    if len(parts) != 1 or len(values) != 2 or values[1] != ref or not SHA.fullmatch(values[0]):
        raise ValueError("malformed current origin SHA/ref")
    return values[0]


def remote_heads(budget, primary):
    heads = {}
    for line in git(budget, primary, "ls-remote", "--heads", "origin").splitlines():
        values = line.split()
        if (len(values) != 2 or not SHA.fullmatch(values[0]) or not values[1].startswith("refs/heads/")
                or values[1] in heads or len(heads) >= 16384):
            raise ValueError("malformed/duplicate/bounded origin heads inventory")
        heads[values[1]] = values[0]
    return heads


def hourly_rotation(values, now):
    count = max(1, len(values))
    stride = CANDIDATE_LIMIT
    while math.gcd(stride, count) != 1:
        stride -= 1
    start = (int(now.timestamp()) // 3600 * stride) % count
    return values[start:] + values[:start]


def live_candidates(root, associations, retention, budget, now):
    names = sorted({repo.get("name") for _, repo in associations if isinstance(repo.get("name"), str) and repo["name"]}
                 | getattr(budget, "pending_names", set()))
    if len(names) > 64:
        raise ValueError("configured branch repository bound exhausted")
    inventories, candidates, diagnostics, seen = {}, [], [], set()
    for name in hourly_rotation(names, now):
        budget.begin()
        try:
            primary, origin, provider, identity = repository(budget, name, root)
            context = {"primary": primary, "origin": origin, "provider": provider, "identity": identity}
            budget.contexts[name] = context
            key = (str(primary), origin)
            if key in seen:
                previous = next((value for value in budget.contexts.values()
                                 if value is not context and (str(value["primary"]), value["origin"]) == key), None)
                if previous is None or "heads" not in previous:
                    raise ValueError("repository inventory unavailable through the same binding; preserve")
                context.update(previous)
                continue
            seen.add(key)
            info = api(budget, primary, f"repos/{provider}")
            if (not isinstance(info, dict) or info.get("full_name", "").lower() != provider.lower()
                    or type(info.get("id")) is not int or info["id"] <= 0
                    or not isinstance(info.get("default_branch"), str) or not info["default_branch"]):
                raise ValueError("provider default/repository identity unavailable")
            valid_ref(budget, primary, info["default_branch"])
            context["default"] = info["default_branch"]
            heads = context["heads"] = remote_heads(budget, primary)
            inventories[name] = heads
        except ERRORS as exc:
            budget.contexts.pop(name, None)
            diagnostics.append({"task": None, "resource": "origin-branch", "repository": name,
                                "remote": "origin", "state": "skipped", "reason": str(exc)[:500]})
    # Index current claims once after all configured bindings are known. Known
    # same-origin aliases share conflicts; an unresolved exact claimant retains
    # that ref without making unrelated missing metadata a wildcard owner.
    for task, repo in associations:
        name = repo.get("name")
        if name in budget.contexts:
            provider = budget.contexts[name]["provider"].lower()
            group = budget.groups.setdefault(provider, {"features": {}, "tasks": {}, "hints": {}, "pairs": {}, "bases": set()})
            feature, base = repo.get("featureBranch"), base_branch(repo.get("baseBranch"))
            # Keep positive claims even on incomplete rows; unrelated absence
            # is not a wildcard veto. Validate essentials on the selected owner.
            if isinstance(base, str) and base:
                group["bases"].add(base)
            if isinstance(feature, str) and feature:
                group["features"].setdefault(feature, set()).add(task)
            group["tasks"].setdefault(task, []).append(repo)
            group["hints"].setdefault(task.name[:5].upper(), set()).add(task)
            pair = (task.parent.name[:5].upper(), task.name[:5].upper())
            group["pairs"].setdefault(pair, set()).add(task)
        else:
            for value in (repo.get("featureBranch"), base_branch(repo.get("baseBranch"))):
                if isinstance(value, str) and value:
                    budget.unresolved_claims.setdefault(value, set()).add(name)
    # Discovery uses the complete same-origin group too: a logical alias may
    # carry the only exact custom-name record for an already inventoried clone.
    for name, heads in inventories.items():
        group = budget.groups.get(budget.contexts[name]["provider"].lower(), {})
        for ref in sorted(heads):
            branch = ref.removeprefix("refs/heads/")
            if branch in group.get("features", {}) or task_tokens(branch):
                candidates.append((name, ref))
    return candidates, inventories, diagnostics


def candidate_repository(root, name, ref, associations, budget):
    context = budget.contexts[name]
    branch = ref.removeprefix("refs/heads/")
    group = budget.groups[context["provider"].lower()]
    if branch in budget.unresolved_claims:
        raise ValueError("incomplete essential repository/competing identity; preserve")
    if branch == context["default"] or branch.lower().split("/", 1)[0] in SHARED:
        raise ValueError("default/base/shared branch excluded")
    if branch in group["bases"]:
        raise ValueError("origin branch is a current shared base")
    exact = group["features"].get(branch, set())
    if len(exact) > 1:
        raise ValueError("ambiguous/shared current branch association (explicit full owners); preserve")
    owners = exact
    if not owners:
        tokens = task_tokens(branch)
        pairs = qualified_task_pairs(branch)
        raw_tokens = re.findall(r"[tT][0-9]+", branch)
        bounded_tokens = re.findall(r"(?:^|[^A-Za-z0-9])[tT][0-9]{4}(?=$|[^A-Za-z0-9])", branch)
        if len(tokens) != 1 or len(pairs) > 1 or len(raw_tokens) != len(bounded_tokens):
            raise ValueError("conflicting/missing task-name tokens; preserve")
        if re.search(r"[eE][0-9]{4}", branch):
            # Partial, embedded or competing epic tokens cannot become legacy hints.
            epics = re.findall(r"[eE][0-9]{4}", branch)
            if len(pairs) != 1 or len(epics) != 1:
                raise ValueError("malformed/conflicting epic-qualified association; preserve")
            owners = group["pairs"].get(next(iter(pairs)), set())
        else:
            owners = group["hints"].get(next(iter(tokens)), set())
        if len(owners) > 1:
            raise ValueError("ambiguous repository-backed task-name association; preserve")
    if len(owners) != 1:
        raise ValueError("missing current repository/task association; preserve")
    task = next(iter(owners))
    matches = [repo for repo in group["tasks"][task] if (repo.get("featureBranch") == branch if exact else True)]
    if any(not isinstance(base_branch(repo.get("baseBranch")), str)
           or not base_branch(repo.get("baseBranch"))
           or (repo.get("featureBranch") is not None and not isinstance(repo["featureBranch"], str))
           for repo in matches):
        raise ValueError("malformed essential current repository association; preserve")
    bases = {base_branch(repo["baseBranch"]) for repo in matches}
    if len(bases) != 1:
        raise ValueError("malformed essential current repository association; preserve")
    repo = {**matches[0], "name": name, "featureBranch": branch}
    return task, repo


def proof(root, task, repo, now, retention, budget, associations=None):
    context = budget.contexts[repo["name"]]
    ref = valid_ref(budget, context["primary"], repo["featureBranch"])
    text, _, _ = retention.claims.state(root, task, now)
    decision = current_closure(text, now, getattr(retention, "policy", None).originBranchSeconds
                               if getattr(retention, "policy", None) is not None else AGE_SECONDS)
    head = context["heads"][ref]
    binding = hashlib.sha256(json.dumps([str(context["primary"]), context["origin"], ref], sort_keys=True).encode()).hexdigest()
    result = {**context, **decision, "repository": repo["name"], "remote": "origin", "ref": ref,
              "head": head, "binding": binding, "repo": repo}
    budget.plans[(str(task.relative_to(root)), repo["name"], ref)] = result
    return result


def final_fence(root, task, repo, proven, retention, budget):
    """Only the concrete clone/origin identity, not another permission proof."""
    primary, common = proven["primary"], Path(proven["identity"][1])
    no_symlink_components(primary, root if primary == root else canonical_root())
    no_symlink_components(common, primary)
    if [path_identity(primary), str(common), path_identity(common)] != proven["identity"]:
        raise ValueError("origin/primary identity changed before deletion")
    origin = git(budget, primary, "remote", "get-url", "--all", "origin").splitlines()
    push = git(budget, primary, "remote", "get-url", "--push", "--all", "origin").splitlines()
    if origin != [proven["origin"]] or push != origin:
        raise ValueError("origin identity changed before deletion")


def public(proven):
    return {key: proven[key] for key in ("repository", "remote", "ref", "head", "closedAt", "eligibleAt", "generation", "state", "reason") if key in proven}


def inspect(root, now, ledger, retention, budget):
    return list(iter_inspect(root, now, ledger, retention, budget))


def iter_inspect(root, now, ledger, retention, budget):
    budget.start()
    try:
        if not hasattr(retention, "claims"):
            from task_retention_worktrees import PlanningClaims
            retention.claims = PlanningClaims(root, retention.canonical_tasks(root), reader=retention.read_task)
        associations = catalog(root, retention)
        budget.claims = retention.claims
        budget.pending_names = {entry["repository"] for entry in ledger.get("originBranchEffects", {}).values()}
        candidates, inventories, diagnostics = live_candidates(root, associations, retention, budget, now)
    except ERRORS as exc:
        yield {"task": None, "resource": "origin-branch", "state": "skipped", "reason": str(exc)[:500]}
        return
    yield from diagnostics[:REPOSITORY_DIAGNOSTICS]
    if len(diagnostics) > REPOSITORY_DIAGNOSTICS:
        yield {"task": None, "resource": "origin-branch", "state": "skipped", "reason": "bounded repository diagnostics omitted"}
    pending_refs = set()
    for entry in list(ledger.get("originBranchEffects", {}).values()):
        pending_refs.add((entry["repository"], entry["ref"]))
        if entry["repository"] in budget.contexts:
            budget.begin()
            yield {"task": entry["task"], "repository": entry["repository"], "ref": entry["ref"],
                   "remote": "origin", "resource": "origin-branch", "state": "retained",
                   "reason": "prior uncertain branch effect needs authoritative reconciliation"}
    candidates = hourly_rotation(sorted(candidate for candidate in candidates if candidate not in pending_refs), now)
    scope = getattr(budget, "smoke_scope", None)
    for name, ref in candidates[:CANDIDATE_LIMIT]:
        budget.begin()
        row = {"task": None, "resource": "origin-branch", "repository": name, "remote": "origin",
               "ref": ref, "head": inventories[name][ref], "state": "skipped"}
        try:
            budget.timeout()
            task, repo = candidate_repository(root, name, ref, associations, budget)
            row["task"] = str(task.relative_to(root))
            if scope is not None and not scope.admits_repo(task, repo):
                continue
            row.update(public(proof(root, task, repo, now, retention, budget, associations)))
        except ERRORS as exc:
            row["reason"] = str(exc)[:500]
        yield row
    if len(candidates) > CANDIDATE_LIMIT:
        yield {"task": None, "resource": "origin-branch", "state": "skipped",
               "reason": "bounded live branch candidate window exhausted; rotating next hourly sweep"}


def validate_effects(records):
    if not isinstance(records, dict) or len(records) > 100000:
        raise ValueError("invalid/bounded origin branch effect journal")
    for key, entry in records.items():
        if (not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{64}", key) or not isinstance(entry, dict)
                or entry.get("state") not in ("started", "uncertain")
                or not SHA.fullmatch(str(entry.get("head", "")))
                or any(not isinstance(entry.get(field), str) or not entry[field] for field in ("task", "repository", "ref", "at"))):
            raise ValueError("corrupt origin branch effect journal; reconcile without resetting")


def needs_reconciliation(ledger, row):
    return row.get("resource") == "origin-branch" and any(
        all(entry.get(field) == row.get(field) for field in ("task", "repository", "ref"))
        for entry in ledger.get("originBranchEffects", {}).values())


def apply(root, root_fd, fd, ledger, row, now, retention, budget):
    started = False
    pending = ledger.setdefault("originBranchEffects", {})
    try:
        context = budget.contexts[row["repository"]]
        primary, origin = context["primary"], context["origin"]
        ref = valid_ref(budget, primary, row["ref"].removeprefix("refs/heads/"))
        key = hashlib.sha256(json.dumps([str(primary), origin, ref], sort_keys=True).encode()).hexdigest()
        if key in pending:
            final_fence(root, root / row["task"], None, context, retention, budget)
            tip = remote_head(budget, primary, ref, origin)
            pending.pop(key)
            row.update(state="retained", reason="prior uncertain branch effect reconciled: " + ("authoritative absence" if tip is None else "authoritative presence; re-evaluate next hour"))
            return
        if needs_reconciliation(ledger, row):
            raise ValueError("origin binding changed; original uncertain effect needs reconciliation")
        proven = budget.plans[(row["task"], row["repository"], ref)]
        if proven["state"] != "eligible" or row["head"] != proven["head"]:
            raise ValueError("missing observed eligible exact-SHA branch binding")
        final_fence(root, root / row["task"], proven["repo"], proven, retention, budget)
        verify_admission(root, root_fd)
        verify_maintenance(root, fd)
        scope = getattr(budget, "smoke_scope", None)
        if scope is not None:
            scope.revalidate()
            if not scope.admits_repo(root / row["task"], proven["repo"]):
                raise ValueError("origin effect excluded by narrowing-only smoke scope")
        transport = "pivan-retention-" + key
        if run(budget, primary, "git", "-C", str(primary), "config", "--get-regexp",
               rf"^remote\.{transport}\.", allowed=(0, 1)).returncode != 1:
            raise ValueError("isolated push remote namespace already configured; preserve")
        if len(pending) >= 100000:
            raise ValueError("origin branch effect journal exhausted")
        pending[key] = {"task": row["task"], "repository": row["repository"], "ref": ref,
                        "head": proven["head"], "at": iso(now), "state": "started"}
        retention.persist(fd, ledger)
        budget.timeout()
        started = True
        result = run(budget, primary, "git", "-C", str(primary), "-c", f"remote.{transport}.url={origin}",
                     "push", "--no-follow-tags", "--recurse-submodules=no", transport,
                     "--force-with-lease=" + ref + ":" + proven["head"], ":" + ref, allowed=(0, 1))
        current = remote_head(budget, primary, ref, origin)
        if current is None and result.returncode == 0:
            row.update(state="deleted", reason="exact-SHA origin deletion confirmed by authoritative absence")
        elif current != proven["head"]:
            row.update(state="skipped", reason="origin ref advanced/replaced or independently absent; no deletion claimed")
        else:
            row.update(state="failed", reason="conditional origin deletion refused by server; observed head remains")
        pending.pop(key)
    except ERRORS as exc:
        row.update(state="failed" if started else "skipped", reason=("uncertain branch effect; reconcile before retry: " if started else "") + str(exc)[:400])
        if started:
            pending[key]["state"] = "uncertain"
    finally:
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-retention.REPORT_LIMIT:]
        verify_maintenance(root, fd)
        retention.persist(fd, ledger)
