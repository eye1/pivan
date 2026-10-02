"""One read-only purpose/source applicability result; no merge/close authority."""
from pathlib import Path
import subprocess

KINDS = ("final-validation", "smoke")


def validate(journal):
    from local_validation import validate as legacy_validate, OBSERVATION_KEYS
    allowed = {"version", "legacyFailure", "requirements", "observations", "exceptions", "legacyJournal"}
    required = {"version", "legacyFailure", "requirements", "observations"}
    if not required.issubset(journal) or set(journal) - allowed or journal["version"] != 2:
        raise ValueError("Invalid durable local validation journal")
    # Reuse the strict envelope/exception validator, never its eligibility policy.
    converted = {k: v for k, v in journal.items() if k != "legacyJournal"}
    converted["version"] = 1
    converted["observations"] = []
    ids = set()
    for sequence, observation in enumerate(journal["observations"], 1):
        if set(observation) != OBSERVATION_KEYS | {"sequence", "logDigest", "executionId", "environment"}:
            raise ValueError("Invalid durable observation fields")
        if type(observation["sequence"]) is not int or observation["sequence"] != sequence:
            raise ValueError("Invalid writer-assigned evidence sequence")
        from task_evidence import ENVIRONMENT_KEYS
        environment = observation["environment"]
        if not isinstance(environment, dict) or set(environment) - set(ENVIRONMENT_KEYS) or any(not isinstance(v, str) or len(v) > 4096 or "\0" in v for v in environment.values()):
            raise ValueError("Invalid known validation environment")
        import re
        if not isinstance(observation["logDigest"], str) or not re.fullmatch(r"[0-9a-f]{64}", observation["logDigest"]):
            raise ValueError("Invalid evidence log digest")
        if observation["requestId"] in ids:
            raise ValueError("Duplicate durable observation id")
        ids.add(observation["requestId"])
        if not isinstance(observation["executionId"], str) or not re.fullmatch(r"[0-9a-f]{64}", observation["executionId"]):
            raise ValueError("Invalid execution correlation identity")
        previous = next((o for o in journal["observations"][:sequence-1] if o["executionId"] == observation["executionId"]), None)
        if previous:
            fields = ("requirementId", "taskPath", "worktree", "revision", "logPath", "runId", "rpcSessionId", "sessionPath", "provenance", "environment")
            if previous["outcome"] != "incomplete" or previous["provenance"] != "helper-execution" or any(previous[k] != observation[k] for k in fields):
                raise ValueError("Execution completion differs from original observation")
        elif observation["executionId"] != observation["requestId"]:
            raise ValueError("Execution completion has no original observation")
        normalized = {k: v for k, v in observation.items() if k in OBSERVATION_KEYS}
        if normalized["provenance"] == "helper-execution":
            normalized["provenance"] = "native-execution"  # Shape adapter only; never persisted/upgraded.
        converted["observations"].append(normalized)
    legacy_validate(converted)
    if "legacyJournal" in journal:
        if journal["legacyJournal"].get("version") != 1:
            raise ValueError("Retained legacy journal must remain version1")
        legacy_validate(journal["legacyJournal"])


def targeted_basis(root, argv):
    """Qualify only the supported reviewed runner, never caller-supplied test argv.

    The action owner separately proves current-base/merged containment. Read-only
    selection includes the saved pre-sync base, so integration cannot hide impact.
    Reports remain declarations; this is applicability, not check authentication.
    """
    import json
    import re
    import sys
    if (len(argv) != 5 or argv[:4] != ["/bin/bash", "scripts/local-full-ci.sh", "--targeted-final", "--sync-from"]
            or not re.fullmatch(r"[0-9a-f]{40}", argv[4])):
        raise ValueError("Unsupported targeted-final argv; arbitrary focused commands cannot qualify")
    command = [sys.executable, str(root / "scripts/local_ci_targeted.py"), "--plan", "--sync-from", argv[4]]
    result = subprocess.run(command, cwd=root, capture_output=True, text=True, timeout=30, check=True)
    basis = json.loads(result.stdout)
    if basis["route"] != "targeted-final" or not basis["commands"] or not basis["hostedChecks"]:
        raise ValueError("Targeted-final selection no longer qualifies: " + "; ".join(basis["fallbackReasons"]))
    return basis


