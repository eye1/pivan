"""Independent, fail-closed origin task-ref retention; no local ref disposal.

Plans are hints. Effects repeat proofs under the existing task writer and
maintenance admission, and compare-delete exactly one remote SHA. Pending effect
identities survive bounded report eviction and are reconciled before any retry.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import quote, urlencode, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from repository_paths import canonical_root, repository_path
from worktree_paths import normalize_segment
from task_completion import task_writer, unchanged, read_regular
from task_resource_fence import verify_admission, verify_maintenance
from task_retention_policy import terminal_generation, iso, instant
from task_scratch import no_symlink_components, path_identity, EPIC_ID, TASK_ID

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
    # Packaged app/CLI supplies managed Git/gh on PATH, as for existing retention.
    result = subprocess.run(list(args), cwd=primary, capture_output=True, text=True,
                            timeout=budget.timeout(), check=False,
                            env={**os.environ, "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0",
                                 "GCM_INTERACTIVE": "never", "GH_PROMPT_DISABLED": "1"})
    if max(len(result.stdout), len(result.stderr)) > 2 * 1024 * 1024:
        raise ValueError("origin branch probe output exceeds safety bound")
    if result.returncode not in allowed:
        # Never return remote URLs/credential-helper diagnostics to the ledger.
        raise ValueError(f"origin branch {args[0]} probe refused (exit {result.returncode})")
    return result


def git(budget, primary, *args, allowed=(0,)):
    return run(budget, primary, "git", "-C", str(primary), *args, allowed=allowed).stdout.strip()


class RulesUnavailable(ValueError):
    """Exact repository-scoped plan restriction, never deletion authority itself."""


def api(budget, primary, endpoint):
    result = run(budget, primary, "gh", "api", "--hostname", "github.com", "--include", endpoint,
                 allowed=(0, 1, 2, 4))
    # gh --include puts HTTP status/headers and JSON on stdout, even on HTTP
    # failures. Never classify stderr text or return arbitrary provider bodies.
    raw = result.stdout.replace("\r\n", "\n")
    header, separator, body = raw.partition("\n\n")
    lines = header.splitlines()
    status = re.fullmatch(r"HTTP/\S+ ([0-9]{3})(?: [^\n]*)?", lines[0]) if lines else None
    if not separator or not status:
        raise ValueError("origin provider transport/HTTP evidence unavailable")
    code = int(status[1])
    headers = {}
    for line in lines[1:]:
        name, colon, value = line.partition(":")
        name = name.lower()
        if not colon or name in headers:
            raise ValueError("origin provider malformed/ambiguous HTTP headers")
        headers[name] = value.strip()
    try:
        value = json.loads(body)
    except (ValueError, TypeError):
        raise ValueError(f"origin provider malformed JSON (HTTP {code})") from None
    if result.returncode == 0 and code == 200:
        return value
    remaining = headers.get("x-ratelimit-remaining", "")
    limited = remaining == "0" or "retry-after" in headers
    if (result.returncode == 1 and code == 403 and not limited
            and re.fullmatch(r"[0-9]{1,10}", remaining) and int(remaining) > 0
            and re.fullmatch(r"repos/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/rules/branches/.+", endpoint)
            and isinstance(value, dict)
            and value.get("message") == "Upgrade to GitHub Pro or make this repository public to enable this feature."
            and value.get("status", "403") == "403"):
        raise RulesUnavailable("rules capability positively unsupported (HTTP 403); independent protection proof required")
    category = ("rate-limit" if limited else "authentication" if code == 401
                else "permission/unknown capability" if code == 403 else "provider failure")
    raise ValueError(f"origin provider {category} (HTTP {code}); preserve")


def provider_repository(url):
    # No task-controlled provider host, local URL or credential-bearing URL.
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
    # Git ref grammar is immutable within this sweep, unlike ref existence,
    # repository/provider identity or ownership. Keep all those fresh probes.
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
    if not isinstance(name, str) or not name:
        raise ValueError("repository resolution: missing canonical repository name")
    # The selected root is explicit, never discovered by basename or aliases.
    # A matching normalized origin repository label positively binds workspace
    # associations; other labels retain ordinary managed-clone resolution.
    no_symlink_components(root, root)
    if Path(git(budget, root, "rev-parse", "--show-toplevel")) != root:
        raise ValueError("repository resolution: selected workspace top-level mismatch")
    urls = git(budget, root, "config", "--get-all", "remote.origin.url", allowed=(0, 1)).splitlines()
    selected = False
    for url in urls:
        try:
            label = provider_repository(url).split("/")[1]
        except ValueError:
            continue  # unrelated unsupported workspace origin cannot bind this name
        selected |= normalize_segment(label) == normalize_segment(name.removesuffix(".git"))
    if selected and len(urls) != 1:
        raise ValueError("repository resolution: ambiguous selected workspace origin")
    if not selected and normalize_segment(root.name) == normalize_segment(name.removesuffix(".git")):
        # A basename may refuse an uncertain binding, never establish one or
        # rescue it by silently choosing a same-named managed clone.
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
    """Fresh lightweight exact claims; only candidates need full validation."""
    from task_retention_branch_ownership import metadata_repositories
    cache = {} if cache is None else cache

    def repositories(raw):
        if raw not in cache:
            cache[raw] = metadata_repositories(raw)
        return cache[raw]
    tasks = list(retention.canonical_tasks(root))
    if len(tasks) > 100000:
        raise ValueError("canonical branch catalog exceeds safety bound")
    records = []
    for task in tasks:
        path = task / "kanban.json"
        no_symlink_components(path, root)
        if not path.exists():
            continue
        for repo in repositories(read_regular(path)):
            if len(records) >= 100000:
                raise ValueError("canonical repository association bound exhausted")
            records.append((task, repo))
    # Pending catalog edits/deletions cannot hide a competing committed owner.
    # Read immutable prior associations only for dirty metadata, keeping the
    # normal scan filesystem-only and bounding uncertain reconciliation work.
    dirty = retention.command(["git", "-C", str(root), "status", "--porcelain=v1", "--no-renames", "-z",
                               "--untracked-files=all", "--", "epics"])
    paths = []
    for item in dirty.split("\0"):
        parts = item[3:].split("/")
        if (len(parts) == 4 and parts[0] == "epics" and EPIC_ID.fullmatch(parts[1])
                and TASK_ID.fullmatch(parts[2]) and parts[3] == "kanban.json"):
            paths.append(item[3:])
    if len(paths) > 256:
        raise ValueError("uncertain branch association scan bound exhausted")
    if paths:
        from task_retention_provenance import committed_file
        head = retention.command(["git", "-C", str(root), "rev-parse", "HEAD"]).strip()
        for relative in paths:
            task = (root / relative).parent
            raw = committed_file(root, head, relative)
            if raw:
                for repo in repositories(raw):
                    if (task, repo) not in records:
                        records.append((task, repo))
    if len(records) > 100000:
        raise ValueError("canonical repository association bound exhausted")
    return records


def remote_head(budget, primary, ref):
    output = git(budget, primary, "ls-remote", "--refs", "origin", ref)
    if not output:
        return None
    parts = output.splitlines()
    if len(parts) != 1:
        raise ValueError("ambiguous current origin ref")
    values = parts[0].split()
    if len(values) != 2 or values[1] != ref or not SHA.fullmatch(values[0]):
        raise ValueError("malformed current origin SHA/ref")
    return values[0]


def remote_heads(budget, primary):
    """Bounded planning inventory only; effects never reuse this observation."""
    output = git(budget, primary, "ls-remote", "--heads", "origin")
    heads = {}
    for line in output.splitlines():
        values = line.split()
        if (len(values) != 2 or not SHA.fullmatch(values[0])
                or not values[1].startswith("refs/heads/") or values[1] in heads):
            raise ValueError("malformed or duplicate origin heads inventory")
        heads[values[1]] = values[0]
    return heads


def fetch_objects(budget, primary, *commits):
    # Override mutating repository defaults: never prune, map tracking refs,
    # recurse into submodules or schedule garbage collection for this proof.
    git(budget, primary, "fetch", "--no-tags", "--no-prune", "--no-write-fetch-head",
        "--no-recurse-submodules", "--no-auto-maintenance", "--refmap=", "origin", *commits)


def reachable(budget, primary, commit, base):
    return run(budget, primary, "git", "-C", str(primary), "merge-base", "--is-ancestor", commit, base,
               allowed=(0, 1)).returncode == 0


def delivery(budget, primary, head, base_sha, base, prs):
    if reachable(budget, primary, head, base_sha):
        return
    matches = [pr for pr in prs if pr["head"]["sha"] == head and pr["base"]["ref"] == base
               and pr["state"] == "closed" and pr.get("merged_at")]
    if len(matches) != 1:
        raise ValueError("tip lacks unique exact-head merged PR delivery proof")
    merge = matches[0].get("merge_commit_sha")
    if not isinstance(merge, str) or not SHA.fullmatch(merge):
        raise ValueError("merged PR result identity unavailable")
    fetch_objects(budget, primary, merge)
    if not reachable(budget, primary, merge, base_sha):
        raise ValueError("merged PR result not reachable from current origin base")


def provider_proof(budget, primary, provider, branch, head, base):
    repo = api(budget, primary, f"repos/{provider}")
    if (not isinstance(repo, dict) or repo.get("full_name", "").lower() != provider.lower()
            or type(repo.get("id")) is not int or repo["id"] <= 0
            or not isinstance(repo.get("default_branch"), str) or not repo["default_branch"]):
        raise ValueError("provider default/repository identity unavailable")
    if branch in (base, repo["default_branch"]) or branch.lower().split("/", 1)[0] in SHARED:
        raise ValueError("default/base/shared branch excluded")
    endpoint = f"repos/{provider}/branches/{quote(branch, safe='')}"
    info = api(budget, primary, endpoint)
    if (not isinstance(info, dict) or info.get("name") != branch or info.get("protected") is not False
            or (info.get("commit") or {}).get("sha") != head):
        raise ValueError("protected or uncertain provider branch/head evidence")
    try:
        rules = api(budget, primary, f"repos/{provider}/rules/branches/{quote(branch, safe='')}")
    except RulesUnavailable:
        # GitHub's branch protected flag reports branch protection/rulesets.
        # The exact plan refusal is useful only for the verified private repo
        # and already-proven current SHA with explicit protected:false above.
        if repo.get("private") is not True or repo.get("visibility") != "private":
            raise ValueError("rules capability unsupported but independent private/protection proof unavailable; preserve") from None
        rules = []
        budget.rules_capability = "positively unsupported rules capability; current private repository/head explicitly unprotected"
    else:
        budget.rules_capability = "supported effective-rules proof"
    if rules != []:
        raise ValueError("branch rules or uncertain protection evidence; preserve")
    params = urlencode({"state": "all", "head": provider.split('/')[0] + ':' + branch, "per_page": 100})
    prs = api(budget, primary, f"repos/{provider}/pulls?{params}")
    if not isinstance(prs, list) or len(prs) >= 100:
        raise ValueError("truncated or malformed provider PR evidence")
    for pr in prs:
        if not isinstance(pr, dict) or pr.get("state") not in ("open", "closed"):
            raise ValueError("unknown provider PR state")
        if pr["state"] == "open":
            raise ValueError("open origin branch PR; preserve even with direct ancestry")
        if "merged_at" not in pr:
            raise ValueError("missing provider merge disposition")
        if pr["merged_at"] is not None:
            instant(pr["merged_at"])
            if not SHA.fullmatch(str(pr.get("merge_commit_sha", ""))):
                raise ValueError("malformed provider merge identity")
        source, target = pr.get("head"), pr.get("base")
        if (not isinstance(source, dict) or not isinstance(target, dict)
                or source.get("ref") != branch or not SHA.fullmatch(str(source.get("sha", "")))
                or (source.get("repo") or {}).get("full_name", "").lower() != provider.lower()
                or (target.get("repo") or {}).get("full_name", "").lower() != provider.lower()
                or (source.get("repo") or {}).get("id") != repo["id"]
                or (target.get("repo") or {}).get("id") != repo["id"]
                or not isinstance(target.get("ref"), str)):
            raise ValueError("ambiguous repository-qualified PR evidence")
    fresh_repo = api(budget, primary, f"repos/{provider}")
    fields = ("id", "full_name", "default_branch", "private", "visibility")
    if not isinstance(fresh_repo, dict) or any(fresh_repo.get(key) != repo.get(key) for key in fields):
        raise ValueError("provider repository/capability identity changed during proof; preserve")
    return prs, repo["id"]


def base_branch(value):
    # task-source-setup records its remote-tracked base (normally origin/main).
    # Normalize only base aliases; feature refs remain exact literal identities.
    return value.removeprefix("origin/") if isinstance(value, str) else value


def proof(root, task, repo, now, retention, budget, associations=None):
    primary, origin, provider, identity = repository(budget, repo["name"], root)
    branch, base = repo["featureBranch"], base_branch(repo["baseBranch"])
    ref = valid_ref(budget, primary, branch)
    tip = remote_head(budget, primary, ref)
    binding = hashlib.sha256(json.dumps([str(primary), origin, ref], sort_keys=True).encode()).hexdigest()
    result = {"repository": repo["name"], "remote": "origin", "ref": ref, "head": tip,
              "binding": binding, "identity": identity, "origin": origin, "provider": provider,
              "repo": repo, "primary": primary}
    if tip is None:
        # Absence needs no deletion permission. Do not repeat expensive proof
        # for already-cleaned refs, nor persist a skip that could hide recreation.
        return {**result, "state": "retained", "reason": "origin feature ref already absent"}
    checklist, metadata, revision = retention.read_task(root, task, now, scheduled=True, full_repositories=True)
    if terminal_generation(checklist, metadata, revision) is None:
        raise ValueError("task is not currently terminal")
    # Full repository/PR record and ownership must themselves be committed.
    head = retention.command(["git", "-C", str(root), "rev-parse", "HEAD"]).strip()
    from task_retention_provenance import committed_file
    raw = committed_file(root, head, str(task.relative_to(root)) + "/kanban.json")
    committed = json.loads(raw) if raw else None
    if not committed or committed.get("repositories") != metadata.get("repositories"):
        raise ValueError("uncommitted or changed repository association")
    if not any(current.get("name") == repo["name"] for current in metadata.get("repositories", [])):
        raise ValueError("historical repository binding no longer current; alias/transfer proof unavailable")
    from task_retention_branch_ownership import positive
    ownership = positive(root, task, repo, budget)
    base_ref = valid_ref(budget, primary, base)
    if branch == base or branch.lower().split("/", 1)[0] in SHARED:
        raise ValueError("base/shared branch excluded")
    association, _ = exclusive_association(root, task, repo, primary, provider, retention, budget, associations)
    checked = git(budget, primary, "worktree", "list", "--porcelain", "-z").split("\0")
    if "branch " + ref in checked:
        raise ValueError("feature branch checked out in registered worktree")
    result.update(revision=revision, association=association, ownership=ownership)
    base_sha = remote_head(budget, primary, base_ref)
    if base_sha is None:
        raise ValueError("current origin base unavailable")
    # Objects only: no FETCH_HEAD, pruning, tracking or local head update.
    fetch_objects(budget, primary, tip, base_sha)
    epoch = git(budget, primary, "show", "-s", "--format=%ct", tip)
    if not re.fullmatch(r"[0-9]{1,12}", epoch):
        raise ValueError("malformed origin committer timestamp")
    stamp = datetime.fromtimestamp(int(epoch), timezone.utc)
    age = (now - stamp).total_seconds()
    if age < 0:
        raise ValueError("future origin committer timestamp")
    result["tipTime"] = iso(stamp)
    if age < AGE_SECONDS:
        return {**result, "state": "retained", "reason": "origin tip younger than seven full days"}
    prs, provider_id = provider_proof(budget, primary, provider, branch, tip, base)
    delivery(budget, primary, tip, base_sha, base, prs)
    local = git(budget, primary, "rev-parse", "--verify", "--quiet", ref, allowed=(0, 1))
    if local and local != tip:
        if not SHA.fullmatch(local):
            raise ValueError("local head identity unavailable")
        # Local commits behind origin are delivered; ahead/diverged needs its own
        # positive proof. Never rewrite/delete the local branch to satisfy this.
        if not reachable(budget, primary, local, tip):
            delivery(budget, primary, local, base_sha, base, prs)
    proof_identity = hashlib.sha256(json.dumps([revision, repo, ownership.blob, identity, binding, provider_id, association], sort_keys=True).encode()).hexdigest()
    return {**result, "baseHead": base_sha, "localHead": local, "providerId": provider_id,
            "proofIdentity": proof_identity, "state": "eligible", "reason": "seven-day origin tip with fresh delivery/exclusion proofs; " + budget.rules_capability}


def candidate_claims(records, branch):
    """Semantic exact claims, independent of PR/CI bytes and catalog order.

    Discovery reads every current and dirty/deleted committed exact claim.
    Duplicate observations of one claim (e.g. dirty CI bookkeeping) add no owner.
    Foreign-origin claims remain inputs: their clone can later rebind to ours.
    """
    claims = {(str(owner), record.get("name"), base_branch(record.get("baseBranch")), record.get("featureBranch"))
              for owner, record in records
              if branch in (record.get("featureBranch"), base_branch(record.get("baseBranch")))}
    return sorted(claims, key=lambda claim: json.dumps(claim))


def exclusive_association(root, task, repo, primary, provider, retention, budget, records=None):
    from task_retention_branch_ownership import claims as ownership_claims
    records = catalog(root, retention, getattr(budget, "claim_cache", None)) if records is None else records
    claims = candidate_claims(ownership_claims(root, records, repo["featureBranch"], budget), repo["featureBranch"])
    matches, observed_clones = [], {}
    for other, name, base, feature in claims:
        if not isinstance(name, str) or not name:
            raise ValueError("uncertain repository association")
        same_clone = name == repo["name"]
        if same_clone:
            same_origin = True
        else:
            if name not in observed_clones:
                observed_clones[name] = repository(budget, name, root)
            same_origin = observed_clones[name][2].lower() == provider.lower()
        if not same_origin:
            continue
        if base == repo["featureBranch"]:
            raise ValueError("origin branch is another task's shared base")
        if feature == repo["featureBranch"]:
            matches.append((other, name, base, feature))
    if matches != [(str(task), repo["name"], base_branch(repo["baseBranch"]), repo["featureBranch"])]:
        raise ValueError("shared/nonexclusive origin branch association")
    clones = sorted(observed_clones.items())
    observations = [candidate_claims(records, repo["featureBranch"]), claims,
                    [[name, str(value[0]), *value[1:]] for name, value in clones]]
    association = hashlib.sha256(json.dumps(observations, sort_keys=True).encode()).hexdigest()
    return association, clones


def final_fence(root, task, repo, proven, retention, budget):
    primary, origin, provider, identity = repository(budget, repo["name"], root)
    if (primary, origin, identity) != (proven["primary"], proven["origin"], proven["identity"]):
        raise ValueError("origin/primary identity changed before deletion")
    _, provider_id = provider_proof(budget, primary, provider, repo["featureBranch"], proven["head"], base_branch(repo["baseBranch"]))
    if provider_id != proven["providerId"]:
        raise ValueError("provider repository identity changed before deletion")
    # Slow provider calls may create/reopen/rebind a claimant. Never reuse the
    # planning catalog at the mutation boundary.
    records = catalog(root, retention, getattr(budget, "claim_cache", None))
    association, clones = exclusive_association(root, task, repo, primary, provider, retention, budget, records)
    from task_retention_branch_ownership import claims as ownership_claims
    current_claims = candidate_claims(records, repo["featureBranch"])
    records = ownership_claims(root, records, repo["featureBranch"], budget)
    if association != proven["association"]:
        raise ValueError("origin catalog association changed before deletion")
    # Competing clone probes may also be slow; fence Git/checkout identity only
    # after them, before final local task/catalog checks and exact-SHA effect.
    for name, observed in clones:
        if repository(budget, name, root) != observed:
            raise ValueError("competing clone identity changed during provider proof")
    fresh_primary, fresh_origin, _, fresh_identity = repository(budget, repo["name"], root)
    if (fresh_primary, fresh_origin, fresh_identity) != (primary, origin, identity):
        raise ValueError("origin/primary identity changed during provider proof")
    if "branch " + proven["ref"] in git(budget, primary, "worktree", "list", "--porcelain", "-z").split("\0"):
        raise ValueError("feature branch checked out before deletion")
    if git(budget, primary, "rev-parse", "--verify", "--quiet", proven["ref"], allowed=(0, 1)) != proven["localHead"]:
        raise ValueError("retained local head changed before deletion")
    if (remote_head(budget, primary, proven["ref"]) != proven["head"]
            or remote_head(budget, primary, "refs/heads/" + base_branch(repo["baseBranch"])) != proven["baseHead"]):
        raise ValueError("origin feature/base changed before deletion")
    # No slow clone/provider probes after this fresh semantic snapshot. New,
    # removed or rebound exact claims still refuse; unrelated bookkeeping does
    # not invalidate the independently proven candidate. Candidate full bytes
    # remain protected by read_task plus the caller's unchanged/task-writer fence.
    checklist, metadata, revision = retention.read_task(root, task, scheduled=True, full_repositories=True)
    if terminal_generation(checklist, metadata, revision) is None or revision != proven["revision"]:
        raise ValueError("task terminal identity changed during final provider proof")
    from task_retention_branch_ownership import claims as ownership_claims, positive
    # Refresh history BEFORE the last cheap scan. One revision stabilization
    # permits unrelated concurrent commits without accepting cached absence;
    # continued churn defers under the original cumulative candidate deadline.
    for _ in range(2):
        history_revision = git(budget, root, "rev-parse", "HEAD")
        historical_claims = ownership_claims(root, [], repo["featureBranch"], budget)
        if positive(root, task, repo, budget) != proven["ownership"]:
            raise ValueError("immutable branch ownership changed before deletion")
        fresh_records = catalog(root, retention, getattr(budget, "claim_cache", None))
        if (budget.association_revision != history_revision
                or git(budget, root, "rev-parse", "HEAD") != history_revision):
            continue
        if (candidate_claims(fresh_records, repo["featureBranch"]) != current_claims
                or candidate_claims(fresh_records + historical_claims, repo["featureBranch"]) != candidate_claims(records, repo["featureBranch"])):
            raise ValueError("candidate branch claims changed during final provider proof")
        break
    else:
        raise ValueError("branch claim history kept changing during final scan; preserve")


def public(proven):
    return {key: proven[key] for key in ("repository", "remote", "ref", "head", "tipTime", "proofIdentity", "state", "reason") if key in proven}


def inspect(root, now, ledger, retention, budget):
    return list(iter_inspect(root, now, ledger, retention, budget))


def hourly_rotation(values, now):
    count = max(1, len(values))
    stride = CANDIDATE_LIMIT
    while math.gcd(stride, count) != 1:
        stride -= 1
    start = (int(now.timestamp()) // 3600 * stride) % count
    return values[start:] + values[:start]


def live_candidates(root, associations, retention, budget, now):
    """Inventory configured bindings before selecting any live-ref opportunity."""
    from task_retention_branch_ownership import REPOSITORY_LIMIT
    names = sorted({repo.get("name") for _, repo in associations if isinstance(repo.get("name"), str) and repo["name"]})
    if len(names) > REPOSITORY_LIMIT:
        raise ValueError("configured branch repository bound exhausted")
    inventories, candidates, diagnostics, seen = {}, [], [], set()
    configured = {name: [] for name in names}
    for task, repo in associations:
        if repo.get("name") in configured:
            configured[repo["name"]].append((task, repo))
    for name in hourly_rotation(names, now):
        # Inventory has a bounded repository opportunity independent of an
        # earlier unavailable sibling. The overall branch deadline never moves.
        budget.begin()
        try:
            primary, origin, _, identity = repository(budget, name, root)
            binding = json.dumps([str(primary), origin, identity], sort_keys=True)
            if binding in seen:
                continue
            seen.add(binding)
            heads = remote_heads(budget, primary)
            inventories[name] = heads
            bases = {base_branch(repo.get("baseBranch")) for _, repo in configured[name]}
            features = {}
            for task, repo in configured[name]:
                features.setdefault(repo.get("featureBranch"), []).append((task, repo))
            for ref in sorted(heads):
                branch = ref.removeprefix("refs/heads/")
                exact = features.get(branch, [])
                if branch in bases or branch.lower().split("/", 1)[0] in SHARED:
                    if exact and len(diagnostics) < REPOSITORY_DIAGNOSTICS:
                        diagnostics.append({"task": str(exact[0][0].relative_to(root)), "repository": name,
                                            "remote": "origin", "resource": "origin-branch", "ref": ref,
                                            "head": heads[ref], "state": "skipped", "reason": "base/shared base branch excluded"})
                    continue
                # Names locate possible packets only. Positive current/history
                # association and verified origin/exclusivity remain mandatory.
                if exact or re.search(r"(?:^|[^A-Za-z0-9])[tT][0-9]{4,}(?:$|[^0-9])", branch):
                    candidates.append((name, ref))
        except ERRORS as exc:
            diagnostics.append({"task": None, "resource": "origin-branch", "repository": name,
                                "remote": "origin", "state": "skipped", "reason": str(exc)[:500]})
    return candidates, inventories, diagnostics


def candidate_repository(root, name, ref, associations, budget):
    from task_retention_branch_ownership import claims as ownership_claims
    records = ownership_claims(root, associations, ref.removeprefix("refs/heads/"), budget)
    matches = {}
    for task, repo in records:
        if repo.get("name") == name and "refs/heads/" + str(repo.get("featureBranch")) == ref:
            key = (str(task), base_branch(repo.get("baseBranch")))
            # Prefer current bytes for an exact semantic match; historical
            # evidence remains a separate immutable object in the full proof.
            matches.setdefault(key, (task, repo))
    if not matches:
        raise ValueError("missing committed branch owner; preserve")
    if len(matches) != 1:
        raise ValueError("shared/nonexclusive committed branch owner; preserve")
    task, repo = next(iter(matches.values()))
    no_symlink_components(task, root)
    if not task.is_dir() or not (task / "checklist.md").is_file():
        raise ValueError("historical canonical branch owner missing; preserve")
    return task, repo


def iter_inspect(root, now, ledger, retention, budget):
    """Stream each live candidate to its fresh effect under one shared budget."""
    budget.start()
    budget.claim_cache = {}
    try:
        budget.timeout()
        associations = catalog(root, retention, budget.claim_cache)
        candidates, inventories, diagnostics = live_candidates(root, associations, retention, budget, now)
    except ERRORS as exc:
        yield {"task": None, "resource": "origin-branch", "state": "skipped", "reason": str(exc)[:500]}
        return
    yield from diagnostics[:REPOSITORY_DIAGNOSTICS]
    if len(diagnostics) > REPOSITORY_DIAGNOSTICS:
        yield {"task": None, "resource": "origin-branch", "state": "skipped",
               "reason": f"bounded repository diagnostics: {len(diagnostics) - REPOSITORY_DIAGNOSTICS} omitted"}
    # Reconcile original uncertain identities independently of eligibility or
    # mutable association replacement, absent OR present. Never retry the same
    # resource in this opportunity after a successful read-only reconciliation.
    pending_refs = set()
    for entry in list(ledger.get("originBranchEffects", {}).values()):
        pending_refs.add((entry["repository"], entry["ref"]))
        if entry["repository"] in inventories:
            budget.begin()
            yield {"task": entry["task"], "repository": entry["repository"], "ref": entry["ref"],
                   "head": inventories[entry["repository"]].get(entry["ref"]), "remote": "origin",
                   "resource": "origin-branch", "state": "retained",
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
            proven = proof(root, task, repo, now, retention, budget, associations)
            row.update(public(proven))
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
    # The yielded plan and its effect share one candidate deadline. A fresh
    # proof is still mandatory; resetting here would grant another 60 seconds.
    pending = ledger.setdefault("originBranchEffects", {})
    try:
        task = root / row["task"]
        with task_writer(task, root) as (before, task_identity):
            primary, origin, _, _ = repository(budget, row["repository"], root)
            key = hashlib.sha256(json.dumps([str(primary), origin, row["ref"]], sort_keys=True).encode()).hexdigest()
            if key in pending:
                # Reconciliation is read-only and independent of eligibility.
                # Reopen/open PR/provider outage never causes a mutation replay.
                tip = remote_head(budget, primary, valid_ref(budget, primary, row["ref"].removeprefix("refs/heads/")))
                pending.pop(key)
                row.update(state="retained", reason="prior uncertain branch effect reconciled: " + ("authoritative absence" if tip is None else "authoritative presence; re-evaluate next hour"))
                return
            if needs_reconciliation(ledger, row):
                raise ValueError("origin binding changed; original uncertain effect needs reconciliation")
            associations = catalog(root, retention, getattr(budget, "claim_cache", None))
            owner, repo = candidate_repository(root, row["repository"], row["ref"], associations, budget)
            if owner != task:
                raise ValueError("branch owner changed before effect")
            proven = proof(root, task, repo, now, retention, budget, associations)
            if proven["state"] != "eligible":
                row.update(public(proven))
                return
            if proven["head"] != row["head"] or proven["proofIdentity"] != row.get("proofIdentity"):
                raise ValueError("origin/task/association identity changed after planning; replacement preserved")
            unchanged(task, before, identity=task_identity)
            verify_admission(root, root_fd)
            verify_maintenance(root, fd)
            budget.timeout()
            if len(pending) >= 100000:
                raise ValueError("origin branch effect journal exhausted")
            pending[key] = {"task": row["task"], "repository": row["repository"], "ref": row["ref"],
                            "head": proven["head"], "at": iso(now), "state": "started"}
            retention.persist(fd, ledger)
            # Recheck local identity/ref and task bytes at the final mutation
            # boundary; remote compare-delete fences advancement server-side.
            final_fence(root, task, repo, proven, retention, budget)
            unchanged(task, before, identity=task_identity)
            budget.timeout()
            scope = getattr(budget, "smoke_scope", None)
            if scope is not None:
                scope.revalidate()
                if not scope.admits_repo(task, repo):
                    raise ValueError("origin effect excluded by narrowing-only smoke scope")
            # Git 2.56 also maps literal push URLs back to configured remotes
            # and updates their tracking refs. Use a command-only configured
            # remote with no fetch mapping; never inherit a colliding namespace.
            transport = "pivan-retention-" + key
            if run(budget, proven["primary"], "git", "-C", str(proven["primary"]),
                   "config", "--get-regexp", rf"^remote\.{transport}\.", allowed=(0, 1)).returncode != 1:
                raise ValueError("isolated push remote namespace already configured; preserve")
            started = True
            result = run(budget, proven["primary"], "git", "-C", str(proven["primary"]),
                         "-c", f"remote.{transport}.url={proven['origin']}",
                         "push", "--no-follow-tags", "--recurse-submodules=no", transport,
                         "--force-with-lease=" + proven["ref"] + ":" + proven["head"], ":" + proven["ref"], allowed=(0, 1))
            current = remote_head(budget, proven["primary"], proven["ref"])
            if current is None and result.returncode == 0:
                row.update(state="deleted", reason="exact-SHA origin deletion confirmed by authoritative absence; " + budget.rules_capability)
            elif current != proven["head"]:
                row.update(state="skipped", reason="origin replacement preserved or ref independently absent")
            else:
                row.update(state="failed", reason="conditional origin deletion refused; proven head remains")
            pending.pop(key)
    except ERRORS as exc:
        row.update(state="failed" if started else "skipped", reason=("uncertain branch effect; reconcile before retry: " if started else "") + str(exc)[:400])
        if started:
            pending[key]["state"] = "uncertain"
    finally:
        ledger["reports"] = (ledger["reports"] + [{"at": iso(now), **row}])[-retention.REPORT_LIMIT:]
        verify_maintenance(root, fd)
        retention.persist(fd, ledger)
