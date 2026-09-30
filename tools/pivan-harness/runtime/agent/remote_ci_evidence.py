"""Pure effective hosted-CI coverage policy. Never grants lifecycle or repair authority.

Coverage receipts are emitted only after the provider-scoped observer proves source
coverage. Old schema-v1 history remains readable, but cannot establish supersession.
Raw history is retained; consumers project rather than delete historical failures.
"""
from datetime import datetime

PENDING = {'queued', 'requested', 'waiting', 'pending', 'in_progress'}
SUCCESS = {'success', 'neutral', 'skipped'}
FAILURE = {'failure', 'failed', 'cancelled', 'timed_out', 'action_required', 'error', 'startup_failure', 'stale'}


def created_at(value):
    try:
        result = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return result if result.tzinfo else None
    except (ValueError, TypeError):
        return None


def positive(value):
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _same_coverage_contract(new, old):
    a, b = new.get('coverage') or {}, old.get('coverage') or {}
    if a.get('version') != 1 or b.get('version') != 1:
        return False
    for field in ('epicId', 'taskId'):
        if not new.get(field) or new[field] != old.get(field):
            return False
    for field, keys in (('repository', ('owner', 'name')), ('workflow', ('id', 'path', 'name'))):
        left, right = new.get(field) or {}, old.get(field) or {}
        if not any(left.get(k) for k in keys) or any(left.get(k) != right.get(k) for k in keys):
            return False
    return True


def _required_checks_covered(source, target):
    a, b = source.get('coverage') or {}, target.get('coverage') or {}
    required = set(b.get('requiredChecks') or []) | {c.get('name') for c in target.get('checks', [])}
    if not set(b.get('requiredChecks') or []).issubset(a.get('requiredChecks') or []):
        return False
    return required.issubset({c.get('name') for c in source.get('checks', [])})


def exact_success_clears_stale_base_cancellation(success, cancelled):
    """An exact required-SHA base success beats a later descendant cancellation."""
    if not _same_coverage_contract(success, cancelled):
        return False
    a, b = success.get('coverage') or {}, cancelled.get('coverage') or {}
    if str(success.get('status')).lower() != 'completed' or str(success.get('conclusion')).lower() not in SUCCESS:
        return False
    if str(cancelled.get('status')).lower() != 'completed' or str(cancelled.get('conclusion')).lower() != 'cancelled':
        return False
    required_sha = a.get('requiredSha')
    if not required_sha or required_sha != b.get('requiredSha'):
        return False
    if success.get('headSha') != required_sha or cancelled.get('headSha') == required_sha:
        return False
    if success.get('branch') != cancelled.get('branch'):
        return False
    if not (set(success.get('requestIds') or []) & set(cancelled.get('requestIds') or [])):
        return False
    if not _required_checks_covered(success, cancelled):
        return False
    return not any(str(check.get('conclusion')).lower() in FAILURE for check in success.get('checks', []))


def supersedes(new, old):
    """Proven newer applicable run/attempt, not merely a later observation."""
    a, b = new.get('coverage') or {}, old.get('coverage') or {}
    if not _same_coverage_contract(new, old):
        return False
    if exact_success_clears_stale_base_cancellation(old, new):
        return False
    merge = a.get('merge') or {}
    merged_coverage = (merge.get('featureRequestId') in (old.get('requestIds') or [])
                       and merge.get('featureSha') == b.get('requiredSha')
                       and merge.get('featureBranch') == old.get('branch')
                       and merge.get('mergeSha') == a.get('requiredSha')
                       and bool(merge.get('prUrl')))
    same_coverage = (bool(new.get('branch')) and new.get('branch') == old.get('branch')
                     and bool(set(new.get('requestIds') or []) & set(old.get('requestIds') or []))
                     and bool(a.get('requiredSha')) and a['requiredSha'] == b.get('requiredSha'))
    if not same_coverage and not merged_coverage:
        return False
    if not _required_checks_covered(new, old):
        return False
    if not positive(new.get('runId')) or not positive(old.get('runId')):
        return False
    if new['runId'] == old['runId']:
        return positive(new.get('attempt')) and positive(old.get('attempt')) and new['attempt'] > old['attempt']
    newer, older = created_at(a.get('createdAt')), created_at(b.get('createdAt'))
    return newer is not None and older is not None and newer > older


def effective_history(history):
    """A later failed replacement is current too; supersession never means pass."""
    def later_snapshot(new, old):
        return (new is not old and new.get('runId') == old.get('runId')
                and positive(new.get('attempt')) and new.get('attempt') == old.get('attempt')
                and all(new.get(k) == old.get(k) for k in ('repository', 'workflow', 'branch', 'headSha', 'requestIds', 'epicId', 'taskId'))
                and str(new.get('status')).lower() == 'completed'
                and str(old.get('status')).lower() in PENDING)
    return [old for old in history if not any(
        supersedes(new, old) or later_snapshot(new, old) or exact_success_clears_stale_base_cancellation(new, old)
        for new in history
    )]


def failed(history):
    return (str(history.get('status')).lower() == 'completed'
            and str(history.get('conclusion')).lower() in FAILURE) or any(
                str(check.get('conclusion')).lower() in FAILURE for check in history.get('checks', []))