def assess(metadata, task, *, inspect_source=True, scope="publication", pr_metadata=None):
    from local_validation import validate as validate_journal, delivery_reasons, _accepted_exception, _merged_pr_proves_delivery
    from task_evidence import source, safe_log, sha, git, known_environment
    from operator_overrides import accepted_effects, validate_overrides
    if metadata.get("operatorOverrides"):
        validate_overrides(metadata)
    journal = metadata.get("localValidation")
    validate_journal(journal)
    if scope not in ("publication", "merge-close"):
        raise ValueError("Unsupported evidence scope")
    if journal["version"] == 1:
        reasons = delivery_reasons(metadata, task, inspect_source=inspect_source, scope=scope, pr_metadata=pr_metadata)
        return {"version": 1, "blocked": bool(reasons), "purposes": [],
                "reasons": [{"code": "legacy-evidence", "message": r} for r in reasons],
                "summary": "Legacy local evidence: " + ("; ".join(reasons) or "applicable; remaining gates still require verification")}
    if metadata.get("schemaVersion") != 3:
        raise ValueError("Durable journal2 assessment requires schema-v3 metadata")
    definitions = {r["id"]: r for r in journal["requirements"]}
    # Initial incomplete and terminal fact are one execution, not two diagnostics.
    executions = {o["executionId"]: o for o in journal["observations"]}
    repos = {r["name"] for r in metadata.get("repositories", [])} | {r["repository"] for r in definitions.values()}
    results, reasons = [], []
    if not repos:
        reasons.append({"code": "missing-repository", "message": "No repository-bound final validation and smoke evidence"})
    for repo in sorted(repos):
        records = sorted((o for o in executions.values() if definitions[o["requirementId"]]["repository"] == repo), key=lambda o: o["sequence"])
        root = revision = None
        source_error = None
        if inspect_source:
            try:
                root, revision = source(task, metadata, repo)
                repository = next(r for r in metadata["repositories"] if r["name"] == repo)
                base = repository.get("baseBranch")
                if not base:
                    raise ValueError("Base branch evidence missing")
                base_ref = base if base.startswith("origin/") else "origin/" + base
                def ancestor(commit, other):
                    try:
                        git(root, "merge-base", "--is-ancestor", commit, other)
                        return True
                    except subprocess.CalledProcessError as exc:
                        if exc.returncode != 1:
                            raise
                        return False
                if not ancestor(base_ref, "HEAD") and not _merged_pr_proves_delivery(repository, revision, base_ref, ancestor, pr_metadata=pr_metadata):
                    raise ValueError("Source is not synchronized; merged PR proof missing")
            except (OSError, ValueError, KeyError, StopIteration, subprocess.SubprocessError) as exc:
                source_error = str(exc)
        for kind in KINDS:
            matching = [o for o in records if definitions[o["requirementId"]]["kind"] == kind]
            observation = matching[-1] if matching else None
            status, code, detail = "missing", "missing-purpose", "required evidence not recorded"
            if observation:
                status, code, detail = observation["outcome"], "check-" + observation["outcome"], observation["outcome"] + " local evidence"
                if observation["taskPath"] != str(task):
                    status, code, detail = "unknown", "foreign-task", "evidence belongs to another task"
                elif source_error:
                    status, code, detail = "unknown", "source-unavailable", source_error
                elif inspect_source and (observation["revision"] != revision or Path(observation["worktree"]).resolve() != root):
                    status, code, detail = "stale", "changed-source", "source revision or alias changed"
                elif observation["environment"] != known_environment():
                    status, code, detail = "unknown", "changed-environment", "known validation environment differs; verify relevant inputs"
                elif inspect_source and status == "passed":
                    try:
                        if sha(safe_log(task, observation["logPath"]).read_bytes()) != observation["logDigest"]:
                            raise ValueError("Recorded log digest changed")
                    except (OSError, ValueError) as exc:
                        status, code, detail = "unknown", "log-unavailable", str(exc)
                if status == "passed" and kind == "final-validation" and "--targeted-final" in definitions[observation["requirementId"]]["argv"]:
                    try:
                        if not inspect_source or root is None:
                            raise ValueError("Targeted applicability requires current source inspection")
                        basis = targeted_basis(root, definitions[observation["requirementId"]]["argv"])
                        if basis["revision"] != observation["revision"]:
                            raise ValueError("Targeted selection is not on the observed source revision")
                        from task_evidence import execution_revoked
                        if execution_revoked(metadata) or any((metadata.get("hitlGates") or {}).values()) or metadata.get("forbiddenActions") or metadata.get("stopConditions") or metadata.get("guardrails"):
                            raise ValueError("Saved gates/restrictions prohibit the targeted route")
                    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
                        status, code, detail = "unknown", "targeted-ineligible", str(error)
                if status == "passed" and kind == "final-validation":
                    later_diagnostic = any(o["sequence"] > observation["sequence"] and o["revision"] == observation["revision"]
                                           and definitions[o["requirementId"]]["kind"] == "focused" and o["outcome"] != "passed" for o in records)
                    if later_diagnostic:
                        status, code, detail = "unresolved", "later-diagnostic-failure", "later focused failure requires applicable final validation"
                if status in ("failed", "incomplete") and kind == "final-validation":
                    exception = _accepted_exception(journal, definitions[observation["requirementId"]], observation, scope)
                    effects = accepted_effects(metadata, "local-validation.final", {"taskPath": str(task), "repository": repo, "revision": observation["revision"]})
                    effect = "allow-publication" if scope == "publication" else "allow-terminal-close"
                    if exception or effect in effects:
                        status, code, detail = "excepted", "operator-exception", "operator-approved exception; final validation was not passed"
            result = {"repository": repo, "kind": kind, "status": status, "code": code, "detail": detail,
                      "observationId": observation["requestId"] if observation else None,
                      "revision": observation["revision"] if observation else None,
                      "provenance": observation["provenance"] if observation else None}
            if observation and kind == "final-validation" and status == "passed" and "--targeted-final" in definitions[observation["requirementId"]]["argv"]:
                result.update(validationRoute="targeted-final", hostedChecks=basis["hostedChecks"])
            results.append(result)
            if status not in ("passed", "excepted"):
                reasons.append({"code": code, "message": f"{repo}/{kind}: {detail}"})
    if journal.get("legacyFailure"):
        reasons.append({"code": "legacy-unresolved", "message": "Legacy failure requires explicit scoped resolution"})
    if "legacyJournal" in journal:
        legacy = {**metadata, "localValidation": journal["legacyJournal"]}
        for reason in delivery_reasons(legacy, task, inspect_source=inspect_source, scope=scope, pr_metadata=pr_metadata):
            reasons.append({"code": "legacy-unresolved", "message": reason})
    summary = "; ".join(f"{r['repository']}/{r['kind']}: {r['status']}" + (f" ({r['provenance']})" if r['provenance'] else "") for r in results)
    return {"version": 1, "blocked": bool(reasons), "purposes": results, "reasons": reasons,
            "summary": "Local evidence: " + summary + (". Delivery blocked: " + "; ".join(r["message"] for r in reasons) if reasons else ". Applicable; remaining delivery gates still require verification.")}
